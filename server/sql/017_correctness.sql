-- Retain only session-scoped fingerprints of QR retries. Clear on logout and expiry.
ALTER TABLE guest_session ADD COLUMN entry_keys jsonb NOT NULL DEFAULT '{}';
DROP INDEX guest_cleanup;
CREATE INDEX guest_cleanup ON guest_session(expires_at)
 WHERE qr_id IS NOT NULL OR arrived_node IS NOT NULL OR active_thread IS NOT NULL OR entry_keys<>'{}';

CREATE OR REPLACE FUNCTION clear_guest_location() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 NEW.entry_keys:='{}';
 NEW.qr_id:=NULL;
 NEW.arrived_node:=NULL;
 NEW.arrived_map:=NULL;
 NEW.arrived_revision:=NULL;
 NEW.active_thread:=NULL;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION purge_expired_access() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM login_challenge WHERE expires_at<=now();
 DELETE FROM login_limit WHERE until_at<=now();
 DELETE FROM verification WHERE "expiresAt"<=now();
 DELETE FROM "session" WHERE "expiresAt"<=now();
 UPDATE guest_session SET entry_keys='{}',qr_id=NULL,arrived_node=NULL,arrived_map=NULL,arrived_revision=NULL,active_thread=NULL
 WHERE (expires_at<=now() OR revoked_at IS NOT NULL)
  AND (qr_id IS NOT NULL OR arrived_node IS NOT NULL OR active_thread IS NOT NULL OR entry_keys<>'{}');
END $$;

-- A single QR can promise multiple units. Historical promises represent one unit.
ALTER TABLE coupon ADD COLUMN quantity integer GENERATED ALWAYS AS
 (coalesce((promise->>'quantity')::integer,1)) STORED CHECK(quantity BETWEEN 1 AND 1000000);

-- Physical units include reservations until redemption. Cancellation and expiry release them.
CREATE FUNCTION stock_held(m uuid,p uuid) RETURNS bigint LANGUAGE sql STABLE
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(sum(quantity),0) FROM coupon WHERE mall_id=m AND product_id=p
 AND cancelled_at IS NULL AND redeemed_at IS NULL AND expires_at>now()
$$;
REVOKE ALL ON FUNCTION stock_held(uuid,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION visitor_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN QUERY WITH stock AS (
 SELECT v.*, 'coupons'=ANY(g.features) AS enabled,
 least((v.data->>'qty')::int - limits.total, CASE WHEN p.units IS NOT NULL THEN p.units-stock_held(p.mall_id,p.id) END) AS available,
 (v.data->>'perVisitor')::int - limits.mine AS personal
 FROM published_catalog() v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
 AND g.state='active' AND g.starts_at<=now() AND g.ends_at>now()
 LEFT JOIN catalog_item p ON p.mall_id=g.mall_id AND p.id=coalesce((v.data->>'productId')::uuid,v.id)
 LEFT JOIN LATERAL (SELECT coalesce(sum(c.quantity),0) total,
 coalesce(sum(c.quantity) FILTER(WHERE c.visitor_id=(SELECT coupon_guest())),0) mine
 FROM coupon c WHERE c.mall_id=g.mall_id AND c.offer_id=v.id AND c.cancelled_at IS NULL) limits ON v.kind='offer'
 )
 SELECT s.id,s.store_id,s.store_name,s.kind,CASE WHEN s.kind='offer' THEN
 s.data || jsonb_build_object('qty',s.available,'perVisitor',least(s.available,s.personal),'claimable',s.enabled)
 ELSE s.data END,s.revision,s.boundary FROM stock s
 WHERE (s.kind<>'offer' AND (s.available IS NULL OR s.available>0))
 OR (s.kind='offer' AND s.available>0 AND s.personal>0);
END $$;

CREATE OR REPLACE FUNCTION qualified_inventory() RETURNS TABLE(id uuid,store_id uuid,kind text,data jsonb,boundary bigint,units integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT v.id,v.store_id,v.kind,(v.data-'image'-'terms') || CASE WHEN p.id IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
 'keywords',coalesce(p.approved->'keywords','[]'::jsonb)||jsonb_build_array(p.approved#>>'{name,ar}',p.approved#>>'{name,en}'),
 'serves',p.approved->'serves','catId',p.approved->'catId')) ELSE '{}'::jsonb END,v.boundary,CASE WHEN coalesce(p.units,i.units) IS NOT NULL THEN
 (coalesce(p.units,i.units)-stock_held(i.mall_id,coalesce(i.product_id,i.id)))::int END
 FROM visitor_catalog() v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
 JOIN catalog_item i ON i.mall_id=g.mall_id AND i.id=v.id AND i.store_id=v.store_id
 LEFT JOIN catalog_item p ON p.mall_id=i.mall_id AND p.store_id=i.store_id AND p.id=i.product_id
 WHERE v.kind IN ('offer','product') AND g.state='active' AND 'ai'=ANY(g.features)
 AND g.starts_at<=now() AND now()<g.ends_at AND coalesce(p.units,i.units,1)>0
$$;

CREATE OR REPLACE FUNCTION campaign_offers() RETURNS TABLE(offer uuid, shop uuid, title jsonb, details jsonb,
 blocker text, hours jsonb, agent boolean, grant_end bigint)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT i.id,s.id,coalesce(l.name,jsonb_build_object('ar',s.name,'en',s.name)),i.approved-'image',
 CASE WHEN NOT s.active OR NOT coalesce(l.listed,false) OR NOT EXISTS(SELECT FROM occupancy o WHERE o.mall_id=s.mall_id AND o.store_id=s.id AND ended_at IS NULL) THEN 'listing'
 WHEN g.id IS NULL OR NOT ('offer'=ANY(g.features) AND 'ai'=ANY(g.features)) THEN 'subscription'
 WHEN i.id IS NULL OR i.held OR i.pub<>'active' OR i.stock<>'in' THEN 'offer'
 WHEN i.product_id IS NOT NULL AND (p.approved IS NULL OR p.held OR p.pub<>'active' OR p.stock<>'in'
  OR p.approved->>'priceMinor' IS DISTINCT FROM i.approved->>'beforeMinor' OR NOT 'product'=ANY(g.features)) THEN 'product'
 WHEN (SELECT coalesce(sum(quantity),0) FROM coupon c WHERE c.mall_id=i.mall_id AND c.offer_id=i.id AND c.cancelled_at IS NULL)>=(i.approved->>'qty')::integer
 OR p.units<=(SELECT coalesce(sum(quantity),0) FROM coupon c WHERE c.mall_id=i.mall_id AND c.product_id=p.id AND c.cancelled_at IS NULL AND c.redeemed_at IS NULL AND c.expires_at>now()) THEN 'quota'
 END,
 coalesce((SELECT e->'hours' FROM jsonb_array_elements(a.settings->'exceptions') e WHERE e->>'storeId'=s.id::text LIMIT 1),a.settings->'hours'),
 coalesce(a.enabled,false),floor(extract(epoch from g.ends_at)*1000)::bigint
 FROM store s LEFT JOIN listing l ON (l.mall_id,l.store_id)=(s.mall_id,s.id)
 LEFT JOIN catalog_item i ON i.mall_id=s.mall_id AND i.store_id=s.id AND i.kind='offer' AND i.approved IS NOT NULL
 LEFT JOIN catalog_item p ON (p.mall_id,p.id)=(i.mall_id,i.product_id)
 LEFT JOIN catalog_grant g ON g.mall_id=s.mall_id AND g.store_id=s.id AND g.state='active' AND g.starts_at<=now() AND g.ends_at>now()
 LEFT JOIN agent_policy a ON a.mall_id=s.mall_id
 WHERE s.mall_id=scope_id('mall') AND campaign_access(false) AND (scope_id('store') IS NULL OR s.id=scope_id('store'))
$$;

CREATE OR REPLACE FUNCTION pilot_snapshot() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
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
     AND (i.approved->>'qty')::int>(SELECT coalesce(sum(quantity),0) FROM coupon k
         WHERE k.mall_id=m AND k.offer_id=i.id AND k.cancelled_at IS NULL)
     AND coalesce(i.units,1)>0
     AND (i.product_id IS NULL OR EXISTS(SELECT FROM catalog_item j
       JOIN catalog_grant pg ON pg.mall_id=j.mall_id AND pg.store_id=j.store_id
         AND pg.state='active' AND pg.starts_at<=now() AND pg.ends_at>now() AND 'product'=ANY(pg.features)
       WHERE j.mall_id=m AND j.store_id=s.id AND j.id=i.product_id AND j.kind='product' AND j.pub='active'
       AND j.stock='in' AND NOT j.held AND j.approved->>'priceMinor'=i.approved->>'beforeMinor'
       AND (j.units IS NULL OR j.units>(SELECT coalesce(sum(quantity),0) FROM coupon k WHERE k.mall_id=m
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

DROP FUNCTION coupon_action(text,uuid,text,text,text);
CREATE OR REPLACE FUNCTION coupon_action(op text,target_id uuid,request_key text,digest_in text,sealed_in text,requested integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); sid uuid:=scope_id('visit'); visitor uuid:=coupon_guest();
 review coupon_review%ROWTYPE; c coupon%ROWTYPE; item record; offer uuid; payload jsonb;
 action_name text:=op; stamp timestamptz; deadline timestamptz; result_id uuid;
BEGIN
 IF visitor IS NULL THEN RETURN '{"error":401}'; END IF;
 IF op<>'confirm' THEN
  SELECT * INTO review FROM coupon_review WHERE mall_id=m AND session_id=sid AND review_key=request_key;
  IF FOUND THEN
   IF review.target<>target_id OR review.action<>op
    OR (op='claim' AND coalesce((review.promise->>'quantity')::int,1) IS DISTINCT FROM requested)
    OR review.result IS NOT NULL THEN RETURN '{"error":409}'; END IF;
   IF review.expires_at<=clock_timestamp() THEN RETURN '{"error":410}'; END IF;
   RETURN jsonb_build_object('proof',review.id,'quote',review.promise,'until',floor(extract(epoch FROM review.expires_at)*1000));
  END IF;
 END IF;
 IF op='confirm' THEN
  SELECT * INTO review FROM coupon_review WHERE mall_id=m AND session_id=sid AND visitor_id=visitor AND id=target_id FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":409}'; END IF;
  IF review.nonce IS NOT NULL THEN
   IF review.nonce=request_key THEN RETURN jsonb_build_object('id',review.result); END IF;
   RETURN '{"error":409}';
  END IF;
  IF EXISTS(SELECT FROM coupon_review WHERE mall_id=m AND session_id=sid AND nonce=request_key) THEN RETURN '{"error":409}'; END IF;
  action_name:=review.action;
  target_id:=review.target;
  requested:=coalesce((review.promise->>'quantity')::int,1);
 END IF;
 IF action_name='claim' THEN
  IF requested IS NULL OR requested NOT BETWEEN 1 AND 1000000 THEN RETURN '{"error":422}'; END IF;
  offer:=target_id;
  -- Serialise competing claims across devices and linked offers. Re-read after waiting.
  IF op='confirm' THEN
   PERFORM 1 FROM catalog_item i WHERE i.mall_id=m AND i.id=offer AND i.kind='offer' FOR UPDATE;
   PERFORM 1 FROM catalog_item p JOIN catalog_item i ON i.mall_id=p.mall_id AND i.product_id=p.id
    WHERE i.mall_id=m AND i.id=offer FOR UPDATE OF p;
   PERFORM 1 FROM catalog_grant g JOIN catalog_item i USING(mall_id,store_id)
    WHERE i.mall_id=m AND i.id=offer AND g.state='active' FOR SHARE OF g;
  END IF;
  SELECT v.*,x.currency,x.timezone INTO item FROM visitor_catalog() v JOIN mall x ON x.id=m
   WHERE v.id=offer AND v.kind='offer' AND v.data->>'claimable'='true';
  IF NOT FOUND THEN RETURN '{"error":409}'; END IF;
  IF requested>least((item.data->>'qty')::int,(item.data->>'perVisitor')::int) THEN RETURN '{"error":409}'; END IF;
  payload:=jsonb_build_object('offerId',offer,'storeId',item.store_id,'store',item.store_name,
    'title',item.data->'name','terms',item.data->'terms','priceMinor',item.data->'priceMinor',
    'currency',item.currency,'timezone',item.timezone,'expiresAt',item.data->'end','revision',item.revision,'beforeMinor',item.data->'beforeMinor');
  -- Keep reviews already open during the upgrade comparable at confirmation.
  IF op<>'confirm' OR review.promise ? 'quantity' THEN
   payload:=payload || jsonb_build_object('quantity',requested,'unitPriceMinor',item.data->'priceMinor',
    'priceMinor',(item.data->>'priceMinor')::bigint*requested,
    'beforeMinor',(item.data->>'beforeMinor')::bigint*requested);
  END IF;
  deadline:=to_timestamp(item.boundary::float8/1000);
 ELSIF action_name='cancel' THEN
  SELECT * INTO c FROM coupon WHERE mall_id=m AND visitor_id=visitor AND id=target_id FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
  IF c.redeemed_at IS NOT NULL OR c.cancelled_at IS NOT NULL THEN RETURN '{"error":409}'; END IF;
  payload:=c.promise;
  deadline:=c.expires_at;
 ELSE RETURN '{"error":422}';
 END IF;
 stamp:=clock_timestamp();
 IF stamp>=deadline OR (op='confirm' AND stamp>=review.expires_at) THEN RETURN '{"error":410}'; END IF;
 IF op<>'confirm' THEN
  deadline:=least(deadline,stamp+interval '5 minutes');
  INSERT INTO coupon_review(mall_id,session_id,visitor_id,action,target,promise,expires_at,review_key)
    VALUES(m,sid,visitor,action_name,target_id,payload,deadline,request_key) RETURNING id INTO result_id;
  RETURN jsonb_build_object('proof',result_id,'quote',payload,'until',floor(extract(epoch FROM deadline)*1000));
 END IF;
 IF review.promise IS DISTINCT FROM payload OR coupon_guest() IS DISTINCT FROM visitor THEN RETURN '{"error":409}'; END IF;
 IF action_name='cancel' THEN
  UPDATE coupon SET cancelled_at=stamp WHERE mall_id=m AND id=c.id;
  result_id:=c.id;
 ELSE
  INSERT INTO coupon(mall_id,store_id,visitor_id,offer_id,product_id,code_digest,sealed_code,promise,issued_at,expires_at)
   VALUES(m,item.store_id,visitor,offer,(item.data->>'productId')::uuid,digest_in,sealed_in,payload,stamp,
    to_timestamp((payload->>'expiresAt')::float8/1000)) RETURNING id INTO result_id;
 END IF;
 UPDATE coupon_review SET nonce=request_key,result=result_id WHERE mall_id=m AND id=review.id;
 RETURN jsonb_build_object('id',result_id);
END $$;

REVOKE ALL ON FUNCTION coupon_action(text,uuid,text,text,text,integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION coupon_register(op text,code_hash text,request_key text,mark text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); shop uuid:=scope_id('store'); member uuid:=coupon_staff('m.redeem');
 c coupon%ROWTYPE; previous coupon_attempt%ROWTYPE; stamp timestamptz; outcome_name text; attempt uuid;
BEGIN
 IF member IS NULL OR op NOT IN ('check','redeem') THEN RETURN '{"error":403}'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('register:'||member,0));
 SELECT * INTO previous FROM coupon_attempt WHERE mall_id=m AND member_id=member AND operation=op AND nonce=request_key;
 IF FOUND THEN
  IF previous.fingerprint<>mark OR previous.at<clock_timestamp()-interval '24 hours' THEN RETURN '{"error":409}'; END IF;
  IF op='redeem' THEN
   RETURN jsonb_build_object('attemptId',previous.id,'result',previous.outcome,'replayed',true);
  END IF;
 END IF;
 IF (SELECT count(*) FROM coupon_attempt WHERE member_id=member AND outcome='invalid'
     AND at>clock_timestamp()-interval '1 minute')>=10 THEN RETURN '{"error":429}'; END IF;
 SELECT * INTO c FROM coupon WHERE mall_id=m AND store_id=shop AND code_digest=code_hash FOR UPDATE;
 stamp:=clock_timestamp();
 IF coupon_staff('m.redeem') IS DISTINCT FROM member THEN RETURN '{"error":403}'; END IF;
 outcome_name:=CASE WHEN c.id IS NULL THEN 'invalid' WHEN c.redeemed_at IS NOT NULL THEN 'used'
  WHEN c.cancelled_at IS NOT NULL THEN 'cancelled' WHEN c.expires_at<=stamp THEN 'expired' ELSE 'valid' END;
 IF op='redeem' AND outcome_name='valid' THEN
  -- Same transaction as the one-way transition below. Never consume on check or replay.
  WITH consumed AS (
   UPDATE catalog_item SET units=greatest(0,units-c.quantity),
    stock=CASE WHEN units<=c.quantity THEN 'out' ELSE stock END,
    revision=revision+1,updated_at=stamp
   WHERE mall_id=m AND store_id=shop AND id=c.product_id AND kind='product' AND units IS NOT NULL
   RETURNING mall_id,store_id,id,kind,revision,stock,units
  )
  INSERT INTO catalog_event(mall_id,store_id,item_id,kind,revision,actor,action,snapshot)
   SELECT mall_id,store_id,id,kind,revision,scope_id('actor'),'redeem',
     jsonb_build_object('stock',stock,'units',units,'quantity',c.quantity)
   FROM consumed;
  UPDATE coupon SET redeemed_by=member,redeemed_at=stamp WHERE mall_id=m AND id=c.id;
 END IF;
 IF previous.id IS NOT NULL THEN
  -- Never replay a successful check if the coupon is no longer valid.
  IF previous.outcome<>outcome_name THEN RETURN '{"error":409}'; END IF;
  attempt:=previous.id;
 ELSE
  INSERT INTO coupon_attempt(mall_id,store_id,member_id,coupon_id,operation,outcome,nonce,fingerprint)
   VALUES(m,shop,member,c.id,op,outcome_name,request_key,mark) RETURNING id INTO attempt;
 END IF;
 RETURN jsonb_build_object('attemptId',attempt,'result',outcome_name) ||
   CASE WHEN op='check' AND outcome_name='valid' THEN jsonb_build_object('quote',c.promise) ELSE '{}'::jsonb END;
END $$;
