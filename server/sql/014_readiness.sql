-- A second factor applies to the account, including any other selected store role.
-- The API can still return the enrollment step, but no business policy sees a membership yet.
CREATE OR REPLACE FUNCTION identity_choices()
RETURNS TABLE (id uuid, role text, permissions text[], mall_id uuid, store_id uuid,
  revision integer, mall_name text, store_name text, writable boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT m.id,m.role,m.permissions,m.mall_id,m.store_id,m.revision,x.name,t.name,x.active AND (x.saas_end IS NULL OR x.saas_end>now())
  FROM membership m JOIN mall x ON x.id=m.mall_id
  JOIN principal p ON p.id=m.user_id AND p.active AND NOT p.platform_owner
  JOIN "session" s ON s."userId"=p.id AND s.id=scope_id('sid') AND s."expiresAt">now()
  JOIN auth_context c ON c.session_id=s.id
  JOIN "user" u ON u.id=p.id
  LEFT JOIN store t ON (t.mall_id,t.id)=(m.mall_id,m.store_id)
  WHERE m.user_id=scope_id('actor') AND m.active AND (m.store_id IS NULL OR t.active)
  AND CASE WHEN coalesce(u."twoFactorEnabled",false) THEN c.assured
           ELSE NOT EXISTS (SELECT FROM membership admin_member WHERE admin_member.user_id=p.id
                            AND admin_member.active AND admin_member.role='admin') END
  ORDER BY x.name,t.name,m.id
$$;

CREATE INDEX IF NOT EXISTS active_admin_members ON membership(user_id) WHERE active AND role='admin';

-- Before selection expose just the need for an additional step, without listing tenants.
CREATE FUNCTION admin_step_required() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS (SELECT FROM membership m JOIN "session" s ON s."userId"=m.user_id
   WHERE m.user_id=scope_id('actor') AND s.id=scope_id('sid') AND s."expiresAt">now()
   AND m.active AND m.role='admin')
$$;
REVOKE ALL ON FUNCTION admin_step_required() FROM PUBLIC;

-- A database that is older or newer than the running service must not take traffic.
CREATE FUNCTION migration_matches(expected jsonb) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_object_agg(name,digest)=expected FROM public.icon_migrations
$$;
REVOKE ALL ON FUNCTION migration_matches(jsonb) FROM PUBLIC;

CREATE INDEX expired_login_challenge ON login_challenge(expires_at);
CREATE INDEX expired_login_limits ON login_limit(until_at);

-- Location belongs to a live visit only. Keep the anonymous accounting join intact.
CREATE FUNCTION clear_guest_location() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 NEW.qr_id:=NULL;
 NEW.arrived_node:=NULL;
 NEW.arrived_map:=NULL;
 NEW.arrived_revision:=NULL;
 NEW.active_thread:=NULL;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clear_guest_location() FROM PUBLIC;
CREATE TRIGGER clear_guest_location BEFORE UPDATE OF revoked_at ON guest_session
 FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION clear_guest_location();

-- FORCE RLS applies to the ordinary migration owner too. Permit its housekeeping
-- functions to clear expired rows only when no staff or visitor scope is bound.
DO $$
DECLARE expired text:='scope_id(''mall'') IS NULL AND scope_id(''sid'') IS NULL
 AND scope_id(''visit'') IS NULL AND (expires_at<=now() OR revoked_at IS NOT NULL)';
BEGIN
 EXECUTE format('CREATE POLICY expired_visits_read ON guest_session FOR SELECT TO %I USING (%s)',current_user,expired);
 EXECUTE format('CREATE POLICY expired_visits_clear ON guest_session FOR UPDATE TO %I USING (%s)
  WITH CHECK (%s AND arrived_node IS NULL AND arrived_map IS NULL AND arrived_revision IS NULL)',current_user,expired,expired);
END $$;
CREATE INDEX guest_cleanup ON guest_session(expires_at)
 WHERE qr_id IS NOT NULL OR arrived_node IS NOT NULL OR active_thread IS NOT NULL;
CREATE INDEX expired_verifications ON verification("expiresAt");
CREATE INDEX expired_staff_sessions ON "session"("expiresAt");
CREATE FUNCTION purge_expired_access() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM login_challenge WHERE expires_at<=now();
 DELETE FROM login_limit WHERE until_at<=now();
 DELETE FROM verification WHERE "expiresAt"<=now();
 DELETE FROM "session" WHERE "expiresAt"<=now();
 UPDATE guest_session SET qr_id=NULL,arrived_node=NULL,arrived_map=NULL,arrived_revision=NULL,active_thread=NULL
 WHERE (expires_at<=now() OR revoked_at IS NOT NULL)
  AND (qr_id IS NOT NULL OR arrived_node IS NOT NULL OR active_thread IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION purge_expired_access() FROM PUBLIC;
