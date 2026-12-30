-- Photos live once, outside the catalog rows and their history. Lists carry a short address instead of 60-100 KB each.
CREATE TABLE catalog_image (
 mall_id uuid, store_id uuid, digest text CHECK (digest ~ '^[0-9a-f]{64}$'),
 body bytea NOT NULL CHECK (octet_length(body) BETWEEN 100 AND 75000),
 at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(mall_id,store_id,digest),
 FOREIGN KEY(mall_id,store_id) REFERENCES store
);
ALTER TABLE catalog_image ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog_image FORCE ROW LEVEL SECURITY;
DO $$ BEGIN EXECUTE format('CREATE POLICY bootstrap ON catalog_image TO %I USING (true)',current_user); END $$;
CREATE POLICY photo_insert ON catalog_image FOR INSERT WITH CHECK (
 mall_id=scope_id('mall') AND store_id=scope_id('store') AND ((SELECT catalog_access('product',true))
 OR (SELECT catalog_access('offer',true)) OR (SELECT catalog_access('profile',true))));
CREATE FUNCTION catalog_photo(m uuid, s uuid, d text) RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS
$$ SELECT body FROM catalog_image WHERE mall_id=m AND store_id=s AND digest=d $$;
REVOKE ALL ON FUNCTION catalog_photo(uuid,uuid,text) FROM PUBLIC;

-- The access check ran again for every row and policy. Ask once per kind and statement.
DO $$
DECLARE t text; own text := '(mall_id=scope_id(''mall'') AND (scope_id(''store'') IS NULL OR store_id=scope_id(''store'')) AND CASE kind
 WHEN ''product'' THEN (SELECT catalog_access(''product'',%1$s)) WHEN ''offer'' THEN (SELECT catalog_access(''offer'',%1$s))
 ELSE (SELECT catalog_access(''profile'',%1$s)) END)';
BEGIN
 FOREACH t IN ARRAY ARRAY['catalog_item','catalog_event'] LOOP
  EXECUTE format('DROP POLICY catalog_write ON %I',t);
  EXECUTE format('ALTER POLICY catalog_read ON %I USING ',t) || format(own,'false');
  EXECUTE format('CREATE POLICY catalog_insert ON %I FOR INSERT WITH CHECK ',t) || format(own,'true');
 END LOOP;
 EXECUTE 'CREATE POLICY catalog_update ON catalog_item FOR UPDATE USING ' || format(own,'true');
END $$;
ALTER POLICY grants_read ON catalog_grant USING (mall_id=scope_id('mall')
 AND (scope_id('store') IS NULL OR store_id=scope_id('store'))
 AND ((SELECT catalog_access('offer',false)) OR (SELECT catalog_access('product',false)) OR (SELECT catalog_access('profile',false))));

-- Second lock on publishing: inside a store scope nobody can approve, or lift a management hold.
CREATE FUNCTION catalog_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF scope_id('store') IS NOT NULL AND (
   (TG_OP='INSERT' AND (NEW.approved IS NOT NULL OR NEW.state NOT IN ('draft','pending')))
   OR (TG_OP='UPDATE' AND (NEW.approved IS DISTINCT FROM OLD.approved OR NEW.held<>OLD.held
     OR (NEW.state<>OLD.state AND NEW.state IN ('approved','rejected'))))) THEN
  RAISE EXCEPTION 'Only mall management can publish' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER catalog_guard BEFORE INSERT OR UPDATE ON catalog_item FOR EACH ROW EXECUTE FUNCTION catalog_guard();

-- Same spelling rules as the store directory: hamza, taa marbuta, alef maqsura, diacritics and Arabic digits.
CREATE FUNCTION catalog_fold(v text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT btrim(translate(lower(regexp_replace(v,'[ـ\u064B-\u065F\u0670]','','g')),
  'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩،,','اااايهوي0123456789  ')) $$;

-- Same result as before. Linked products are matched once, instead of scanning every product for every offer.
CREATE OR REPLACE FUNCTION published_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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
 FROM eligible e CROSS JOIN clock c
 LEFT JOIN eligible p ON p.id=e.product_id AND p.kind='product' AND p.store_id=e.store_id
  AND p.approved->>'priceMinor'=e.approved->>'beforeMinor'
 WHERE (e.kind<>'offer' OR (e.approved->>'start')::bigint<=c.ms AND (e.approved->>'end')::bigint>c.ms)
 AND (e.product_id IS NULL OR p.id IS NOT NULL)
$$;
