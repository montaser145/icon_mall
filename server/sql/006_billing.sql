CREATE EXTENSION IF NOT EXISTS btree_gist;
-- Existing P4 malls keep their access until the first managed term.
ALTER TABLE mall ADD currency text NOT NULL DEFAULT 'ILS' CHECK(currency ~ '^[A-Z]{3}$'),
 ADD annual_minor integer CHECK(annual_minor>0), ADD saas_end timestamptz,
 ADD trial_enabled boolean NOT NULL DEFAULT false, ADD billing_revision integer NOT NULL DEFAULT 1;
ALTER TABLE mall ALTER saas_end SET DEFAULT now();

CREATE TABLE store_plan (
 mall_id uuid REFERENCES mall, id uuid DEFAULT gen_random_uuid(), name jsonb NOT NULL,
 price_minor integer NOT NULL CHECK(price_minor>0), months integer NOT NULL CHECK(months BETWEEN 1 AND 36),
 features text[] NOT NULL CHECK(cardinality(features)>0 AND features <@ ARRAY['profile','product','offer','coupons','ai','analytics']),
 trial_days integer NOT NULL CHECK(trial_days BETWEEN 0 AND 365),
 remind_days integer NOT NULL CHECK(remind_days BETWEEN 0 AND 90),
 active boolean NOT NULL, revision integer NOT NULL DEFAULT 1, PRIMARY KEY(mall_id,id)
);
-- Upgrade the existing P4 grant in place. Each term freezes the sold features.
ALTER TABLE catalog_grant DROP CONSTRAINT catalog_grant_pkey, DROP CONSTRAINT catalog_grant_features_check,
 ADD PRIMARY KEY(mall_id,id), ADD UNIQUE(mall_id,store_id,id),
 ADD CONSTRAINT known_features CHECK(features <@ ARRAY['profile','product','offer','coupons','ai','analytics']),
 ADD plan_id uuid, ADD plan_name jsonb, ADD trial boolean NOT NULL DEFAULT false,
 ADD state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','suspended','cancelled')),
 ADD revision integer NOT NULL DEFAULT 1, ADD reason text,
 ADD previous_id uuid, ADD UNIQUE(mall_id,previous_id),
 ADD FOREIGN KEY(mall_id,plan_id) REFERENCES store_plan,
 ADD FOREIGN KEY(mall_id,store_id,previous_id) REFERENCES catalog_grant(mall_id,store_id,id),
 ADD EXCLUDE USING gist (mall_id WITH =,store_id WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&)
 WHERE (state <> 'cancelled');
CREATE UNIQUE INDEX one_trial ON catalog_grant(mall_id,store_id) WHERE trial;
CREATE INDEX store_terms ON catalog_grant(mall_id,store_id,ends_at DESC);

CREATE TABLE billing_invoice (
 mall_id uuid REFERENCES mall, id uuid DEFAULT gen_random_uuid(), store_id uuid,
 term_id uuid, number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 description text NOT NULL CHECK(length(trim(description))>0), currency text NOT NULL,
 amount_minor integer NOT NULL CHECK(amount_minor>0), issued timestamptz NOT NULL DEFAULT now(), due timestamptz NOT NULL,
 issued_by uuid NOT NULL REFERENCES principal, void_reason text, void_at timestamptz, void_by uuid REFERENCES principal,
 revision integer NOT NULL DEFAULT 1, PRIMARY KEY(mall_id,id),
 UNIQUE(mall_id,term_id), FOREIGN KEY(mall_id,store_id) REFERENCES store,
 FOREIGN KEY(mall_id,store_id,term_id) REFERENCES catalog_grant(mall_id,store_id,id),
 CHECK(store_id IS NOT NULL OR (currency='USD' AND term_id IS NULL)),
 CHECK((void_at IS NULL)=(void_reason IS NULL) AND (void_at IS NULL)=(void_by IS NULL))
);
CREATE INDEX billing_store_docs ON billing_invoice(mall_id,store_id,number DESC);

-- A posting and its receipt are inseparable. No runtime UPDATE or DELETE.
CREATE TABLE billing_posting (
 mall_id uuid, invoice_id uuid NOT NULL, id uuid DEFAULT gen_random_uuid(),
 receipt_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 amount_minor integer NOT NULL CHECK(amount_minor<>0), method text NOT NULL CHECK(method IN ('cash','bank')),
 reference text, reverses uuid, reason text, posted_at timestamptz NOT NULL DEFAULT now(),
 actor uuid NOT NULL REFERENCES principal, actor_name text NOT NULL, PRIMARY KEY(mall_id,id),
 UNIQUE(mall_id,invoice_id,id), UNIQUE(mall_id,reverses),
 FOREIGN KEY(mall_id,invoice_id) REFERENCES billing_invoice,
 FOREIGN KEY(mall_id,invoice_id,reverses) REFERENCES billing_posting(mall_id,invoice_id,id),
 CHECK((method='bank')=(reference IS NOT NULL) AND length(trim(reference))>=3),
 CHECK((amount_minor<0)=(reverses IS NOT NULL) AND (amount_minor<0)=(reason IS NOT NULL)
 AND length(trim(reason))>0)
);
CREATE TABLE bank_reference (
 mall_id uuid, reference text, payment_id uuid NOT NULL, PRIMARY KEY(mall_id,reference),
 FOREIGN KEY(mall_id,payment_id) REFERENCES billing_posting
);
CREATE FUNCTION billing_platform() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT FROM principal p JOIN "session" s ON s."userId"=p.id JOIN auth_context c ON c.session_id=s.id
 WHERE p.id=scope_id('actor') AND s.id=scope_id('sid') AND p.platform_owner AND p.active AND c.assured
 AND s."expiresAt">now() AND (c.preview_until IS NULL OR c.preview_until<=now()))
$$;
CREATE FUNCTION billing_access(perm text,writing boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS (SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
 WHERE c.session_id=scope_id('sid') AND m.mall_id=scope_id('mall')
 AND m.store_id IS NOT DISTINCT FROM scope_id('store') AND (NOT writing OR m.writable)
 AND (m.permissions IS NULL OR perm=ANY(m.permissions))
 AND ((m.role='admin' AND c.assured AND perm IN ('finance','subs'))
 OR (m.role='finance' AND perm IN ('finance','subs')) OR (m.role='owner' AND perm='m.billing' AND NOT writing)))
$$;
REVOKE ALL ON FUNCTION billing_platform(),billing_access(text,boolean) FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['store_plan','billing_invoice','billing_posting','bank_reference'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
 END LOOP;
END $$;
CREATE POLICY platform_terms ON mall FOR UPDATE USING (id=scope_id('mall') AND billing_platform());
CREATE POLICY plan_read ON store_plan FOR SELECT USING (mall_id=scope_id('mall') AND
 (billing_access('subs',false) OR billing_access('m.billing',false) AND active));
CREATE POLICY plan_admin ON store_plan FOR ALL USING (mall_id=scope_id('mall') AND billing_access('subs',true));
CREATE POLICY terms_read ON catalog_grant FOR SELECT USING (mall_id=scope_id('mall') AND
 (billing_access('subs',false) OR (store_id=scope_id('store') AND billing_access('m.billing',false))));
CREATE POLICY terms_admin ON catalog_grant FOR ALL USING (mall_id=scope_id('mall') AND billing_access('subs',true));
CREATE POLICY invoice_read ON billing_invoice FOR SELECT USING (mall_id=scope_id('mall') AND
 CASE WHEN store_id IS NULL THEN billing_platform() ELSE billing_access('finance',false)
 OR (store_id=scope_id('store') AND billing_access('m.billing',false))
 OR (term_id IS NOT NULL AND billing_access('subs',false)) END);
CREATE POLICY invoice_new ON billing_invoice FOR INSERT WITH CHECK (mall_id=scope_id('mall') AND issued_by=scope_id('actor') AND
 CASE WHEN store_id IS NULL THEN billing_platform() ELSE
 CASE WHEN term_id IS NULL THEN billing_access('finance',true) ELSE billing_access('subs',true) END END);
CREATE POLICY invoice_revision ON billing_invoice FOR UPDATE USING (mall_id=scope_id('mall') AND
 CASE WHEN store_id IS NULL THEN billing_platform() ELSE billing_access('finance',true) END);
CREATE POLICY receipt_read ON billing_posting FOR SELECT USING(mall_id=scope_id('mall') AND
 EXISTS(SELECT FROM billing_invoice i WHERE i.mall_id=billing_posting.mall_id AND i.id=invoice_id
 AND (billing_platform() OR billing_access('finance',false) OR billing_access('m.billing',false))));
CREATE POLICY receipt_post ON billing_posting FOR INSERT WITH CHECK(mall_id=scope_id('mall') AND actor=scope_id('actor')
 AND EXISTS(SELECT FROM billing_invoice i WHERE i.mall_id=billing_posting.mall_id AND i.id=invoice_id
 AND CASE WHEN i.store_id IS NULL THEN billing_platform() ELSE billing_access('finance',true) END));

CREATE FUNCTION check_posting() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE inv billing_invoice; original billing_posting; balance bigint;
BEGIN
 SELECT * INTO STRICT inv FROM billing_invoice WHERE mall_id=NEW.mall_id AND id=NEW.invoice_id FOR UPDATE;
 SELECT inv.amount_minor-coalesce(sum(amount_minor),0) INTO balance FROM billing_posting
 WHERE mall_id=NEW.mall_id AND invoice_id=NEW.invoice_id;
 IF inv.void_at IS NOT NULL OR NEW.amount_minor>balance THEN RAISE check_violation; END IF;
 IF NEW.reverses IS NOT NULL THEN
  SELECT * INTO STRICT original FROM billing_posting WHERE mall_id=NEW.mall_id AND id=NEW.reverses AND invoice_id=NEW.invoice_id;
  IF original.amount_minor<=0 OR NEW.amount_minor<>-original.amount_minor OR original.method<>NEW.method
     OR original.reference IS DISTINCT FROM NEW.reference THEN RAISE check_violation; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION post_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.method='bank' THEN
  IF NEW.reverses IS NULL THEN
   INSERT INTO bank_reference VALUES(NEW.mall_id,upper(trim(NEW.reference)),NEW.id);
  ELSE
   DELETE FROM bank_reference WHERE mall_id=NEW.mall_id AND payment_id=NEW.reverses;
  END IF;
 END IF;
 UPDATE billing_invoice SET revision=revision+1 WHERE mall_id=NEW.mall_id AND id=NEW.invoice_id;
 RETURN NEW;
END $$;
CREATE FUNCTION protect_invoice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.void_at IS NOT NULL OR (NEW.void_at IS NOT NULL AND
 (length(trim(NEW.void_reason))=0 OR EXISTS(SELECT FROM billing_posting WHERE mall_id=OLD.mall_id AND invoice_id=OLD.id
 HAVING sum(amount_minor)<>0))) THEN RAISE check_violation; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION check_posting(),post_receipt(),protect_invoice() FROM PUBLIC;
CREATE TRIGGER payment_limit BEFORE INSERT ON billing_posting FOR EACH ROW EXECUTE FUNCTION check_posting();
CREATE TRIGGER register_receipt AFTER INSERT ON billing_posting FOR EACH ROW EXECUTE FUNCTION post_receipt();
CREATE TRIGGER guard_void BEFORE UPDATE ON billing_invoice FOR EACH ROW EXECUTE FUNCTION protect_invoice();
CREATE OR REPLACE FUNCTION identity_choices()
RETURNS TABLE (id uuid, role text, permissions text[], mall_id uuid, store_id uuid,
  revision integer, mall_name text, store_name text, writable boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT m.id,m.role,m.permissions,m.mall_id,m.store_id,m.revision,x.name,t.name,x.active AND (x.saas_end IS NULL OR x.saas_end>now())
  FROM membership m JOIN mall x ON x.id=m.mall_id
  JOIN principal p ON p.id=m.user_id AND p.active AND NOT p.platform_owner
  JOIN "session" s ON s."userId"=p.id AND s.id=scope_id('sid') AND s."expiresAt">now()
  JOIN auth_context c ON c.session_id=s.id
  LEFT JOIN store t ON (t.mall_id,t.id)=(m.mall_id,m.store_id)
  WHERE m.user_id=scope_id('actor') AND m.active AND (m.store_id IS NULL OR t.active)
  ORDER BY x.name,t.name,m.id
$$;
CREATE OR REPLACE FUNCTION directory_access(writing boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
    WHERE c.session_id=scope_id('sid') AND c.assured AND m.mall_id=scope_id('mall')
    AND m.role='admin' AND (m.permissions IS NULL OR 'structure'=ANY(m.permissions))
    AND (NOT writing OR m.writable))
 OR (NOT writing AND EXISTS (SELECT FROM guest_session g JOIN mall x ON x.id=g.mall_id
    WHERE g.mall_id=scope_id('mall') AND g.id=scope_id('visit') AND g.revoked_at IS NULL
      AND g.expires_at>now() AND x.active AND (x.saas_end IS NULL OR x.saas_end>now())))
$$;
CREATE OR REPLACE FUNCTION visitor_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH clock AS (SELECT floor(extract(epoch FROM now())*1000)::bigint AS ms),
 eligible AS (
 SELECT i.*,l.name, floor(extract(epoch FROM g.ends_at)*1000)::bigint AS expires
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
 FROM eligible e CROSS JOIN clock c
 WHERE (e.kind<>'offer' OR (e.approved->>'start')::bigint<=c.ms AND (e.approved->>'end')::bigint>c.ms)
 AND (e.product_id IS NULL OR EXISTS(SELECT FROM eligible p WHERE p.id=e.product_id AND p.kind='product'
 AND p.store_id=e.store_id AND p.approved->>'priceMinor'=e.approved->>'beforeMinor'))
$$;
CREATE OR REPLACE FUNCTION catalog_next_change() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT min(boundary) FROM catalog_item i JOIN catalog_grant g USING(mall_id,store_id)
 JOIN listing l USING(mall_id,store_id) JOIN store s ON s.id=i.store_id AND s.mall_id=i.mall_id
 CROSS JOIN LATERAL unnest(ARRAY[floor(extract(epoch FROM starts_at)*1000)::bigint,
 floor(extract(epoch FROM ends_at)*1000)::bigint,(approved->>'start')::bigint,(approved->>'end')::bigint]) boundary
 WHERE i.mall_id=scope_id('mall') AND s.active AND l.listed AND i.approved IS NOT NULL AND NOT i.held
 AND i.pub='active' AND g.state='active' AND i.kind=ANY(g.features) AND ends_at>now() AND boundary>extract(epoch FROM now())*1000
 AND EXISTS(SELECT FROM guest_session v JOIN guest u ON u.mall_id=v.mall_id AND u.id=v.visitor_id
 JOIN mall m ON m.id=v.mall_id WHERE v.mall_id=scope_id('mall') AND v.id=scope_id('visit')
 AND u.subject=current_setting('icon.subject',true) AND v.revoked_at IS NULL AND v.expires_at>now() AND m.active AND (m.saas_end IS NULL OR m.saas_end>now()))
$$;
