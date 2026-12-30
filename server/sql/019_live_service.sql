-- Narrow staff projection. No relocation notes or inventory escape the caller's scope.
CREATE FUNCTION staff_schedule() RETURNS TABLE(shop uuid,hours jsonb,day int,minute int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.id, CASE WHEN ss.closed_until>now() THEN NULL
   ELSE coalesce(ss.hours,(SELECT e->'hours' FROM jsonb_array_elements(p.settings->'exceptions') e
          WHERE e->>'storeId'=s.id::text LIMIT 1),p.settings->'hours') END,
   extract(dow FROM local_at)::int, extract(hour FROM local_at)::int*60+extract(minute FROM local_at)::int
 FROM store s JOIN mall m ON m.id=s.mall_id
 CROSS JOIN LATERAL (SELECT now() AT TIME ZONE m.timezone AS local_at) t
 LEFT JOIN agent_policy p ON p.mall_id=s.mall_id
 LEFT JOIN store_service ss ON ss.mall_id=s.mall_id AND ss.store_id=s.id
 WHERE s.mall_id=scope_id('mall') AND scope_id('sid') IS NOT NULL
 AND (scope_id('store') IS NULL OR s.id=scope_id('store'))
 AND (campaign_access(false) OR directory_access(false))
$$;
REVOKE ALL ON FUNCTION staff_schedule() FROM PUBLIC;

-- Session-only state follows the idle deadline. Never extend review proofs or retained preferences.
CREATE FUNCTION renew_transient_memory() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE agent_thread SET expires_at=NEW.expires_at
 WHERE mall_id=NEW.mall_id AND session_id=NEW.id AND transient AND NOT deleted AND expires_at>now();
 UPDATE agent_preference SET expires_at=NEW.expires_at
 WHERE mall_id=NEW.mall_id AND session_id=NEW.id AND transient AND expires_at>now();
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION renew_transient_memory() FROM PUBLIC;
CREATE TRIGGER renew_transient AFTER UPDATE OF expires_at ON guest_session
 FOR EACH ROW WHEN (NEW.expires_at>OLD.expires_at AND NEW.revoked_at IS NULL)
 EXECUTE FUNCTION renew_transient_memory();
