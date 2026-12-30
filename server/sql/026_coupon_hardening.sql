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
