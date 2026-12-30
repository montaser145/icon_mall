-- Reuse the invoker's execution plans. A guest has no staff session and cannot
-- take the admin branch. Keep the subject checks on guest_session under RLS.
CREATE OR REPLACE FUNCTION directory_access(writing boolean) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF scope_id('sid') IS NOT NULL AND EXISTS (
   SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
   WHERE c.session_id=scope_id('sid') AND c.assured AND m.mall_id=scope_id('mall')
   AND m.role='admin' AND (m.permissions IS NULL OR 'structure'=ANY(m.permissions))
   AND (NOT writing OR m.writable)
 ) THEN RETURN true; END IF;
 IF writing OR writing IS NULL OR scope_id('visit') IS NULL THEN RETURN false; END IF;
 RETURN EXISTS (
   SELECT FROM guest_session g JOIN mall x ON x.id=g.mall_id
   WHERE g.mall_id=scope_id('mall') AND g.id=scope_id('visit') AND g.revoked_at IS NULL
   AND g.expires_at>now() AND x.active AND (x.saas_end IS NULL OR x.saas_end>now())
 );
END $$;

-- Check staff identity only for staff, not once per store on visitor reads.
ALTER POLICY bound_store ON store USING (
  mall_id=scope_id('mall') AND (scope_id('store') IS NULL OR id=scope_id('store'))
  AND (SELECT scope_id('sid') IS NOT NULL)
  AND EXISTS (SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
    WHERE c.session_id=scope_id('sid') AND m.mall_id=store.mall_id
      AND (m.store_id IS NULL OR m.store_id=store.id))
);

-- Reuse the seven-table join plan across directory, visit and assistant
-- requests. Row filters still run under the caller's role on every call.
CREATE FUNCTION directory_entries(target_map uuid, show_all boolean)
RETURNS TABLE (id uuid,name jsonb,way jsonb,"floorName" jsonb,"categoryId" uuid,
 "floorId" uuid,unit integer,"unitId" uuid,"shapeId" text,accuracy text,"nodeId" uuid,listed boolean)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN QUERY select l.store_id as id,l.name,l.way,f.name as "floorName",l.category_id as "categoryId",u.floor_id as "floorId",u.number as unit,
 u.id as "unitId",s.shape_id as "shapeId",s.accuracy,n.id as "nodeId",l.listed
 from listing l join store t on (t.mall_id,t.id)=(l.mall_id,l.store_id) and t.active
 join occupancy o on (o.mall_id,o.store_id)=(l.mall_id,l.store_id)
 join mall_unit u on (u.mall_id,u.id)=(o.mall_id,o.unit_id)
 join mall_floor f on (f.mall_id,f.id)=(u.mall_id,u.floor_id)
 left join unit_shape s on (s.mall_id,s.map_id,s.unit_id)=(u.mall_id,target_map,u.id)
 left join map_node n on (n.mall_id,n.map_id,n.unit_id)=(u.mall_id,target_map,u.id) and n.active
 where o.ended_at is null and (l.listed or show_all)
 order by f.level,u.number,l.store_id;
END $$;
REVOKE ALL ON FUNCTION directory_entries(uuid,boolean) FROM PUBLIC;

-- Only public, non-personal map data can be reused, and only for the same
-- repeatable-read generation. Invalidate in the writer's transaction, including
-- maintenance edits outside editStructure. One invalidation per statement/mall.
ALTER TABLE map_version ADD COLUMN public_generation uuid NOT NULL DEFAULT gen_random_uuid();
CREATE FUNCTION invalidate_public_map() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   UPDATE map_version SET public_generation=gen_random_uuid()
   WHERE mall_id IN (SELECT mall_id FROM changed UNION SELECT mall_id FROM previous);
 ELSE
   UPDATE map_version SET public_generation=gen_random_uuid()
   WHERE mall_id IN (SELECT mall_id FROM changed);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION invalidate_public_map() FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mall_floor','directory_category','mall_unit','unit_shape','store','listing','occupancy','map_node','map_edge'] LOOP
   EXECUTE format('CREATE TRIGGER map_insert AFTER INSERT ON %I REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION invalidate_public_map()',t);
   EXECUTE format('CREATE TRIGGER map_update AFTER UPDATE ON %I REFERENCING OLD TABLE AS previous NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION invalidate_public_map()',t);
   EXECUTE format('CREATE TRIGGER map_delete AFTER DELETE ON %I REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION invalidate_public_map()',t);
 END LOOP;
END $$;

-- Preserve the P5/P9 predicates and per-visitor quotas. PL/pgSQL keeps
-- the query plans on the connection, never the session-dependent results.
CREATE OR REPLACE FUNCTION published_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN QUERY WITH clock AS (SELECT floor(extract(epoch FROM now())*1000)::bigint AS ms),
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
 AND p.store_id=e.store_id AND p.approved->>'priceMinor'=e.approved->>'beforeMinor'));
END $$;
CREATE OR REPLACE FUNCTION catalog_next_change() RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN (SELECT min(boundary) FROM catalog_item i JOIN catalog_grant g USING(mall_id,store_id)
 JOIN listing l USING(mall_id,store_id) JOIN store s ON s.id=i.store_id AND s.mall_id=i.mall_id
 CROSS JOIN LATERAL unnest(ARRAY[floor(extract(epoch FROM starts_at)*1000)::bigint,
 floor(extract(epoch FROM ends_at)*1000)::bigint,(approved->>'start')::bigint,(approved->>'end')::bigint]) boundary
 WHERE i.mall_id=scope_id('mall') AND s.active AND l.listed AND i.approved IS NOT NULL AND NOT i.held
 AND i.pub='active' AND g.state='active' AND i.kind=ANY(g.features) AND ends_at>now() AND boundary>extract(epoch FROM now())*1000
 AND EXISTS(SELECT FROM guest_session v JOIN guest u ON u.mall_id=v.mall_id AND u.id=v.visitor_id
 JOIN mall m ON m.id=v.mall_id WHERE v.mall_id=scope_id('mall') AND v.id=scope_id('visit')
 AND u.subject=current_setting('icon.subject',true) AND v.revoked_at IS NULL AND v.expires_at>now() AND m.active AND (m.saas_end IS NULL OR m.saas_end>now())));
END $$;
CREATE OR REPLACE FUNCTION visitor_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN QUERY WITH stock AS (
 SELECT v.*, 'coupons'=ANY(g.features) AS enabled,
 least((v.data->>'qty')::int - limits.total, p.units - reserved.units) AS available,
 (v.data->>'perVisitor')::int - limits.mine AS personal
 FROM published_catalog() v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
 AND g.state='active' AND g.starts_at<=now() AND g.ends_at>now()
 LEFT JOIN catalog_item p ON p.mall_id=g.mall_id AND p.id=(v.data->>'productId')::uuid
 LEFT JOIN LATERAL (SELECT count(*) total, count(*) FILTER(WHERE c.visitor_id=(SELECT coupon_guest())) mine
 FROM coupon c WHERE c.mall_id=g.mall_id AND c.offer_id=v.id AND c.cancelled_at IS NULL) limits ON v.kind='offer'
 LEFT JOIN LATERAL (SELECT count(*) units FROM coupon c WHERE c.mall_id=g.mall_id AND c.product_id=p.id
 AND c.cancelled_at IS NULL AND c.redeemed_at IS NULL AND c.expires_at>now()) reserved ON p.units IS NOT NULL
 )
 SELECT s.id,s.store_id,s.store_name,s.kind,CASE WHEN s.kind='offer' THEN
 s.data || jsonb_build_object('qty',s.available,'perVisitor',least(s.available,s.personal),'claimable',s.enabled)
 ELSE s.data END,s.revision,s.boundary FROM stock s
 WHERE s.kind<>'offer' OR (s.available>0 AND s.personal>0);
END $$;
