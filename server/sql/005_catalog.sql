-- Explicit operator entitlements until P5 supplies the subscription ledger.
CREATE TABLE catalog_grant (
 mall_id uuid, store_id uuid, id uuid NOT NULL DEFAULT gen_random_uuid(),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at>starts_at),
 features text[] NOT NULL CHECK (features <@ ARRAY['product','offer','profile']),
 PRIMARY KEY(mall_id,store_id), FOREIGN KEY(mall_id,store_id) REFERENCES store
);
CREATE TABLE catalog_item (
 mall_id uuid, store_id uuid NOT NULL, id uuid DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('product','offer','profile')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 state text NOT NULL CHECK (state IN ('draft','pending','approved','rejected')),
 pub text NOT NULL DEFAULT 'active' CHECK(pub IN ('active','paused','ended','archived')),
 held boolean NOT NULL DEFAULT false, stock text NOT NULL DEFAULT 'in' CHECK(stock IN ('in','out')),
 units integer CHECK(units IS NULL OR (units BETWEEN 0 AND 1000000 AND kind='product' AND (stock='out')=(units=0))),
 candidate jsonb NOT NULL, approved jsonb, submitted_by uuid REFERENCES principal,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 product_id uuid GENERATED ALWAYS AS ((approved->>'productId')::uuid) STORED,
 draft_product_id uuid GENERATED ALWAYS AS ((candidate->>'productId')::uuid) STORED,
 linked_kind text GENERATED ALWAYS AS ('product'::text) STORED,
 PRIMARY KEY(mall_id,id), UNIQUE(mall_id,store_id,id,kind),
 FOREIGN KEY(mall_id,store_id) REFERENCES store,
 FOREIGN KEY(mall_id,store_id,product_id,linked_kind) REFERENCES catalog_item(mall_id,store_id,id,kind),
 FOREIGN KEY(mall_id,store_id,draft_product_id,linked_kind) REFERENCES catalog_item(mall_id,store_id,id,kind),
 CHECK(state<>'pending' OR submitted_by IS NOT NULL),
 CHECK(state<>'approved' OR candidate=approved AND approved IS NOT NULL),
 CHECK(kind='profile' OR (candidate->>'priceMinor')::integer BETWEEN 1 AND 999999999),
 CHECK(kind='profile' OR approved IS NULL OR (approved->>'priceMinor')::integer BETWEEN 1 AND 999999999)
);
CREATE UNIQUE INDEX one_store_profile ON catalog_item(mall_id,store_id) WHERE kind='profile';
CREATE INDEX catalog_by_state ON catalog_item(mall_id,state,id);
CREATE TABLE catalog_event (
 mall_id uuid, store_id uuid, item_id uuid, kind text NOT NULL, revision integer,
 actor uuid NOT NULL REFERENCES principal, action text NOT NULL, reason text, snapshot jsonb,
 at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(mall_id,item_id,revision),
 FOREIGN KEY(mall_id,store_id,item_id,kind) REFERENCES catalog_item(mall_id,store_id,id,kind)
);
CREATE FUNCTION catalog_access(k text, writing boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
   WHERE c.session_id=scope_id('sid') AND m.mall_id=scope_id('mall')
   AND m.store_id IS NOT DISTINCT FROM scope_id('store') AND (NOT writing OR m.writable)
   AND ((m.role IN ('admin','moderator') AND (m.role<>'admin' OR c.assured)
     AND (m.permissions IS NULL OR m.permissions && ARRAY['moderation','content']))
    OR (m.role IN ('owner','employee') AND (k<>'profile' OR m.role='owner')
     AND (m.permissions IS NULL OR CASE k WHEN 'product' THEN 'm.products' WHEN 'offer' THEN 'm.offers'
       WHEN 'profile' THEN 'm.store' END=ANY(m.permissions)))))
$$;
REVOKE ALL ON FUNCTION catalog_access(text,boolean) FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['catalog_grant','catalog_item','catalog_event'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
   IF t<>'catalog_grant' THEN
     EXECUTE format('CREATE POLICY catalog_read ON %I FOR SELECT USING (mall_id=scope_id(''mall'')
       AND (scope_id(''store'') IS NULL OR store_id=scope_id(''store'')) AND catalog_access(kind,false))',t);
     EXECUTE format('CREATE POLICY catalog_write ON %I FOR ALL USING (mall_id=scope_id(''mall'')
       AND (scope_id(''store'') IS NULL OR store_id=scope_id(''store'')) AND catalog_access(kind,true))',t);
   END IF;
 END LOOP;
END $$;
CREATE POLICY grants_read ON catalog_grant FOR SELECT USING (mall_id=scope_id('mall')
 AND (scope_id('store') IS NULL OR store_id=scope_id('store'))
 AND (catalog_access('offer',false) OR catalog_access('product',false) OR catalog_access('profile',false)));

-- Guests have no table access to drafts, moderation history or grants.
CREATE FUNCTION visitor_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH clock AS (SELECT floor(extract(epoch FROM now())*1000)::bigint AS ms),
 eligible AS (
 SELECT i.*,l.name, floor(extract(epoch FROM g.ends_at)*1000)::bigint AS expires
 FROM catalog_item i JOIN catalog_grant g USING(mall_id,store_id)
 JOIN listing l USING(mall_id,store_id) JOIN occupancy o USING(mall_id,store_id)
 JOIN store s ON s.mall_id=i.mall_id AND s.id=i.store_id
 WHERE i.mall_id=scope_id('mall') AND s.active AND l.listed AND o.ended_at IS NULL
 AND i.kind=ANY(g.features) AND now()>=g.starts_at AND now()<g.ends_at
 AND i.approved IS NOT NULL AND i.stock='in' AND NOT i.held AND i.pub='active'
 AND EXISTS(SELECT FROM guest_session v JOIN guest u ON u.mall_id=v.mall_id AND u.id=v.visitor_id
 JOIN mall m ON m.id=v.mall_id WHERE v.mall_id=scope_id('mall') AND v.id=scope_id('visit')
 AND u.subject=current_setting('icon.subject',true) AND v.revoked_at IS NULL AND v.expires_at>now() AND m.active))
 SELECT e.id,e.store_id,e.name,e.kind,e.approved,e.revision,
 least(e.expires,(e.approved->>'end')::bigint)
 FROM eligible e CROSS JOIN clock c
 WHERE (e.kind<>'offer' OR (e.approved->>'start')::bigint<=c.ms AND (e.approved->>'end')::bigint>c.ms)
 AND (e.product_id IS NULL OR EXISTS(SELECT FROM eligible p WHERE p.id=e.product_id AND p.kind='product'
 AND p.store_id=e.store_id AND p.approved->>'priceMinor'=e.approved->>'beforeMinor'))
$$;
REVOKE ALL ON FUNCTION visitor_catalog() FROM PUBLIC;

CREATE POLICY catalog_category ON directory_category FOR SELECT USING(mall_id=scope_id('mall')
 AND (SELECT catalog_access('product',false)));

CREATE FUNCTION catalog_next_change() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT min(boundary) FROM catalog_item i JOIN catalog_grant g USING(mall_id,store_id)
 JOIN listing l USING(mall_id,store_id) JOIN store s ON s.id=i.store_id AND s.mall_id=i.mall_id
 CROSS JOIN LATERAL unnest(ARRAY[floor(extract(epoch FROM starts_at)*1000)::bigint,
 floor(extract(epoch FROM ends_at)*1000)::bigint,(approved->>'start')::bigint,(approved->>'end')::bigint]) boundary
 WHERE i.mall_id=scope_id('mall') AND s.active AND l.listed AND i.approved IS NOT NULL AND NOT i.held
 AND i.pub='active' AND i.kind=ANY(g.features) AND ends_at>now() AND boundary>extract(epoch FROM now())*1000
 AND EXISTS(SELECT FROM guest_session v JOIN guest u ON u.mall_id=v.mall_id AND u.id=v.visitor_id
 JOIN mall m ON m.id=v.mall_id WHERE v.mall_id=scope_id('mall') AND v.id=scope_id('visit')
 AND u.subject=current_setting('icon.subject',true) AND v.revoked_at IS NULL AND v.expires_at>now() AND m.active)
$$;
REVOKE ALL ON FUNCTION catalog_next_change() FROM PUBLIC;
