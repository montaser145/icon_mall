-- Bind the transaction-local visitor scope and read the optional map in one round trip.
-- Separate statements are intentional: map RLS must run AFTER the verified session is bound.
CREATE FUNCTION visitor_read(target uuid, device text, bearer text, need_map boolean)
RETURNS TABLE(id uuid, timezone text, ms text, paid text, map_id uuid, revision int, asset text, generation uuid)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM set_config('icon.mall',target::text,true),
          set_config('icon.subject',device,true),
          set_config('icon.visit','',true);
  SELECT g.id,x.timezone,floor(extract(epoch FROM now())*1000)::text,
         floor(extract(epoch FROM x.saas_end)*1000)::text
    INTO id,timezone,ms,paid
    FROM guest_session g JOIN mall x ON x.id=g.mall_id
    WHERE g.mall_id=target AND g.token_digest=bearer AND g.revoked_at IS NULL
      AND g.expires_at>now() AND x.active AND (x.saas_end IS NULL OR x.saas_end>now());
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('icon.visit',id::text,true);
  IF need_map THEN
    SELECT m.id,m.revision,m.asset,m.public_generation INTO map_id,revision,asset,generation
      FROM map_version m WHERE m.mall_id=target AND m.published_at IS NOT NULL;
  END IF;
  RETURN NEXT;
END $$;
REVOKE EXECUTE ON FUNCTION visitor_read(uuid,text,text,boolean) FROM PUBLIC;
