-- The cost of an attempt is evidence. It must survive when the visitor's question is erased.
ALTER TABLE agent_attempt DROP CONSTRAINT agent_attempt_mall_id_session_id_turn_id_fkey;
-- Ask each access question once per statement, not once per row.
ALTER POLICY funding ON agent_fund USING(mall_id=scope_id('mall') AND (SELECT billing_platform()));
ALTER POLICY settings_view ON agent_policy USING(mall_id=scope_id('mall') AND
 ((SELECT agent_admin(false)) OR (SELECT billing_platform()) OR (scope_id('visit') IS NOT NULL AND (SELECT directory_access(false)))));
ALTER POLICY own_turn ON agent_turn USING(mall_id=scope_id('mall') AND session_id=scope_id('visit') AND (SELECT directory_access(false)));
ALTER POLICY meter_read ON agent_meter USING(
 (mall_id IS NULL AND (SELECT billing_platform())) OR (mall_id=scope_id('mall') AND ((SELECT billing_platform()) OR (SELECT agent_admin(false)))));
ALTER POLICY usage_read ON agent_attempt USING(mall_id=scope_id('mall') AND ((SELECT billing_platform()) OR (SELECT agent_admin(false))));

-- A changed budget starts its alerts again. The next reservation records those that still apply.
CREATE FUNCTION agent_alerts_reset() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM agent_alert a USING agent_meter m WHERE m.bucket=a.bucket AND m.mall_id=NEW.mall_id;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION agent_alerts_reset() FROM PUBLIC;
CREATE TRIGGER fund_changed AFTER UPDATE OF allocation ON agent_fund FOR EACH ROW
 WHEN (NEW.allocation<>OLD.allocation) EXECUTE FUNCTION agent_alerts_reset();
CREATE TRIGGER policy_changed AFTER UPDATE ON agent_policy FOR EACH ROW
 WHEN ((NEW.monthly,NEW.daily,NEW.per_session)<>(OLD.monthly,OLD.daily,OLD.per_session)) EXECUTE FUNCTION agent_alerts_reset();

CREATE OR REPLACE FUNCTION agent_reserve(turn uuid,seq int,chosen text,ir bigint,orr bigint,imax int,omax int,ceiling bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); s uuid:=scope_id('visit'); t timestamptz:=clock_timestamp();
 cfg agent_policy; allocation_cap bigint; zone text; keys text[]; limits bigint[]; i integer;
 charge bigint:=ir*imax+orr*omax; amount bigint; result uuid;
BEGIN
 SELECT x.timezone INTO zone FROM mall x JOIN guest_session v ON v.mall_id=x.id
 JOIN guest u ON u.mall_id=x.id AND u.id=v.visitor_id
 JOIN agent_turn q ON q.mall_id=x.id AND q.session_id=v.id AND q.id=turn
 WHERE x.id=m AND x.active AND (x.saas_end IS NULL OR x.saas_end>t)
 AND v.id=s AND v.revoked_at IS NULL AND v.expires_at>t AND q.decision IS NULL
 AND u.subject=current_setting('icon.subject',true);
 IF NOT FOUND OR ceiling<=0 THEN RETURN NULL; END IF;
 SELECT * INTO cfg FROM agent_policy WHERE mall_id=m AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT allocation INTO allocation_cap FROM agent_fund WHERE mall_id=m FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 keys:=ARRAY['platform:'||to_char(t AT TIME ZONE 'UTC','YYYY-MM'),
 'month:'||m||':'||to_char(t AT TIME ZONE zone,'YYYY-MM'),
 'day:'||m||':'||to_char(t AT TIME ZONE zone,'YYYY-MM-DD'),'session:'||m||':'||s];
 limits:=ARRAY[ceiling,least(allocation_cap,cfg.monthly),cfg.daily,cfg.per_session];
 FOR i IN 1..4 LOOP
  INSERT INTO agent_meter(bucket,mall_id) VALUES(keys[i],CASE WHEN i=1 THEN NULL ELSE m END) ON CONFLICT DO NOTHING;
  SELECT spent+held INTO amount FROM agent_meter WHERE bucket=keys[i] FOR UPDATE;
  IF amount+charge>limits[i] THEN
   -- No request fits any more. That is the 100% alert, although the total itself stays below the limit.
   IF limits[i]>0 THEN INSERT INTO agent_alert(bucket,threshold) SELECT keys[i],step FROM unnest(ARRAY[50,80,100]) step ON CONFLICT DO NOTHING; END IF;
   RETURN NULL;
  END IF;
 END LOOP;
 INSERT INTO agent_attempt(mall_id,session_id,turn_id,attempt,model,input_rate,output_rate,input_max,output_max,reserved,buckets,caps)
 VALUES(m,s,turn,seq,chosen,ir,orr,imax,omax,charge,keys,limits) RETURNING id INTO result;
 UPDATE agent_meter SET held=held+charge WHERE bucket=ANY(keys);
 PERFORM agent_thresholds(keys,limits);
 RETURN result;
END $$;
