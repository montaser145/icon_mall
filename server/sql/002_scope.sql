-- These settings are transaction-local and set only by trusted server code.
CREATE FUNCTION scope_id(key text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('icon.' || key, true), '')::uuid $$;

ALTER TABLE membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership FORCE ROW LEVEL SECURITY;
CREATE POLICY own_memberships ON membership FOR SELECT USING (user_id=scope_id('actor'));
CREATE POLICY staff_directory ON membership FOR SELECT USING (
  mall_id=scope_id('mall') AND current_setting('icon.staff',true)='on'
  AND store_id IS NOT DISTINCT FROM scope_id('store')
);
CREATE POLICY delegate ON membership FOR UPDATE USING (
  mall_id=scope_id('mall') AND current_setting('icon.staff',true)='on'
  AND store_id IS NOT DISTINCT FROM scope_id('store') AND user_id<>scope_id('actor')
  AND role IN ('finance','moderator','employee','cashier')
);
ALTER TABLE store ENABLE ROW LEVEL SECURITY;
ALTER TABLE store FORCE ROW LEVEL SECURITY;
CREATE POLICY bound_store ON store FOR SELECT USING (
  mall_id=scope_id('mall') AND (scope_id('store') IS NULL OR id=scope_id('store'))
);
ALTER TABLE access_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_log FORCE ROW LEVEL SECURITY;
CREATE POLICY append_audit ON access_log FOR INSERT WITH CHECK (
  actor=scope_id('actor') AND mall_id IS NOT DISTINCT FROM scope_id('mall')
);
ALTER TABLE command_result ENABLE ROW LEVEL SECURITY;
ALTER TABLE command_result FORCE ROW LEVEL SECURITY;
CREATE POLICY own_commands ON command_result USING (actor=scope_id('actor') AND scope=scope_id('scope'));
ALTER TABLE guest ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest FORCE ROW LEVEL SECURITY;
CREATE POLICY own_visitor ON guest USING (
  mall_id=scope_id('mall') AND subject=current_setting('icon.subject',true)
);
ALTER TABLE guest_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_session FORCE ROW LEVEL SECURITY;
CREATE POLICY own_visits ON guest_session USING (
  mall_id=scope_id('mall') AND EXISTS (SELECT FROM guest g WHERE g.mall_id=guest_session.mall_id AND g.id=visitor_id)
);

-- Only the trusted bootstrap operator can create stores and assign roles.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY bootstrap_member ON membership TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY bootstrap_store ON store TO %I USING (true)', current_user);
END $$;
