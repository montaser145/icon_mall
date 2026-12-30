-- The catalog functions planned their joins again on every call. PL/pgSQL keeps the plan with the connection, never a
-- result. The rules are those of the earlier files, word for word.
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
 FROM eligible e CROSS JOIN clock c
 LEFT JOIN eligible p ON p.id=e.product_id AND p.kind='product' AND p.store_id=e.store_id
  AND p.approved->>'priceMinor'=e.approved->>'beforeMinor'
 WHERE (e.kind<>'offer' OR (e.approved->>'start')::bigint<=c.ms AND (e.approved->>'end')::bigint>c.ms)
 AND (e.product_id IS NULL OR p.id IS NOT NULL);
END $$;
-- What the mall offers right now, the same for every visitor, so many visitors can share one read.
-- A coupon can hold several pieces. A store that closed for a while sells nothing until it opens again.
CREATE FUNCTION shelf_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN RETURN QUERY
WITH published AS MATERIALIZED (SELECT * FROM published_catalog() p WHERE NOT EXISTS(SELECT FROM store_service x
  WHERE x.mall_id=scope_id('mall') AND x.store_id=p.store_id AND x.closed_until>now())),
 taken AS (SELECT c.offer_id,sum(c.quantity) AS n FROM coupon c WHERE c.mall_id=scope_id('mall') AND c.cancelled_at IS NULL
  AND c.offer_id IN (SELECT p.id FROM published p WHERE p.kind='offer') GROUP BY 1),
 promised AS (SELECT c.product_id,sum(c.quantity) AS n FROM coupon c WHERE c.mall_id=scope_id('mall') AND c.product_id IS NOT NULL
  AND c.cancelled_at IS NULL AND c.redeemed_at IS NULL AND c.expires_at>now() GROUP BY 1),
 stock AS (
 SELECT v.*,'coupons'=ANY(g.features) AS enabled,
  least((v.data->>'qty')::int-coalesce(t.n,0),p.units-coalesce(r.n,0)) AS available
 FROM published v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
  AND g.state='active' AND g.starts_at<=now() AND g.ends_at>now()
 LEFT JOIN catalog_item p ON p.mall_id=g.mall_id AND p.id=coalesce((v.data->>'productId')::uuid,v.id)
 LEFT JOIN taken t ON t.offer_id=v.id LEFT JOIN promised r ON r.product_id=p.id
 )
 SELECT s.id,s.store_id,s.store_name,s.kind,CASE WHEN s.kind='offer'
  THEN s.data||jsonb_build_object('qty',s.available,'claimable',s.enabled) ELSE s.data END,s.revision,s.boundary
 FROM stock s WHERE coalesce(s.available,1)>0;
END $$;
-- The same, less what this visitor already took. The claim itself decides by this one.
CREATE OR REPLACE FUNCTION visitor_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN RETURN QUERY
WITH mine AS (SELECT c.offer_id,sum(c.quantity) AS n FROM coupon c WHERE c.mall_id=scope_id('mall')
  AND c.visitor_id=(SELECT coupon_guest()) AND c.cancelled_at IS NULL GROUP BY 1),
 personal AS (SELECT s.*,least((s.data->>'qty')::int,(s.data->>'perVisitor')::int-coalesce(m.n,0)) AS remaining
  FROM shelf_catalog() s LEFT JOIN mine m ON m.offer_id=s.id)
 SELECT p.id,p.store_id,p.store_name,p.kind,CASE WHEN p.kind='offer'
  THEN p.data||jsonb_build_object('perVisitor',p.remaining) ELSE p.data END,p.revision,p.boundary
 FROM personal p WHERE p.kind<>'offer' OR p.remaining>0;
END $$;
CREATE OR REPLACE FUNCTION qualified_inventory() RETURNS TABLE(id uuid,store_id uuid,kind text,data jsonb,boundary bigint,units integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN RETURN QUERY
WITH promised AS (SELECT c.product_id,sum(c.quantity) AS n FROM coupon c WHERE c.mall_id=scope_id('mall') AND c.product_id IS NOT NULL
  AND c.cancelled_at IS NULL AND c.redeemed_at IS NULL AND c.expires_at>now() GROUP BY 1)
SELECT v.id,v.store_id,v.kind,(v.data-'image'-'terms') || CASE WHEN p.id IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
 'keywords',coalesce(p.approved->'keywords','[]'::jsonb)||jsonb_build_array(p.approved#>>'{name,ar}',p.approved#>>'{name,en}'),
 'serves',p.approved->'serves','catId',p.approved->'catId')) ELSE '{}'::jsonb END,v.boundary,(coalesce(p.units,i.units)-coalesce(r.n,0))::int
 FROM shelf_catalog() v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
 JOIN catalog_item i ON i.mall_id=g.mall_id AND i.id=v.id AND i.store_id=v.store_id
 LEFT JOIN catalog_item p ON p.mall_id=i.mall_id AND p.store_id=i.store_id AND p.id=i.product_id
 LEFT JOIN promised r ON r.product_id=coalesce(i.product_id,i.id)
 WHERE v.kind IN ('offer','product') AND g.state='active' AND 'ai'=ANY(g.features)
 AND g.starts_at<=now() AND now()<g.ends_at AND coalesce(p.units,i.units,1)>0;
END $$;
DROP FUNCTION inventory_before_closure();
REVOKE ALL ON FUNCTION shelf_catalog() FROM PUBLIC;
-- Management also sees a suspended store on its unit.
CREATE OR REPLACE FUNCTION directory_entries(target_map uuid, show_all boolean)
RETURNS TABLE (id uuid,name jsonb,way jsonb,"floorName" jsonb,"categoryId" uuid,
 "floorId" uuid,unit integer,"unitId" uuid,"shapeId" text,accuracy text,"nodeId" uuid,listed boolean)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN QUERY select l.store_id as id,l.name,l.way,f.name as "floorName",l.category_id as "categoryId",u.floor_id as "floorId",u.number as unit,
 u.id as "unitId",s.shape_id as "shapeId",s.accuracy,n.id as "nodeId",l.listed
 from listing l join store t on (t.mall_id,t.id)=(l.mall_id,l.store_id) and (t.active or show_all)
 join occupancy o on (o.mall_id,o.store_id)=(l.mall_id,l.store_id)
 join mall_unit u on (u.mall_id,u.id)=(o.mall_id,o.unit_id)
 join mall_floor f on (f.mall_id,f.id)=(u.mall_id,u.floor_id)
 left join unit_shape s on (s.mall_id,s.map_id,s.unit_id)=(u.mall_id,target_map,u.id)
 left join map_node n on (n.mall_id,n.map_id,n.unit_id)=(u.mall_id,target_map,u.id) and n.active
 where o.ended_at is null and (l.listed or show_all)
 order by f.level,u.number,l.store_id;
END $$;
