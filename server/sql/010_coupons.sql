ALTER TABLE membership ADD UNIQUE(mall_id,store_id,id);

CREATE TABLE coupon (
 mall_id uuid, store_id uuid NOT NULL, id uuid DEFAULT gen_random_uuid(), visitor_id uuid NOT NULL,
 offer_id uuid NOT NULL, kind text NOT NULL DEFAULT 'offer' CHECK(kind='offer'),
 product_id uuid, product_kind text NOT NULL DEFAULT 'product' CHECK(product_kind='product'),
 code_digest text NOT NULL, sealed_code text NOT NULL, promise jsonb NOT NULL,
 issued_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 redeemed_at timestamptz, redeemed_by uuid, cancelled_at timestamptz,
 PRIMARY KEY(mall_id,id), UNIQUE(mall_id,store_id,id), UNIQUE(mall_id,code_digest),
 FOREIGN KEY(mall_id,visitor_id) REFERENCES guest,
 FOREIGN KEY(mall_id,store_id,offer_id,kind) REFERENCES catalog_item(mall_id,store_id,id,kind),
 FOREIGN KEY(mall_id,store_id,product_id,product_kind) REFERENCES catalog_item(mall_id,store_id,id,kind),
 FOREIGN KEY(mall_id,store_id,redeemed_by) REFERENCES membership(mall_id,store_id,id),
 CHECK(issued_at < expires_at AND (redeemed_by IS NULL)=(redeemed_at IS NULL)),
 CHECK(redeemed_at IS NULL OR (cancelled_at IS NULL AND redeemed_at>=issued_at AND redeemed_at<expires_at)),
 CHECK(cancelled_at IS NULL OR (cancelled_at>=issued_at AND cancelled_at<expires_at))
);
CREATE INDEX coupon_wallet ON coupon(mall_id,visitor_id,issued_at DESC);
CREATE INDEX coupon_quota ON coupon(mall_id,offer_id,visitor_id) WHERE cancelled_at IS NULL;
CREATE INDEX coupon_inventory ON coupon(mall_id,product_id,expires_at) WHERE redeemed_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX coupon_shop ON coupon(mall_id,store_id,issued_at DESC);

CREATE TABLE coupon_review (
 mall_id uuid, visitor_id uuid NOT NULL, session_id uuid NOT NULL, id uuid DEFAULT gen_random_uuid(),
 review_key text NOT NULL, UNIQUE(mall_id,session_id,review_key),
 action text NOT NULL CHECK(action IN ('claim','cancel')), target uuid NOT NULL,
 promise jsonb NOT NULL, expires_at timestamptz NOT NULL, nonce text, result uuid,
 PRIMARY KEY(mall_id,id), UNIQUE(mall_id,session_id,nonce),
 FOREIGN KEY(mall_id,visitor_id,session_id) REFERENCES guest_session(mall_id,visitor_id,id),
 FOREIGN KEY(mall_id,result) REFERENCES coupon,
 CHECK((nonce IS NULL)=(result IS NULL))
);
CREATE INDEX coupon_review_expiry ON coupon_review(expires_at);
CREATE TABLE coupon_attempt (
 mall_id uuid, store_id uuid NOT NULL, id uuid DEFAULT gen_random_uuid(), member_id uuid NOT NULL,
 coupon_id uuid, at timestamptz NOT NULL DEFAULT clock_timestamp(), operation text NOT NULL CHECK(operation IN ('check','redeem')),
 outcome text NOT NULL CHECK(outcome IN ('valid','invalid','used','expired','cancelled')),
 nonce text NOT NULL, fingerprint text NOT NULL, PRIMARY KEY(mall_id,id), UNIQUE(mall_id,member_id,operation,nonce),
 FOREIGN KEY(mall_id,store_id,member_id) REFERENCES membership(mall_id,store_id,id),
 FOREIGN KEY(mall_id,store_id,coupon_id) REFERENCES coupon(mall_id,store_id,id),
 CHECK((outcome='invalid')=(coupon_id IS NULL))
);
CREATE UNIQUE INDEX one_redemption ON coupon_attempt(mall_id,coupon_id) WHERE operation='redeem' AND outcome='valid';
CREATE INDEX register_activity ON coupon_attempt(mall_id,store_id,at DESC);
CREATE INDEX register_limit ON coupon_attempt(member_id,at DESC);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['coupon','coupon_review','coupon_attempt'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
 END LOOP;
END $$;
CREATE FUNCTION coupon_guest() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.visitor_id FROM guest_session s JOIN guest g ON (g.mall_id,g.id)=(s.mall_id,s.visitor_id)
 JOIN mall m ON m.id=s.mall_id WHERE s.id=scope_id('visit') AND s.mall_id=scope_id('mall')
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND g.subject=current_setting('icon.subject',true)
 AND m.active AND (m.saas_end IS NULL OR m.saas_end>clock_timestamp())
$$;
CREATE POLICY own_wallet ON coupon FOR SELECT USING(mall_id=scope_id('mall') AND visitor_id=coupon_guest());

-- Keep the existing publication checks and apply the same remaining quotas to catalog, visits and AI.
ALTER FUNCTION visitor_catalog() RENAME TO published_catalog;
CREATE FUNCTION visitor_catalog() RETURNS TABLE(
 id uuid, store_id uuid, store_name jsonb, kind text, data jsonb, revision integer, boundary bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH stock AS (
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
 WHERE s.kind<>'offer' OR (s.available>0 AND s.personal>0)
$$;

CREATE FUNCTION coupon_action(op text,target_id uuid,request_key text,digest_in text,sealed_in text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); sid uuid:=scope_id('visit'); visitor uuid:=coupon_guest();
 review coupon_review%ROWTYPE; c coupon%ROWTYPE; item record; offer uuid; payload jsonb;
 action_name text:=op; stamp timestamptz; deadline timestamptz; result_id uuid;
BEGIN
 IF visitor IS NULL THEN RETURN '{"error":401}'; END IF;
 IF op<>'confirm' THEN
  SELECT * INTO review FROM coupon_review WHERE mall_id=m AND session_id=sid AND review_key=request_key;
  IF FOUND THEN
   IF review.target<>target_id OR review.action<>op OR review.result IS NOT NULL THEN RETURN '{"error":409}'; END IF;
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
 END IF;
 IF action_name='claim' THEN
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
  payload:=jsonb_build_object('offerId',offer,'storeId',item.store_id,'store',item.store_name,
    'title',item.data->'name','terms',item.data->'terms','priceMinor',item.data->'priceMinor',
    'currency',item.currency,'timezone',item.timezone,'expiresAt',item.data->'end','revision',item.revision,'beforeMinor',item.data->'beforeMinor');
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

CREATE FUNCTION coupon_staff(capability text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT m.id FROM identity_choices() m JOIN auth_context a ON a.selection=m.id AND a.session_id=scope_id('sid')
 WHERE m.mall_id=scope_id('mall') AND m.store_id=scope_id('store') AND (a.assured OR (
   NOT EXISTS(SELECT FROM "user" u WHERE u.id=scope_id('actor') AND u."twoFactorEnabled")
   AND NOT EXISTS(SELECT FROM identity_choices() i WHERE i.role='admin')))
 AND (m.permissions IS NULL OR capability=ANY(m.permissions))
 AND ((capability='m.redeem' AND m.writable AND m.role IN ('cashier','employee','owner'))
   OR (capability='m.coupons' AND m.role IN ('employee','owner')))
$$;

CREATE FUNCTION coupon_register(op text,code_hash text,request_key text,mark text)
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

CREATE FUNCTION coupon_summary() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('issued',count(*),'redeemed',count(redeemed_at),'cancelled',count(cancelled_at),
 'expired',count(*) FILTER(WHERE expires_at<=now() AND redeemed_at IS NULL AND cancelled_at IS NULL),
 'recent',coalesce((SELECT jsonb_agg(r) FROM (SELECT a.operation,a.outcome,a.at
 FROM coupon_attempt a WHERE a.mall_id=scope_id('mall') AND a.store_id=scope_id('store')
 ORDER BY a.at DESC LIMIT 30) r),'[]'))
 FROM coupon WHERE mall_id=scope_id('mall') AND store_id=scope_id('store')
 HAVING coupon_staff('m.coupons') IS NOT NULL
$$;
CREATE FUNCTION purge_coupon_reviews() RETURNS void LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 DELETE FROM coupon_review WHERE expires_at<=now() AND (result IS NULL OR expires_at<now()-interval '1 day')
$$;
REVOKE ALL ON FUNCTION coupon_guest(),coupon_staff(text),published_catalog(),visitor_catalog(),
 coupon_action(text,uuid,text,text,text),coupon_register(text,text,text,text),coupon_summary(),purge_coupon_reviews() FROM PUBLIC;
