-- Read-only operational facts for the selected mall. No caller-supplied
-- tenant, personal details, visitor locations, prices or provider credentials.
CREATE FUNCTION pilot_snapshot() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid := scope_id('mall'); snapshot jsonb;
BEGIN
 IF NOT EXISTS (
   SELECT FROM identity_choices() u JOIN auth_context c ON c.selection=u.id
   WHERE c.session_id=scope_id('sid') AND c.assured AND u.mall_id=m
   AND u.role='admin' AND u.store_id IS NULL AND scope_id('store') IS NULL
   AND (u.permissions IS NULL OR u.permissions @> ARRAY['staff','structure','subs','moderation','ai'])
 ) THEN RETURN NULL; END IF;

 WITH RECURSIVE
 edition AS (SELECT * FROM map_version WHERE mall_id=m AND published_at IS NOT NULL),
 placed AS (
   SELECT s.id, n.id AS node, u.floor_id, sh.accuracy
   FROM store s JOIN listing l ON l.mall_id=m AND l.store_id=s.id AND l.listed
   JOIN occupancy o ON o.mall_id=m AND o.store_id=s.id AND o.ended_at IS NULL
   JOIN mall_unit u ON u.mall_id=m AND u.id=o.unit_id
   JOIN edition e ON true
   JOIN map_node n ON n.mall_id=m AND n.map_id=e.id AND n.unit_id=u.id AND n.active
   LEFT JOIN unit_shape sh ON sh.mall_id=m AND sh.map_id=e.id AND sh.unit_id=u.id
   WHERE s.mall_id=m AND s.active
 ),
 nodes AS (
   SELECT n.* FROM map_node n JOIN edition e ON n.map_id=e.id
   WHERE n.mall_id=m AND n.active AND (n.kind<>'unit' OR EXISTS(SELECT FROM placed p WHERE p.node=n.id))
 ),
 anchors AS (
   SELECT q.slug, n.id, n.name, f.name AS floor, f.level
   FROM mall_qr q JOIN nodes n ON n.map_id=q.map_id AND n.id=q.node_id AND n.kind<>'unit'
   JOIN mall_floor f ON f.mall_id=m AND f.id=n.floor_id WHERE q.mall_id=m AND q.enabled
 ),
 edges AS (
   SELECT x.a,x.b FROM map_edge x JOIN edition e ON e.id=x.map_id
   JOIN nodes a ON a.id=x.a JOIN nodes b ON b.id=x.b WHERE x.mall_id=m AND x.accessible
 ),
 links AS (SELECT a,b FROM edges UNION ALL SELECT b,a FROM edges),
 reachable(id) AS (
   (SELECT id FROM anchors ORDER BY slug LIMIT 1)
   UNION SELECT l.b FROM links l JOIN reachable r ON r.id=l.a
 ),
 crew AS (
   SELECT u.store_id,
   bool_or(u.role IN ('owner','employee') AND (u.permissions IS NULL OR 'm.offers'=ANY(u.permissions))) AS merchant,
   bool_or(u.role IN ('owner','employee','cashier') AND (u.permissions IS NULL OR 'm.redeem'=ANY(u.permissions))) AS cashier
   FROM membership u JOIN principal p ON p.id=u.user_id AND p.active AND NOT p.platform_owner
   WHERE u.mall_id=m AND u.active AND u.store_id IS NOT NULL GROUP BY u.store_id
 ),
 checks AS (
   SELECT s.id,s.name,p.accuracy,
   p.accuracy IS NOT NULL AS mapped,
   NOT EXISTS(SELECT FROM campaign_store cs WHERE cs.mall_id=m AND cs.store_id=s.id AND cs.hidden) AS visible,
   EXISTS(SELECT FROM reachable r WHERE r.id=p.node) AS connected,
   coalesce(c.merchant,false) AS merchant,coalesce(c.cashier,false) AS cashier,
   EXISTS(SELECT FROM catalog_grant g WHERE g.mall_id=m AND g.store_id=s.id AND g.state='active'
     AND g.starts_at<=now() AND g.ends_at>now() AND g.features @> ARRAY['ai','offer','coupons']) AS plan,
   EXISTS(SELECT FROM catalog_item i WHERE i.mall_id=m AND i.store_id=s.id AND i.kind='offer'
     AND i.approved IS NOT NULL AND i.pub='active' AND NOT i.held AND i.stock='in'
     AND (i.approved->>'start')::bigint<=extract(epoch FROM now())*1000
     AND (i.approved->>'end')::bigint>extract(epoch FROM now())*1000
     AND (i.approved->>'qty')::int>(SELECT count(*) FROM coupon k
         WHERE k.mall_id=m AND k.offer_id=i.id AND k.cancelled_at IS NULL)
     AND coalesce(i.units,1)>0
     AND (i.product_id IS NULL OR EXISTS(SELECT FROM catalog_item j
       JOIN catalog_grant pg ON pg.mall_id=j.mall_id AND pg.store_id=j.store_id
         AND pg.state='active' AND pg.starts_at<=now() AND pg.ends_at>now() AND 'product'=ANY(pg.features)
       WHERE j.mall_id=m AND j.store_id=s.id AND j.id=i.product_id AND j.kind='product' AND j.pub='active'
       AND j.stock='in' AND NOT j.held AND j.approved->>'priceMinor'=i.approved->>'beforeMinor'
       AND (j.units IS NULL OR j.units>(SELECT count(*) FROM coupon k WHERE k.mall_id=m
         AND k.product_id=j.id AND k.cancelled_at IS NULL AND k.redeemed_at IS NULL AND k.expires_at>now()))))
   ) AS offer
   FROM store s LEFT JOIN placed p ON p.id=s.id LEFT JOIN crew c ON c.store_id=s.id
   WHERE s.mall_id=m AND s.active
 )
 SELECT jsonb_build_object(
   'checked',now(),'active',x.active AND (x.saas_end IS NULL OR x.saas_end>now()),
   'map',(SELECT revision FROM edition),
   'anchors',coalesce((SELECT jsonb_agg(to_jsonb(a)-'id' ORDER BY level,slug) FROM anchors a),'[]'),
   'connected',EXISTS(SELECT FROM anchors) AND NOT EXISTS(
     SELECT FROM anchors a WHERE NOT EXISTS(SELECT FROM reachable r WHERE r.id=a.id)),
   'agent',coalesce(ap.enabled AND jsonb_array_length(ap.settings->'hours'->'days')>0,false),
   'caps',coalesce(ap.monthly>0 AND ap.daily>0 AND ap.per_session>0 AND af.allocation>0,false),
   'shops',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.name,s.id) FROM checks s),'[]')
 ) INTO snapshot FROM mall x LEFT JOIN agent_policy ap ON ap.mall_id=x.id LEFT JOIN agent_fund af ON af.mall_id=x.id
 WHERE x.id=m;
 RETURN snapshot;
END $$;
REVOKE ALL ON FUNCTION pilot_snapshot() FROM PUBLIC;
