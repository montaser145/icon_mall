ALTER TABLE agent_meter ADD COLUMN blocked boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION agent_alerts_reset() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM agent_alert a USING agent_meter m WHERE m.bucket=a.bucket AND m.mall_id=NEW.mall_id;
 UPDATE agent_meter SET blocked=false WHERE mall_id=NEW.mall_id AND blocked;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION agent_alerts_reset() FROM PUBLIC;
CREATE OR REPLACE FUNCTION agent_reserve(turn uuid,seq int,chosen text,ir bigint,orr bigint,imax int,omax int,ceiling bigint)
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
  IF amount+charge>limits[i] THEN
   -- A reservation may not fit even at zero spend. No threshold was crossed.
   UPDATE agent_meter SET blocked=true WHERE bucket=keys[i] AND NOT blocked;
   RETURN NULL;
  END IF;
 END LOOP;
 INSERT INTO agent_attempt(mall_id,session_id,turn_id,attempt,model,input_rate,output_rate,input_max,output_max,reserved,buckets,caps)
 VALUES(m,s,turn,seq,chosen,ir,orr,imax,omax,charge,keys,limits) RETURNING id INTO result;
 UPDATE agent_meter SET held=held+charge,blocked=false WHERE bucket=ANY(keys);
 PERFORM agent_thresholds(keys,limits);
 RETURN result;
END $$;
-- Do not scan the entire product list per standalone item when statistics are stale.
CREATE OR REPLACE FUNCTION published_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN RETURN QUERY
WITH clock AS (SELECT floor(extract(epoch FROM now())*1000)::bigint AS ms),
 eligible AS MATERIALIZED (
 SELECT i.id,i.store_id,i.kind,i.approved,i.revision,i.product_id,l.name,floor(extract(epoch FROM g.ends_at)*1000)::bigint AS expires
 FROM catalog_item i JOIN catalog_grant g USING(mall_id,store_id)
 JOIN listing l USING(mall_id,store_id) JOIN occupancy o USING(mall_id,store_id)
 JOIN store s ON s.mall_id=i.mall_id AND s.id=i.store_id
 WHERE i.mall_id=scope_id('mall') AND s.active AND l.listed AND o.ended_at IS NULL
 AND g.state='active' AND i.kind=ANY(g.features) AND now()>=g.starts_at AND now()<g.ends_at
 AND i.approved IS NOT NULL AND i.stock='in' AND NOT i.held AND i.pub='active'
 AND EXISTS(SELECT FROM guest_session v JOIN guest u ON u.mall_id=v.mall_id AND u.id=v.visitor_id
 JOIN mall m ON m.id=v.mall_id WHERE v.mall_id=scope_id('mall') AND v.id=scope_id('visit')
 AND u.subject=current_setting('icon.subject',true) AND v.revoked_at IS NULL AND v.expires_at>now() AND m.active AND (m.saas_end IS NULL OR m.saas_end>now())))
 SELECT e.id,e.store_id,e.name,e.kind,e.approved,e.revision,
 least(e.expires,(e.approved->>'end')::bigint)
 FROM eligible e CROSS JOIN clock c WHERE e.product_id IS NULL
 AND (e.kind<>'offer' OR (e.approved->>'start')::bigint<=c.ms AND (e.approved->>'end')::bigint>c.ms)
 UNION ALL
 SELECT e.id,e.store_id,e.name,e.kind,e.approved,e.revision,
 least(e.expires,(e.approved->>'end')::bigint)
 FROM (SELECT * FROM eligible WHERE product_id IS NOT NULL) e CROSS JOIN clock c
 JOIN eligible p ON p.id=e.product_id AND p.kind='product' AND p.store_id=e.store_id
  AND p.approved->>'priceMinor'=e.approved->>'beforeMinor'
 WHERE (e.kind<>'offer' OR (e.approved->>'start')::bigint<=c.ms AND (e.approved->>'end')::bigint>c.ms)
;
END $$;
