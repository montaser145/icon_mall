-- What the mall offers right now, the same for every visitor, so many visitors can share one read.
CREATE FUNCTION shelf_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH published AS MATERIALIZED (SELECT * FROM published_catalog()),
 taken AS (SELECT c.offer_id,count(*) AS n FROM coupon c WHERE c.mall_id=scope_id('mall') AND c.cancelled_at IS NULL
  AND c.offer_id IN (SELECT p.id FROM published p WHERE p.kind='offer') GROUP BY 1),
 promised AS (SELECT c.product_id,count(*) AS n FROM coupon c WHERE c.mall_id=scope_id('mall') AND c.product_id IS NOT NULL
  AND c.cancelled_at IS NULL AND c.redeemed_at IS NULL AND c.expires_at>now() GROUP BY 1),
 stock AS (
 SELECT v.*,'coupons'=ANY(g.features) AS enabled,
  least((v.data->>'qty')::int-coalesce(t.n,0),p.units-coalesce(r.n,0)) AS available
 FROM published v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
  AND g.state='active' AND g.starts_at<=now() AND g.ends_at>now()
 LEFT JOIN catalog_item p ON p.mall_id=g.mall_id AND p.id=(v.data->>'productId')::uuid
 LEFT JOIN taken t ON t.offer_id=v.id LEFT JOIN promised r ON r.product_id=p.id
 )
 SELECT s.id,s.store_id,s.store_name,s.kind,CASE WHEN s.kind='offer'
  THEN s.data||jsonb_build_object('qty',s.available,'claimable',s.enabled) ELSE s.data END,s.revision,s.boundary
 FROM stock s WHERE s.kind<>'offer' OR s.available>0
$$;
-- The same, less what this visitor already took. The claim itself decides by this one.
CREATE OR REPLACE FUNCTION visitor_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH mine AS (SELECT c.offer_id,count(*) AS n FROM coupon c WHERE c.mall_id=scope_id('mall')
  AND c.visitor_id=(SELECT coupon_guest()) AND c.cancelled_at IS NULL GROUP BY 1),
 personal AS (SELECT s.*,least((s.data->>'qty')::int,(s.data->>'perVisitor')::int-coalesce(m.n,0)) AS remaining
  FROM shelf_catalog() s LEFT JOIN mine m ON m.offer_id=s.id)
 SELECT p.id,p.store_id,p.store_name,p.kind,CASE WHEN p.kind='offer'
  THEN p.data||jsonb_build_object('perVisitor',p.remaining) ELSE p.data END,p.revision,p.boundary
 FROM personal p WHERE p.kind<>'offer' OR p.remaining>0
$$;
CREATE OR REPLACE FUNCTION qualified_inventory() RETURNS TABLE(id uuid,store_id uuid,kind text,data jsonb,boundary bigint,units integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT v.id,v.store_id,v.kind,(v.data-'image'-'terms') || CASE WHEN p.id IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
 'keywords',coalesce(p.approved->'keywords','[]'::jsonb)||jsonb_build_array(p.approved#>>'{name,ar}',p.approved#>>'{name,en}'),
 'serves',p.approved->'serves','catId',p.approved->'catId')) ELSE '{}'::jsonb END,v.boundary,coalesce(p.units,i.units)
 FROM shelf_catalog() v JOIN catalog_grant g ON g.mall_id=scope_id('mall') AND g.store_id=v.store_id
 JOIN catalog_item i ON i.mall_id=g.mall_id AND i.id=v.id AND i.store_id=v.store_id
 LEFT JOIN catalog_item p ON p.mall_id=i.mall_id AND p.store_id=i.store_id AND p.id=i.product_id
 WHERE v.kind IN ('offer','product') AND g.state='active' AND 'ai'=ANY(g.features)
 AND g.starts_at<=now() AND now()<g.ends_at AND coalesce(p.units,i.units,1)>0
$$;
ALTER POLICY own_wallet ON coupon USING(mall_id=scope_id('mall') AND visitor_id=(SELECT coupon_guest()));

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
  UPDATE coupon SET redeemed_by=member,redeemed_at=stamp WHERE mall_id=m AND id=c.id;
  -- The piece was promised until now and has left the shelf. Otherwise it would be promised to the next visitor.
  UPDATE catalog_item SET units=greatest(units-1,0),stock=CASE WHEN units<=1 THEN 'out' ELSE stock END
   WHERE mall_id=m AND id=c.product_id AND units IS NOT NULL;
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
   CASE WHEN op='check' AND outcome_name='valid' THEN jsonb_build_object('quote',c.promise)
    -- After a restart in the middle of a sale the cashier must know whether it was this sale.
    WHEN outcome_name='used' THEN jsonb_build_object('mine',c.redeemed_by=member,'title',c.promise->'title',
     'timezone',c.promise->'timezone','usedAt',floor(extract(epoch FROM c.redeemed_at)*1000))
    ELSE '{}'::jsonb END;
END $$;

CREATE OR REPLACE FUNCTION coupon_summary() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('issued',count(*),'redeemed',count(redeemed_at),'cancelled',count(cancelled_at),
 'expired',count(*) FILTER(WHERE expires_at<=now() AND redeemed_at IS NULL AND cancelled_at IS NULL),
 'recent',coalesce((SELECT jsonb_agg(r) FROM (SELECT a.operation,a.outcome,a.at,u.name AS "by",
  c.promise->'title' AS title,c.promise->'priceMinor' AS "priceMinor",c.promise->>'currency' AS currency
 FROM coupon_attempt a JOIN membership m ON m.id=a.member_id JOIN "user" u ON u.id=m.user_id
 LEFT JOIN coupon c ON c.mall_id=a.mall_id AND c.id=a.coupon_id
 WHERE a.mall_id=scope_id('mall') AND a.store_id=scope_id('store')
 ORDER BY a.at DESC LIMIT 30) r),'[]'))
 FROM coupon WHERE mall_id=scope_id('mall') AND store_id=scope_id('store')
 HAVING coupon_staff('m.coupons') IS NOT NULL
$$;
REVOKE ALL ON FUNCTION shelf_catalog() FROM PUBLIC;
