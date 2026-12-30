-- A platform escalation is a separate case. Its text is chosen by the mall.
CREATE TABLE help_ticket (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mall_id uuid NOT NULL REFERENCES mall,
 store_id uuid, sender uuid NOT NULL, source text NOT NULL CHECK(source IN ('visitor','shop','mall')),
 kind text NOT NULL, subject text NOT NULL CHECK(length(trim(subject)) BETWEEN 2 AND 120),
 body text NOT NULL CHECK(length(trim(body)) BETWEEN 2 AND 2000),
 parent uuid UNIQUE, nonce text, revision int NOT NULL DEFAULT 1, done boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(mall_id,id), UNIQUE(mall_id,sender,nonce),
 FOREIGN KEY(mall_id,parent) REFERENCES help_ticket(mall_id,id),
 FOREIGN KEY(mall_id,store_id) REFERENCES store,
 CHECK(parent IS NULL OR source='mall'),
 CHECK((source='visitor')=(nonce IS NOT NULL)),
 CHECK((source='shop')=(store_id IS NOT NULL)),
 CHECK((source='shop' AND kind IN ('support','renewal','upgrade')) OR
 (source='visitor' AND kind='complaint') OR (source='mall' AND kind='support'))
);
CREATE INDEX help_queue ON help_ticket(mall_id,updated_at DESC,id);
CREATE INDEX help_sender ON help_ticket(sender,updated_at DESC);
CREATE UNIQUE INDEX single_open_request ON help_ticket(mall_id,store_id,kind) WHERE NOT done AND kind IN ('renewal','upgrade');
CREATE TABLE help_reply (
 ticket_id uuid REFERENCES help_ticket, revision int CHECK(revision>1),
 origin text NOT NULL CHECK(origin IN ('shop','mall','platform')),
 body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000),
 at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(ticket_id,revision)
);
CREATE TABLE notification (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mall_id uuid REFERENCES mall, recipient uuid NOT NULL,
 perm text NOT NULL, event text NOT NULL, target uuid, at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
 CHECK((perm='platform')=(mall_id IS NULL))
);
CREATE INDEX inbox_feed ON notification(recipient,at DESC,id);
CREATE INDEX unread_feed ON notification(recipient) WHERE read_at IS NULL;
-- Safe projection. No general read privilege on access_log or free-form details.
CREATE TABLE operation_event (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mall_id uuid REFERENCES mall, actor uuid,
 role text NOT NULL, action text NOT NULL, target uuid, at timestamptz NOT NULL DEFAULT now(),
 change jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX operations_time ON operation_event(mall_id,at DESC,id);
CREATE INDEX operations_action ON operation_event(mall_id,action,at DESC);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['help_ticket','help_reply','notification','operation_event'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
 END LOOP;
END $$;

-- Resolve the selected membership again, including its role ceiling, on every operation.
CREATE FUNCTION ops_member(cap text,writing boolean DEFAULT false) RETURNS uuid LANGUAGE sql STABLE
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT m.id FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
 WHERE c.session_id=scope_id('sid') AND m.mall_id=scope_id('mall')
 AND m.store_id IS NOT DISTINCT FROM scope_id('store') AND (NOT writing OR m.writable)
 AND (m.role<>'admin' OR c.assured) AND (m.permissions IS NULL OR cap=ANY(m.permissions))
 AND CASE cap WHEN 'm.settings' THEN m.role IN ('cashier','employee','owner')
 WHEN 'm.billing' THEN m.role='owner'
 WHEN 'm.coupons' THEN m.role IN ('owner','employee')
 WHEN 'm.offers' THEN m.role IN ('owner','employee')
 WHEN 'm.products' THEN m.role IN ('owner','employee')
 WHEN 'm.store' THEN m.role='owner'
 WHEN 'campaigns' THEN m.role IN ('admin','moderator')
 WHEN 'moderation' THEN m.role IN ('admin','moderator')
 WHEN 'subs' THEN m.role IN ('admin','finance')
 WHEN 'finance' THEN m.role IN ('admin','finance')
 WHEN 'ai' THEN m.role='admin'
 WHEN 'audit' THEN m.role='admin'
 WHEN 'settings' THEN m.role='admin' ELSE false END
$$;
CREATE POLICY cases_read ON help_ticket FOR SELECT USING (
 (source='mall' AND billing_platform()) OR
 (mall_id=scope_id('mall') AND (ops_member('settings') IS NOT NULL
 OR (source='visitor' AND sender=coupon_guest())
 OR (source='shop' AND store_id=scope_id('store') AND sender=ops_member(CASE WHEN kind='support' THEN 'm.settings' ELSE 'm.billing' END)))));
CREATE POLICY cases_create ON help_ticket FOR INSERT WITH CHECK (mall_id=scope_id('mall') AND
 ((source='visitor' AND sender=coupon_guest()) OR (source='mall' AND sender=ops_member('settings',true))
 OR (source='shop' AND store_id=scope_id('store') AND sender=ops_member(CASE WHEN kind='support' THEN 'm.settings' ELSE 'm.billing' END,true))));
CREATE POLICY replies_read ON help_reply FOR SELECT USING (EXISTS(SELECT FROM help_ticket t WHERE t.id=ticket_id));
CREATE POLICY own_inbox ON notification FOR SELECT USING (
 (mall_id IS NULL AND billing_platform() AND recipient=scope_id('actor')) OR
 (mall_id=scope_id('mall') AND recipient=CASE WHEN perm='visitor' THEN coupon_guest() ELSE ops_member(perm) END));
CREATE POLICY own_read ON notification FOR UPDATE USING (
 (mall_id IS NULL AND billing_platform() AND recipient=scope_id('actor')) OR
 (mall_id=scope_id('mall') AND recipient=CASE WHEN perm='visitor' THEN coupon_guest() ELSE ops_member(perm,true) END));
CREATE POLICY audit_feed ON operation_event FOR SELECT USING (
 (mall_id IS NULL AND billing_platform()) OR (mall_id=scope_id('mall') AND ops_member('audit') IS NOT NULL));

-- Staff receive individual copies. Never put message text, prices or credentials in notifications.
CREATE FUNCTION notify_ops(m uuid,shop uuid,cap text,topic text,ev text,ref uuid,only_member uuid DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF cap='platform' THEN
  INSERT INTO notification(recipient,perm,event,target) SELECT p.id,cap,ev,ref FROM principal p
  WHERE p.active AND p.platform_owner AND p.notify->>topic IS DISTINCT FROM 'false';
 ELSE
  INSERT INTO notification(mall_id,recipient,perm,event,target)
  SELECT m,u.id,cap,ev,ref FROM membership u JOIN principal p ON p.id=u.user_id
  WHERE u.mall_id=m AND u.store_id IS NOT DISTINCT FROM shop AND u.active AND p.active
  AND (only_member IS NULL OR u.id=only_member)
  AND (u.permissions IS NULL OR cap=ANY(u.permissions)) AND p.notify->>topic IS DISTINCT FROM 'false'
  AND CASE WHEN cap IN ('settings','ai') THEN u.role='admin'
   WHEN cap IN ('finance','subs') THEN u.role IN ('admin','finance')
   WHEN cap IN ('campaigns','moderation') THEN u.role IN ('admin','moderator')
   WHEN cap IN ('m.billing','m.store') THEN u.role='owner'
   WHEN cap='m.settings' THEN u.role IN ('owner','employee','cashier')
   ELSE u.role IN ('owner','employee') END;
 END IF;
END $$;

CREATE FUNCTION ticket_created() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.parent IS NOT NULL AND NOT EXISTS(SELECT FROM help_ticket WHERE mall_id=NEW.mall_id AND id=NEW.parent AND source<>'mall' AND NOT done FOR UPDATE) THEN
  RAISE EXCEPTION 'Invalid escalation' USING ERRCODE='23514';
 END IF;
 INSERT INTO operation_event(mall_id,actor,role,action,target,change)
 VALUES(NEW.mall_id,scope_id('actor'),NEW.source,CASE WHEN NEW.source='mall' THEN 'support.escalate' ELSE 'support.open' END,NEW.id,jsonb_build_object('kind',NEW.kind));
 IF NEW.source='mall' THEN
  INSERT INTO operation_event(role,action,target) VALUES('mall','support.open',NEW.id);
  PERFORM notify_ops(NULL,NULL,'platform','support','support.open',NEW.id);
 ELSE
  PERFORM notify_ops(NEW.mall_id,NULL,'settings','support','support.'||NEW.kind,NEW.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ticket_open AFTER INSERT ON help_ticket FOR EACH ROW EXECUTE FUNCTION ticket_created();

-- Only a designated responder can close/reopen. The sender may follow up while open.
CREATE FUNCTION ticket_reply(ticket uuid,expected int,message text,finish boolean,follow boolean)
 RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t help_ticket%ROWTYPE; who text; ev text; cap text;
BEGIN
 SELECT * INTO t FROM help_ticket WHERE id=ticket AND
 ((source='mall' AND billing_platform()) OR (mall_id=scope_id('mall') AND
 (ops_member('settings',true) IS NOT NULL OR (source='shop' AND store_id=scope_id('store')
 AND sender=ops_member(CASE WHEN kind='support' THEN 'm.settings' ELSE 'm.billing' END,true))))) FOR UPDATE;
 IF NOT FOUND THEN RETURN -404; END IF;
 IF t.revision<>expected THEN RETURN -409; END IF;
 cap:=CASE WHEN t.kind='support' THEN 'm.settings' ELSE 'm.billing' END;
 IF follow THEN
  IF finish OR t.done THEN RETURN -409; END IF;
  IF t.source='shop' AND t.sender=ops_member(cap,true) THEN who:='shop';
  ELSIF t.source='mall' AND ops_member('settings',true) IS NOT NULL THEN who:='mall';
  ELSE RETURN -403; END IF;
 ELSIF t.source='mall' AND billing_platform() THEN who:='platform';
 ELSIF t.source<>'mall' AND ops_member('settings',true) IS NOT NULL THEN who:='mall';
 ELSE RETURN -403; END IF;
 IF t.done AND finish THEN RETURN -409; END IF;
 UPDATE help_ticket SET revision=revision+1,done=finish,updated_at=now() WHERE id=t.id;
 INSERT INTO help_reply(ticket_id,revision,origin,body) VALUES(t.id,expected+1,who,message);
 ev:=CASE WHEN finish THEN 'support.close' WHEN t.done THEN 'support.reopen' ELSE 'support.reply' END;
 INSERT INTO operation_event(mall_id,actor,role,action,target,change)
 VALUES(t.mall_id,CASE WHEN who<>'platform' THEN scope_id('actor') END,who,ev,t.id,jsonb_build_object('revision',expected+1,'done',finish));
 IF t.source='mall' THEN
  INSERT INTO operation_event(actor,role,action,target) VALUES(CASE WHEN who='platform' THEN scope_id('actor') END,who,ev,t.id);
 END IF;
 IF who='platform' OR who='shop' THEN PERFORM notify_ops(t.mall_id,NULL,'settings','support',ev,t.id);
 ELSIF t.source='mall' THEN PERFORM notify_ops(NULL,NULL,'platform','support',ev,t.id);
 ELSIF t.source='visitor' THEN INSERT INTO notification(mall_id,recipient,perm,event,target) VALUES(t.mall_id,t.sender,'visitor',ev,t.id);
 ELSE PERFORM notify_ops(t.mall_id,t.store_id,cap,'support',ev,t.id,t.sender); END IF;
 RETURN expected+1;
END $$;

-- Allow-list the transition fields. Never mirror raw payloads (profile, support, QR, bank references).
CREATE FUNCTION safe_change(d jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(d)
 WHERE (key IN ('active','hidden','enabled','paused','from','done') AND jsonb_typeof(value)='boolean')
 OR (key IN ('revision','rev','days') AND value#>>'{}' ~ '^[0-9]{1,10}$')
 OR (key='state' AND value#>>'{}' IN ('pending','approved','rejected','withdrawn'))
$$;
CREATE POLICY backfill_operations ON access_log FOR SELECT TO CURRENT_USER USING (true);
INSERT INTO operation_event(id,mall_id,actor,role,action,target,at,change)
 SELECT a.id,CASE WHEN p.platform_owner THEN NULL ELSE a.mall_id END,a.actor,
 CASE WHEN p.platform_owner THEN 'platform' ELSE 'staff' END,a.action,a.target,a.at,safe_change(a.details)
 FROM access_log a JOIN principal p ON p.id=a.actor WHERE p.platform_owner OR a.mall_id IS NOT NULL;
DROP POLICY backfill_operations ON access_log;
CREATE FUNCTION log_operation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=NEW.mall_id; shop uuid; actor_role text; item_kind text;
BEGIN
 SELECT CASE WHEN p.platform_owner THEN 'platform' ELSE coalesce(u.role,'staff') END INTO actor_role
 FROM principal p LEFT JOIN auth_context c ON c.session_id=scope_id('sid')
 LEFT JOIN membership u ON u.id=c.selection AND u.user_id=p.id WHERE p.id=NEW.actor;
 IF m IS NOT NULL OR actor_role='platform' THEN
  INSERT INTO operation_event(id,mall_id,actor,role,action,target,at,change)
  VALUES(NEW.id,CASE WHEN actor_role<>'platform' THEN m END,NEW.actor,actor_role,NEW.action,NEW.target,NEW.at,safe_change(NEW.details));
 END IF;
 IF NEW.action IN ('catalog.submit','catalog.approve','catalog.reject','catalog.hold','catalog.release') THEN
  SELECT store_id,kind INTO shop,item_kind FROM catalog_item WHERE mall_id=m AND id=NEW.target;
  IF NEW.action='catalog.submit' THEN
   PERFORM notify_ops(m,NULL,'moderation','offers',NEW.action,NEW.target);
  ELSE
   PERFORM notify_ops(m,shop,CASE item_kind WHEN 'offer' THEN 'm.offers' WHEN 'product' THEN 'm.products' ELSE 'm.store' END,'offers',NEW.action,NEW.target);
  END IF;
 ELSIF NEW.action IN ('shop/campaign','shop/dropCampaign') THEN
  PERFORM notify_ops(m,NULL,'campaigns','offers',NEW.action,NEW.target);
 ELSIF NEW.action IN ('admin/campaign','admin/campaignReview','admin/campaignPause','admin/visibility') THEN
  IF NEW.action='admin/visibility' THEN shop:=NEW.target;
  ELSE SELECT store_id INTO shop FROM campaign WHERE mall_id=m AND id=NEW.target; END IF;
  PERFORM notify_ops(m,shop,'m.offers','offers',coalesce('campaign.'||(NEW.details->>'state'),NEW.action),NEW.target);
 ELSIF NEW.action='placement.platform' THEN
  PERFORM notify_ops(m,NULL,'campaigns','offers',NEW.action,NEW.target);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER log_staff AFTER INSERT ON access_log FOR EACH ROW EXECUTE FUNCTION log_operation();

CREATE FUNCTION notify_finance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE shop uuid; ev text;
BEGIN
 IF TG_TABLE_NAME='billing_posting' THEN
  SELECT store_id INTO shop FROM billing_invoice WHERE mall_id=NEW.mall_id AND id=NEW.invoice_id;
  ev:=CASE WHEN NEW.reverses IS NULL THEN 'payment' ELSE 'reversal' END;
 ELSIF TG_TABLE_NAME='catalog_grant' THEN
  shop:=NEW.store_id; ev:='subscription.'||NEW.state;
 ELSE
  shop:=NEW.store_id; ev:=CASE WHEN NEW.void_at IS NULL THEN 'invoice' ELSE 'void' END;
 END IF;
 PERFORM notify_ops(NEW.mall_id,shop,CASE WHEN shop IS NULL THEN 'finance' ELSE 'm.billing' END,'billing',ev,NEW.id);
 RETURN NEW;
END $$;
CREATE TRIGGER notify_docs AFTER INSERT OR UPDATE OF void_at ON billing_invoice FOR EACH ROW EXECUTE FUNCTION notify_finance();
CREATE TRIGGER notify_pay AFTER INSERT ON billing_posting FOR EACH ROW EXECUTE FUNCTION notify_finance();
CREATE TRIGGER notify_plan AFTER INSERT OR UPDATE OF state,ends_at ON catalog_grant FOR EACH ROW EXECUTE FUNCTION notify_finance();

CREATE FUNCTION notify_coupon() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE ev text; employee membership%ROWTYPE;
BEGIN
 ev:=CASE WHEN NEW.redeemed_at IS NOT NULL THEN 'coupon.redeem' WHEN NEW.cancelled_at IS NOT NULL THEN 'coupon.cancel' ELSE 'coupon.issue' END;
 SELECT * INTO employee FROM membership WHERE id=NEW.redeemed_by;
 INSERT INTO operation_event(mall_id,actor,role,action,target) VALUES(NEW.mall_id,employee.user_id,coalesce(employee.role,'visitor'),ev,NEW.id);
 PERFORM notify_ops(NEW.mall_id,NEW.store_id,'m.coupons','coupons',ev,NEW.id);
 RETURN NEW;
END $$;
CREATE TRIGGER notify_coupons AFTER INSERT OR UPDATE OF redeemed_at,cancelled_at ON coupon FOR EACH ROW EXECUTE FUNCTION notify_coupon();
CREATE FUNCTION notify_threshold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid;
BEGIN
 IF NEW.bucket NOT LIKE 'session:%' THEN
  SELECT mall_id INTO m FROM agent_meter WHERE bucket=NEW.bucket;
  PERFORM notify_ops(m,NULL,CASE WHEN m IS NULL THEN 'platform' ELSE 'ai' END,'budget','budget.'||split_part(NEW.bucket,':',1)||'.'||NEW.threshold,NULL);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notify_caps AFTER INSERT ON agent_alert FOR EACH ROW EXECUTE FUNCTION notify_threshold();

REVOKE ALL ON FUNCTION ops_member(text,boolean),notify_ops(uuid,uuid,text,text,text,uuid,uuid),
 ticket_created(),ticket_reply(uuid,int,text,boolean,boolean),safe_change(jsonb),log_operation(),
 notify_finance(),notify_coupon(),notify_threshold() FROM PUBLIC;
