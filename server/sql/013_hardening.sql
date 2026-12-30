-- One-time use of authenticator codes (RFC 6238 section 5.2).
CREATE TABLE totp_used (
  user_id uuid NOT NULL REFERENCES "user" ON DELETE CASCADE, digest text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, digest)
);
CREATE INDEX access_log_scope ON access_log(mall_id, at);
CREATE INDEX guest_session_expiry ON guest_session(expires_at);

-- FORCE ROW LEVEL SECURITY also binds the owner. Without these policies a normal (non-superuser)
-- operator reads an empty audit log and cannot remove expired rows. The runtime role gains nothing.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY operator_audit ON access_log FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY operator_audit_write ON access_log FOR INSERT TO %I WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY operator_visits ON guest_session TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY operator_commands ON command_result TO %I USING (true)', current_user);
END $$;

-- Every directory table asks this question, up to a dozen times per request. PL/pgSQL keeps its plans, and a
-- visitor never needs the staff lookup. The answer is the same as in 006_billing.sql.
CREATE OR REPLACE FUNCTION directory_access(writing boolean) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF scope_id('visit') IS NOT NULL THEN
    RETURN NOT writing AND EXISTS (SELECT FROM guest_session g JOIN mall x ON x.id=g.mall_id
      WHERE g.mall_id=scope_id('mall') AND g.id=scope_id('visit') AND g.revoked_at IS NULL
        AND g.expires_at>now() AND x.active AND (x.saas_end IS NULL OR x.saas_end>now()));
  END IF;
  RETURN EXISTS (SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
    WHERE c.session_id=scope_id('sid') AND c.assured AND m.mall_id=scope_id('mall')
      AND m.role='admin' AND (m.permissions IS NULL OR 'structure'=ANY(m.permissions))
      AND (NOT writing OR m.writable));
END $$;
-- FOR ALL also applied to reads and evaluated the write check there. Split it by command.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mall_floor','directory_category','map_version','mall_unit','unit_shape','listing','occupancy','map_node','map_edge','mall_qr'] LOOP
   EXECUTE format('DROP POLICY directory_write ON %I',t);
   EXECUTE format('CREATE POLICY directory_insert ON %I FOR INSERT WITH CHECK (mall_id=scope_id(''mall'') AND (SELECT directory_access(true)))',t);
   EXECUTE format('CREATE POLICY directory_update ON %I FOR UPDATE USING (mall_id=scope_id(''mall'') AND (SELECT directory_access(true)))',t);
 END LOOP;
END $$;

-- Visits end after 30 idle minutes, and at most 12 hours after they began.
ALTER TABLE guest_session ADD COLUMN started_at timestamptz NOT NULL DEFAULT now();
