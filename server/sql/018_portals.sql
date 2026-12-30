-- Device favorites are per mall, not a list of cross-tenant identifiers.
ALTER TABLE guest ADD COLUMN favorites uuid[] NOT NULL DEFAULT '{}' CHECK(cardinality(favorites)<=100);

CREATE TABLE store_service(
 mall_id uuid, store_id uuid, revision integer NOT NULL DEFAULT 0,
 hours jsonb, closed_until timestamptz, target uuid, note text, reason text,
 status text CHECK(status IN ('pending','approved','rejected','cancelled')),
 PRIMARY KEY(mall_id,store_id), FOREIGN KEY(mall_id,store_id) REFERENCES store,
 FOREIGN KEY(mall_id,target) REFERENCES mall_unit,
 CHECK(status IS NULL OR target IS NOT NULL)
);
ALTER TABLE store_service ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_service FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
 EXECUTE format('CREATE POLICY bootstrap ON store_service TO %I USING(true)',current_user);
END $$;
CREATE POLICY service_read ON store_service FOR SELECT USING (mall_id=scope_id('mall') AND
 ((store_id=scope_id('store') AND ops_member('m.store',false) IS NOT NULL) OR directory_access(false) AND scope_id('visit') IS NULL));
CREATE POLICY service_write ON store_service USING (mall_id=scope_id('mall') AND
 ((store_id=scope_id('store') AND ops_member('m.store',true) IS NOT NULL) OR directory_access(true)));

-- A merchant may see vacant unit labels, never another merchant's occupancy data.
CREATE FUNCTION vacant_units() RETURNS TABLE(id uuid,number int,floor jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT u.id,u.number,f.name FROM mall_unit u JOIN mall_floor f ON (u.mall_id,u.floor_id)=(f.mall_id,f.id)
 WHERE u.mall_id=scope_id('mall') AND ops_member('m.store',false) IS NOT NULL
 AND NOT EXISTS(SELECT FROM occupancy o WHERE o.mall_id=u.mall_id AND o.unit_id=u.id AND o.ended_at IS NULL)
 ORDER BY f.level,u.number
$$;

CREATE FUNCTION store_times() RETURNS TABLE(id uuid,hours jsonb,until_ms float8)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.store_id,s.hours,CASE WHEN s.closed_until>now() THEN extract(epoch FROM s.closed_until)*1000 END FROM store_service s
 WHERE s.mall_id=scope_id('mall') AND coupon_guest() IS NOT NULL
 AND (s.hours IS NOT NULL OR s.closed_until>now())
$$;

-- Keep neutral directory and already-issued promises, stop new sales during temporary closure.
ALTER FUNCTION visitor_catalog() RENAME TO inventory_before_closure;
CREATE FUNCTION visitor_catalog() RETURNS TABLE(id uuid,store_id uuid,store_name jsonb,kind text,data jsonb,revision int,boundary bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT i.* FROM inventory_before_closure() i WHERE NOT EXISTS(
   SELECT FROM store_service s WHERE s.mall_id=scope_id('mall') AND s.store_id=i.store_id AND s.closed_until>now())
$$;

-- Create a fresh credential and one fixed-scope membership. Never attach an existing phone.
CREATE FUNCTION enroll_business(is_mall boolean, label text, contact text, mobile text, credential text, existing uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); shop uuid; person uuid:=gen_random_uuid();
BEGIN
 IF is_mall THEN
  IF NOT billing_platform() OR existing IS NOT NULL THEN RETURN NULL; END IF;
  INSERT INTO mall(name,currency) VALUES(label,'ILS') RETURNING id INTO m;
  INSERT INTO map_version(mall_id,asset,published_at) VALUES(m,'directory-only',now());
  INSERT INTO mall_floor(mall_id,level,name) VALUES(m,0,'{"ar":"الأرضي","en":"Ground"}');
 ELSE
  IF NOT may_manage_team(true) OR scope_id('store') IS NOT NULL OR NOT EXISTS(
    SELECT FROM identity_choices() a JOIN auth_context c ON c.selection=a.id
    WHERE c.session_id=scope_id('sid') AND c.assured AND a.mall_id=m AND a.role='admin'
    AND a.writable AND (a.permissions IS NULL OR 'stores'=ANY(a.permissions))) THEN RETURN NULL; END IF;
  IF existing IS NULL THEN
   INSERT INTO store(mall_id,name) VALUES(m,label) RETURNING id INTO shop;
  ELSE
   SELECT id INTO shop FROM store WHERE mall_id=m AND id=existing AND active FOR UPDATE;
   IF NOT FOUND OR EXISTS(SELECT FROM membership WHERE mall_id=m AND store_id=shop AND role='owner' AND active) THEN RETURN NULL; END IF;
  END IF;
 END IF;
 INSERT INTO "user"(id,name,email,"phoneNumber") VALUES(person,contact,person::text||'@staff.invalid',mobile);
 INSERT INTO account("userId","accountId","providerId",password) VALUES(person,person::text,'credential',credential);
 INSERT INTO principal(id) VALUES(person);
 INSERT INTO membership(user_id,mall_id,store_id,role) VALUES(person,m,shop,CASE WHEN is_mall THEN 'admin' ELSE 'owner' END);
 RETURN coalesce(shop,m);
END $$;

CREATE FUNCTION unowned_stores() RETURNS TABLE(id uuid,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.name FROM store s WHERE s.mall_id=scope_id('mall') AND s.active AND may_manage_team(false)
 AND scope_id('store') IS NULL AND NOT EXISTS(SELECT FROM membership a WHERE a.mall_id=s.mall_id AND a.store_id=s.id AND a.role='owner' AND a.active)
 ORDER BY s.name,s.id
$$;

-- Never use current model prices. Reuse the original settlement and its four ordered counters.
CREATE FUNCTION reconcile_attempt(ticket uuid,inc int,outc int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r agent_attempt;
BEGIN
 IF NOT billing_platform() THEN RETURN false; END IF;
 SELECT * INTO r FROM agent_attempt WHERE mall_id=scope_id('mall') AND id=ticket AND completed_at IS NULL
 AND started_at<=now()-interval '15 minutes' AND cardinality(buckets)=4 FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM set_config('icon.visit',r.session_id::text,true);
 RETURN agent_settle(ticket,inc,outc);
END $$;

CREATE FUNCTION stock_snapshot(product uuid,attempt_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); shop uuid:=scope_id('store'); held bigint; physical int;
BEGIN
 IF attempt_id IS NOT NULL THEN
  SELECT c.product_id INTO product FROM coupon_attempt a JOIN coupon c ON (c.mall_id,c.id)=(a.mall_id,a.coupon_id)
   WHERE a.id=attempt_id AND a.mall_id=m AND a.store_id=shop AND a.member_id=coupon_staff('m.redeem') AND a.outcome='valid';
 ELSIF NOT catalog_access('product',false) THEN RETURN NULL;
 END IF;
 SELECT units INTO physical FROM catalog_item WHERE mall_id=m AND store_id=shop AND kind='product' AND id=product;
 IF NOT FOUND THEN RETURN NULL; END IF;
 held:=stock_held(m,product);
 RETURN jsonb_build_object('physical',physical,'held',held,'available',CASE WHEN physical IS NOT NULL THEN greatest(0,physical-held) END);
END $$;
REVOKE ALL ON FUNCTION vacant_units(),store_times(),visitor_catalog(),enroll_business(boolean,text,text,text,text,uuid),
 unowned_stores(),reconcile_attempt(uuid,int,int),stock_snapshot(uuid,uuid) FROM PUBLIC;
