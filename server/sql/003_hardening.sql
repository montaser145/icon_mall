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
