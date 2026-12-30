-- One membership holds at most a dozen capabilities. Work them out once per query, not once per row.
CREATE FUNCTION ops_caps(writing boolean DEFAULT false) RETURNS text[] LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(c),'{}') FROM unnest(ARRAY['m.settings','m.billing','m.coupons','m.offers','m.products','m.store',
  'campaigns','moderation','subs','finance','ai','audit','settings']) c WHERE ops_member(c,writing) IS NOT NULL
$$;
CREATE FUNCTION ops_self() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT selection FROM auth_context WHERE session_id=scope_id('sid')
$$;
-- A request about the subscription belongs to the store, not to the owner who typed it.
ALTER POLICY cases_read ON help_ticket USING (
 (source='mall' AND (SELECT billing_platform())) OR (mall_id=scope_id('mall') AND ((SELECT ops_member('settings')) IS NOT NULL
 OR (source='visitor' AND sender=(SELECT coupon_guest()))
 OR (source='shop' AND store_id=scope_id('store') AND CASE WHEN kind='support' THEN sender=(SELECT ops_member('m.settings'))
  ELSE (SELECT ops_member('m.billing')) IS NOT NULL END))));
-- A mall whose contract ended is read only. Asking the platform about it must stay possible.
ALTER POLICY cases_create ON help_ticket WITH CHECK (mall_id=scope_id('mall') AND
 ((source='visitor' AND sender=coupon_guest()) OR (source='mall' AND sender=ops_member('settings'))
 OR (source='shop' AND store_id=scope_id('store') AND sender=ops_member(CASE WHEN kind='support' THEN 'm.settings' ELSE 'm.billing' END,true))));
ALTER POLICY own_inbox ON notification USING (
 (mall_id IS NULL AND recipient=scope_id('actor') AND (SELECT billing_platform())) OR
 (mall_id=scope_id('mall') AND ((perm='visitor' AND recipient=(SELECT coupon_guest()))
  OR (recipient=(SELECT ops_self()) AND perm=ANY((SELECT ops_caps())::text[])))));
-- Reading is personal, also while the mall is read only.
ALTER POLICY own_read ON notification USING (
 (mall_id IS NULL AND recipient=scope_id('actor') AND (SELECT billing_platform())) OR
 (mall_id=scope_id('mall') AND ((perm='visitor' AND recipient=(SELECT coupon_guest()))
  OR (recipient=(SELECT ops_self()) AND perm=ANY((SELECT ops_caps())::text[])))));
ALTER POLICY audit_feed ON operation_event USING (
 (mall_id IS NULL AND (SELECT billing_platform())) OR (mall_id=scope_id('mall') AND (SELECT ops_member('audit')) IS NOT NULL));

-- Two hundred coupons are one unread line with a count, not two hundred lines per employee.
ALTER TABLE notification ADD n integer NOT NULL DEFAULT 1;
CREATE OR REPLACE FUNCTION notify_ops(m uuid,shop uuid,cap text,topic text,ev text,ref uuid,only_member uuid DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE who uuid; scope uuid:=CASE WHEN cap<>'platform' THEN m END;
BEGIN
 FOR who IN
  SELECT p.id FROM principal p WHERE cap='platform' AND p.active AND p.platform_owner AND p.notify->>topic IS DISTINCT FROM 'false'
  UNION ALL
  SELECT u.id FROM membership u JOIN principal p ON p.id=u.user_id
  WHERE cap<>'platform' AND u.mall_id=m AND u.store_id IS NOT DISTINCT FROM shop AND u.active AND p.active
  AND (only_member IS NULL OR u.id=only_member)
  AND (u.permissions IS NULL OR cap=ANY(u.permissions)) AND p.notify->>topic IS DISTINCT FROM 'false'
  AND CASE WHEN cap IN ('settings','ai') THEN u.role='admin'
   WHEN cap IN ('finance','subs') THEN u.role IN ('admin','finance')
   WHEN cap IN ('campaigns','moderation') THEN u.role IN ('admin','moderator')
   WHEN cap IN ('m.billing','m.store') THEN u.role='owner'
   WHEN cap='m.settings' THEN u.role IN ('owner','employee','cashier')
   ELSE u.role IN ('owner','employee') END
 LOOP
  -- Tickets open one by one. A line that another coupon is counting right now is skipped, never waited for.
  IF ev NOT LIKE 'support.%' THEN
   UPDATE notification SET n=n+1,at=clock_timestamp(),target=ref WHERE id=(SELECT x.id FROM notification x
    WHERE x.recipient=who AND x.read_at IS NULL AND x.event=ev AND x.perm=cap AND x.mall_id IS NOT DISTINCT FROM scope
    LIMIT 1 FOR UPDATE SKIP LOCKED);
   IF FOUND THEN CONTINUE; END IF;
  END IF;
  INSERT INTO notification(mall_id,recipient,perm,event,target) VALUES(scope,who,cap,ev,ref);
 END LOOP;
END $$;
DROP INDEX unread_feed;
CREATE INDEX unread_feed ON notification(recipient,event) WHERE read_at IS NULL;
CREATE INDEX notification_age ON notification(at);

-- The visitor can answer the mall while the complaint is open.
ALTER TABLE help_reply DROP CONSTRAINT help_reply_origin_check;
ALTER TABLE help_reply ADD CONSTRAINT help_reply_origin_check CHECK(origin IN ('visitor','shop','mall','platform'));
CREATE OR REPLACE FUNCTION ticket_reply(ticket uuid,expected int,message text,finish boolean,follow boolean)
 RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t help_ticket%ROWTYPE; who text; ev text; cap text;
BEGIN
 SELECT * INTO t FROM help_ticket WHERE id=ticket AND
 ((source='mall' AND billing_platform()) OR (mall_id=scope_id('mall') AND
 (ops_member('settings',source<>'mall') IS NOT NULL OR (source='visitor' AND sender=coupon_guest())
 OR (source='shop' AND store_id=scope_id('store')
 AND CASE WHEN kind='support' THEN sender=ops_member('m.settings',true) ELSE ops_member('m.billing',true) IS NOT NULL END)))) FOR UPDATE;
 IF NOT FOUND THEN RETURN -404; END IF;
 IF t.revision<>expected THEN RETURN -409; END IF;
 cap:=CASE WHEN t.kind='support' THEN 'm.settings' ELSE 'm.billing' END;
 IF follow THEN
  IF finish OR t.done THEN RETURN -409; END IF;
  IF t.source='visitor' AND t.sender=coupon_guest() THEN
   IF (SELECT count(*) FROM help_reply r WHERE r.ticket_id=t.id AND r.origin='visitor' AND r.at>now()-interval '1 hour')>=10 THEN RETURN -429; END IF;
   who:='visitor';
  ELSIF t.source='shop' AND t.store_id=scope_id('store') AND ops_member(cap,true) IS NOT NULL THEN who:='shop';
  ELSIF t.source='mall' AND ops_member('settings') IS NOT NULL THEN who:='mall';
  ELSE RETURN -403; END IF;
 ELSIF t.source='mall' AND billing_platform() THEN who:='platform';
 ELSIF t.source<>'mall' AND ops_member('settings',true) IS NOT NULL THEN who:='mall';
 ELSE RETURN -403; END IF;
 IF t.done AND finish THEN RETURN -409; END IF;
 UPDATE help_ticket SET revision=revision+1,done=finish,updated_at=now() WHERE id=t.id;
 INSERT INTO help_reply(ticket_id,revision,origin,body) VALUES(t.id,expected+1,who,message);
 ev:=CASE WHEN finish THEN 'support.close' WHEN t.done THEN 'support.reopen' ELSE 'support.reply' END;
 INSERT INTO operation_event(mall_id,actor,role,action,target,change)
 VALUES(t.mall_id,CASE WHEN who NOT IN ('platform','visitor') THEN scope_id('actor') END,who,ev,t.id,jsonb_build_object('revision',expected+1,'done',finish));
 IF t.source='mall' THEN
  INSERT INTO operation_event(actor,role,action,target) VALUES(CASE WHEN who='platform' THEN scope_id('actor') END,who,ev,t.id);
 END IF;
 IF who IN ('platform','shop','visitor') THEN PERFORM notify_ops(t.mall_id,NULL,'settings','support',ev,t.id);
 ELSIF t.source='mall' THEN PERFORM notify_ops(NULL,NULL,'platform','support',ev,t.id);
 ELSIF t.source='visitor' THEN INSERT INTO notification(mall_id,recipient,perm,event,target) VALUES(t.mall_id,t.sender,'visitor',ev,t.id);
 ELSE PERFORM notify_ops(t.mall_id,t.store_id,cap,'support',ev,t.id,CASE WHEN t.kind='support' THEN t.sender END); END IF;
 RETURN expected+1;
END $$;

-- Said once, a week before the end, unless the next period is already there.
CREATE FUNCTION remind_ending() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE g record; said integer:=0;
BEGIN
 FOR g IN SELECT c.mall_id,c.store_id,c.id FROM catalog_grant c WHERE c.state='active' AND c.ends_at>now() AND c.ends_at<now()+interval '7 days'
  AND NOT EXISTS (SELECT FROM catalog_grant o WHERE o.mall_id=c.mall_id AND o.store_id=c.store_id AND o.state='active' AND o.ends_at>c.ends_at)
  AND NOT EXISTS (SELECT FROM operation_event e WHERE e.mall_id=c.mall_id AND e.action='subscription.ending' AND e.target=c.id AND e.at>now()-interval '8 days')
 LOOP
  PERFORM notify_ops(g.mall_id,g.store_id,'m.billing','billing','subscription.ending',g.id);
  INSERT INTO operation_event(mall_id,role,action,target) VALUES(g.mall_id,'system','subscription.ending',g.id);
  said:=said+1;
 END LOOP;
 RETURN said;
END $$;
REVOKE ALL ON FUNCTION ops_caps(boolean),ops_self(),remind_ending() FROM PUBLIC;
