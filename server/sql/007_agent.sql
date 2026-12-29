-- No external inference until both administrators have supplied a budget.
CREATE TABLE agent_fund (
 mall_id uuid PRIMARY KEY REFERENCES mall, allocation bigint NOT NULL CHECK(allocation>=0), revision integer NOT NULL DEFAULT 1
);
CREATE TABLE agent_policy (
 mall_id uuid PRIMARY KEY REFERENCES mall, enabled boolean NOT NULL,
 monthly bigint NOT NULL CHECK(monthly>=0), daily bigint NOT NULL CHECK(daily>=0),
 per_session bigint NOT NULL CHECK(per_session>=0), settings jsonb NOT NULL, revision integer NOT NULL DEFAULT 1
);
CREATE TABLE agent_turn (
 mall_id uuid, session_id uuid, id uuid DEFAULT gen_random_uuid(), nonce text NOT NULL, digest text NOT NULL,
 conversation uuid NOT NULL, decision jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(mall_id,session_id,id), UNIQUE(mall_id,session_id,nonce),
 FOREIGN KEY(mall_id,session_id) REFERENCES guest_session
);
-- Counters persist across restarts. Periods are frozen when the request is reserved.
CREATE TABLE agent_meter (
 bucket text PRIMARY KEY, mall_id uuid REFERENCES mall, spent bigint NOT NULL DEFAULT 0 CHECK(spent>=0),
 held bigint NOT NULL DEFAULT 0 CHECK(held>=0)
);
CREATE TABLE agent_alert (
 bucket text REFERENCES agent_meter, threshold int CHECK(threshold IN (50,80,100)),
 created_at timestamptz DEFAULT now(), PRIMARY KEY(bucket,threshold)
);
CREATE TABLE agent_attempt (
 mall_id uuid, session_id uuid, turn_id uuid, attempt smallint CHECK(attempt IN (1,2)),
 id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, model text NOT NULL, input_rate bigint NOT NULL CHECK(input_rate>0),
 output_rate bigint NOT NULL CHECK(output_rate>0), input_max int NOT NULL CHECK(input_max>0),
 output_max int NOT NULL CHECK(output_max>0), reserved bigint NOT NULL CHECK(reserved>0),
 buckets text[] NOT NULL, caps bigint[] NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz, input_tokens int, output_tokens int, cost bigint,
 PRIMARY KEY(mall_id,session_id,turn_id,attempt), FOREIGN KEY(mall_id,session_id,turn_id) REFERENCES agent_turn
);
CREATE INDEX agent_history ON agent_attempt(mall_id,started_at);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['agent_fund','agent_policy','agent_turn','agent_meter','agent_attempt','agent_alert'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
 END LOOP;
END $$;
CREATE FUNCTION agent_admin(writing boolean) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS (SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
 WHERE c.session_id=scope_id('sid') AND c.assured AND m.mall_id=scope_id('mall')
 AND m.role='admin' AND (m.permissions IS NULL OR 'ai'=ANY(m.permissions)) AND (NOT writing OR m.writable))
$$;
CREATE POLICY funding ON agent_fund USING(mall_id=scope_id('mall') AND billing_platform());
CREATE POLICY funding_view ON agent_fund FOR SELECT USING(mall_id=scope_id('mall') AND agent_admin(false));
CREATE POLICY settings ON agent_policy USING(mall_id=scope_id('mall') AND agent_admin(true));
CREATE POLICY settings_view ON agent_policy FOR SELECT USING(mall_id=scope_id('mall') AND
 (agent_admin(false) OR billing_platform() OR (scope_id('visit') IS NOT NULL AND directory_access(false))));
CREATE POLICY own_turn ON agent_turn USING(mall_id=scope_id('mall') AND session_id=scope_id('visit') AND directory_access(false));
CREATE POLICY meter_read ON agent_meter FOR SELECT USING(
 (mall_id IS NULL AND billing_platform()) OR (mall_id=scope_id('mall') AND (billing_platform() OR agent_admin(false))));
CREATE POLICY alert_read ON agent_alert FOR SELECT USING(EXISTS (SELECT FROM agent_meter m WHERE m.bucket=agent_alert.bucket));
CREATE POLICY usage_read ON agent_attempt FOR SELECT USING(mall_id=scope_id('mall') AND (billing_platform() OR agent_admin(false)));

-- Expose only the intersection of the effective AI grant and the public, approved P4 catalog.
CREATE FUNCTION agent_inventory() RETURNS TABLE(id uuid,store_id uuid,kind text,data jsonb,boundary bigint,units integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT v.id,v.store_id,v.kind,(v.data-'image'-'terms') || CASE WHEN p.id IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
 'keywords',coalesce(p.approved->'keywords','[]'::jsonb)||jsonb_build_array(p.approved#>>'{name,ar}',p.approved#>>'{name,en}'),
 'serves',p.approved->'serves','catId',p.approved->'catId')) ELSE '{}'::jsonb END,v.boundary,coalesce(p.units,i.units)
 FROM visitor_catalog() v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
 JOIN catalog_item i ON i.mall_id=g.mall_id AND i.id=v.id AND i.store_id=v.store_id
 LEFT JOIN catalog_item p ON p.mall_id=i.mall_id AND p.store_id=i.store_id AND p.id=i.product_id
 WHERE v.kind IN ('offer','product') AND g.state='active' AND 'ai'=ANY(g.features)
 AND g.starts_at<=now() AND now()<g.ends_at AND coalesce(p.units,i.units,1)>0
$$;

CREATE FUNCTION agent_thresholds(keys text[],limits bigint[]) RETURNS void
LANGUAGE sql SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO agent_alert(bucket,threshold)
 SELECT m.bucket,t FROM unnest(keys,limits) AS x(k,cap) JOIN agent_meter m ON m.bucket=x.k
 CROSS JOIN unnest(ARRAY[50,80,100]) t WHERE x.cap>0 AND (m.spent+m.held)*100>=x.cap*t
 ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION agent_reserve(turn uuid,seq int,chosen text,ir bigint,orr bigint,imax int,omax int,ceiling bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); s uuid:=scope_id('visit'); t timestamptz:=clock_timestamp();
 cfg agent_policy; allocation_cap bigint; zone text; keys text[]; limits bigint[]; i integer;
 charge bigint:=ir*imax+orr*omax; amount bigint; result uuid;
BEGIN
 SELECT x.timezone INTO zone FROM mall x JOIN guest_session v ON v.mall_id=x.id
 JOIN guest u ON u.mall_id=x.id AND u.id=v.visitor_id
 JOIN agent_turn q ON q.mall_id=x.id AND q.session_id=v.id AND q.id=turn
 WHERE x.id=m AND x.active AND (x.saas_end IS NULL OR x.saas_end>t)
 AND v.id=s AND v.revoked_at IS NULL AND v.expires_at>t AND q.decision IS NULL
 AND u.subject=current_setting('icon.subject',true);
 IF NOT FOUND OR ceiling<=0 THEN RETURN NULL; END IF;
 SELECT * INTO cfg FROM agent_policy WHERE mall_id=m AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT allocation INTO allocation_cap FROM agent_fund WHERE mall_id=m FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 keys:=ARRAY['platform:'||to_char(t AT TIME ZONE 'UTC','YYYY-MM'),
 'month:'||m||':'||to_char(t AT TIME ZONE zone,'YYYY-MM'),
 'day:'||m||':'||to_char(t AT TIME ZONE zone,'YYYY-MM-DD'),'session:'||m||':'||s];
 limits:=ARRAY[ceiling,least(allocation_cap,cfg.monthly),cfg.daily,cfg.per_session];
 FOR i IN 1..4 LOOP
  INSERT INTO agent_meter(bucket,mall_id) VALUES(keys[i],CASE WHEN i=1 THEN NULL ELSE m END) ON CONFLICT DO NOTHING;
  SELECT spent+held INTO amount FROM agent_meter WHERE bucket=keys[i] FOR UPDATE;
  IF amount+charge>limits[i] THEN RETURN NULL; END IF;
 END LOOP;
 INSERT INTO agent_attempt(mall_id,session_id,turn_id,attempt,model,input_rate,output_rate,input_max,output_max,reserved,buckets,caps)
 VALUES(m,s,turn,seq,chosen,ir,orr,imax,omax,charge,keys,limits) RETURNING id INTO result;
 UPDATE agent_meter SET held=held+charge WHERE bucket=ANY(keys);
 PERFORM agent_thresholds(keys,limits);
 RETURN result;
END $$;

-- Settlement can outlive the guest session. Only the original reservation can be released, once.
CREATE FUNCTION agent_settle(ticket uuid,inc int,outc int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r agent_attempt; k text; amount bigint;
BEGIN
 SELECT * INTO r FROM agent_attempt WHERE id=ticket AND mall_id=scope_id('mall')
 AND session_id=scope_id('visit') AND completed_at IS NULL FOR UPDATE;
 IF NOT FOUND OR inc IS NULL OR outc IS NULL OR inc NOT BETWEEN 0 AND r.input_max OR outc NOT BETWEEN 0 AND r.output_max THEN RETURN false; END IF;
 amount:=inc*r.input_rate+outc*r.output_rate;
 FOREACH k IN ARRAY r.buckets LOOP
   UPDATE agent_meter SET held=held-r.reserved,spent=spent+amount WHERE bucket=k;
 END LOOP;
 UPDATE agent_attempt SET completed_at=clock_timestamp(),input_tokens=inc,output_tokens=outc,cost=amount WHERE id=ticket;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION agent_admin(boolean),agent_inventory(),agent_thresholds(text[],bigint[]),
 agent_reserve(uuid,int,text,bigint,bigint,int,int,bigint),agent_settle(uuid,int,int) FROM PUBLIC;
-- Admins receive counts, never individual messages or device IDs.
CREATE INDEX agent_turn_month ON agent_turn(mall_id,created_at);
CREATE FUNCTION agent_counts() RETURNS TABLE(visitors integer,conversations integer,questions integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT count(DISTINCT g.visitor_id)::int,count(DISTINCT (g.visitor_id,t.conversation))::int,count(*)::int
 FROM agent_turn t JOIN guest_session g ON (g.mall_id,g.id)=(t.mall_id,t.session_id)
 JOIN mall m ON m.id=t.mall_id
 WHERE t.mall_id=scope_id('mall') AND t.created_at>=date_trunc('month',now(),m.timezone)
 AND (billing_platform() OR agent_admin(false))
$$;
REVOKE ALL ON FUNCTION agent_counts() FROM PUBLIC;
