-- Keep the per-request settings local to the transaction. These functions have
-- the caller's grants and row policies, including the guest's device scope.
CREATE FUNCTION start_visit(target uuid, device text, bearer text, issued uuid,
                            zone_slug text, replay_key text, replay_value text)
RETURNS TABLE(id uuid,"visitorId" uuid,"expiresAt" bigint,"asOf" bigint,"mallName" text,location jsonb)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM set_config('icon.mall',target::text,true),set_config('icon.subject',device,true);
  SELECT m.name INTO "mallName" FROM mall m
    WHERE m.id=target AND m.active AND (m.saas_end IS NULL OR m.saas_end>now());
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO guest(mall_id,subject) VALUES(target,device) ON CONFLICT DO NOTHING;
  INSERT INTO guest_session AS s(mall_id,visitor_id,id,token_digest,expires_at)
    SELECT target,g.id,issued,bearer,now()+interval '30 minutes' FROM guest g
    WHERE g.mall_id=target AND g.subject=device
    RETURNING s.id,s.visitor_id,floor(extract(epoch FROM s.expires_at)*1000)::bigint,
      floor(extract(epoch FROM clock_timestamp())*1000)::bigint
    INTO id,"visitorId","expiresAt","asOf";
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('icon.visit',id::text,true);
  IF zone_slug IS NOT NULL THEN
    UPDATE guest_session g SET qr_id=q.id,entry_keys=jsonb_build_object(replay_key,replay_value)
      FROM mall_qr q
      JOIN map_version v ON (v.mall_id,v.id)=(q.mall_id,q.map_id) AND v.published_at IS NOT NULL
      JOIN map_node n ON (n.mall_id,n.map_id,n.id)=(q.mall_id,q.map_id,q.node_id)
      WHERE g.mall_id=target AND g.id=issued AND q.mall_id=target AND q.slug=zone_slug
        AND q.enabled AND n.active AND n.kind<>'unit'
      RETURNING jsonb_build_object('id',q.id,'nodeId',n.id,'floorId',n.floor_id,'name',n.name,'slug',q.slug)
      INTO location;
    IF NOT FOUND THEN RAISE SQLSTATE 'P3404'; END IF;
  END IF;
  RETURN NEXT;
EXCEPTION WHEN SQLSTATE 'P3404' THEN
  -- A bad QR must roll back both inserts, even on the single-statement path.
  RETURN;
END $$;

CREATE FUNCTION lock_visit(target uuid, device text, bearer text)
RETURNS TABLE(id uuid,visitor uuid,active uuid,currency text,days int)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM set_config('icon.mall',target::text,true),set_config('icon.subject',device,true);
  SELECT v.id,v.visitor_id,v.active_thread,m.currency INTO id,visitor,active,currency
    FROM guest_session v JOIN mall m ON m.id=v.mall_id
    WHERE v.mall_id=target AND v.token_digest=bearer AND v.expires_at>now() AND v.revoked_at IS NULL
      AND m.active AND (m.saas_end IS NULL OR m.saas_end>now()) FOR UPDATE OF v;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('icon.visit',id::text,true);
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('ai:'||target,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('memory:'||visitor,0));
  SELECT (p.settings->>'keepDays')::int INTO days FROM agent_policy p WHERE p.mall_id=target;
  days:=coalesce(days,0);
  RETURN NEXT;
END $$;

-- The visit and the visitor's memory are locked by lock_visit. A replay reads
-- its original turn and never increments the per-minute count.
CREATE FUNCTION open_question(request_key text, signature text, topic uuid, max_rate int, retention int)
RETURNS TABLE(status int, turn_id uuid, prior jsonb, fresh boolean, memory jsonb)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); s uuid:=scope_id('visit'); v record; original text;
BEGIN
  SELECT active_thread,visitor_id,expires_at INTO STRICT v FROM guest_session WHERE mall_id=m AND id=s;
  INSERT INTO agent_turn(mall_id,session_id,nonce,digest,conversation)
    VALUES(m,s,request_key,signature,topic) ON CONFLICT DO NOTHING RETURNING id INTO turn_id;
  fresh:=FOUND;
  IF fresh THEN
    IF (SELECT count(*) FROM agent_turn WHERE mall_id=m AND session_id=s
        AND created_at>now()-interval '1 minute')>max_rate THEN
      status:=429; RETURN NEXT; RETURN;
    END IF;
  ELSE
    SELECT t.id,t.digest,t.decision INTO turn_id,original,prior FROM agent_turn t
      WHERE t.mall_id=m AND t.session_id=s AND t.nonce=request_key;
    IF original IS DISTINCT FROM signature THEN status:=409; RETURN NEXT; RETURN; END IF;
  END IF;
  IF prior IS NULL AND v.active_thread IS DISTINCT FROM topic THEN
    INSERT INTO agent_thread(mall_id,visitor_id,session_id,id,expires_at,transient)
      VALUES(m,v.visitor_id,s,topic,CASE WHEN retention>0 THEN now()+make_interval(days=>retention)
        ELSE v.expires_at END,retention=0) ON CONFLICT DO NOTHING;
  END IF;
  SELECT jsonb_build_object('id',a.id,'revision',a.revision,'generation',a.generation,
           'state',a.state,'pinned',a.pinned,'transient',a.transient)
    INTO memory FROM agent_thread a WHERE a.mall_id=m AND a.id=topic
      AND NOT a.deleted AND a.expires_at>now() FOR UPDATE;
  IF NOT FOUND THEN status:=404; RETURN NEXT; RETURN; END IF;
  IF prior IS NULL AND v.active_thread IS DISTINCT FROM topic THEN
    UPDATE guest_session SET active_thread=topic WHERE mall_id=m AND id=s;
  END IF;
  status:=200;
  RETURN NEXT;
END $$;

-- Demand must be captured before setting decision. Returning false aborts
-- the caller's transaction, including any metrics recorded in this call.
CREATE FUNCTION save_question(k uuid, topic uuid, expected int, keep_days int, working jsonb,
                               outcome jsonb, demand jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); s uuid:=scope_id('visit');
BEGIN
  IF demand IS NOT NULL THEN
    PERFORM capture_demand(k,ARRAY(SELECT jsonb_array_elements_text(demand->'categories'))::uuid[],
      ARRAY(SELECT jsonb_array_elements_text(demand->'eligible'))::uuid[],
      ARRAY(SELECT jsonb_array_elements_text(demand->'shown'))::uuid[],
      (demand->>'fresh')::boolean,(demand->>'missed')::boolean,
      ARRAY(SELECT jsonb_array_elements_text(demand->'missing')));
  END IF;
  UPDATE agent_thread SET revision=revision+1,state=working,updated_at=now(),session_id=s,
    expires_at=CASE WHEN transient OR keep_days=0 THEN
      (SELECT expires_at FROM guest_session WHERE mall_id=m AND id=s)
      ELSE now()+make_interval(days=>keep_days) END, transient=transient OR keep_days=0
    WHERE mall_id=m AND id=topic AND revision=expected AND NOT deleted;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE agent_turn SET decision=outcome WHERE mall_id=m AND session_id=s AND id=k
    AND conversation=topic AND decision IS NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION start_visit(uuid,text,text,uuid,text,text,text),lock_visit(uuid,text,text),
  open_question(text,text,uuid,int,int),save_question(uuid,uuid,int,int,jsonb,jsonb,jsonb) FROM PUBLIC;
