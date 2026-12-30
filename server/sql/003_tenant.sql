-- Rotate when a user switches membership or enters/leaves preview, including A -> B -> A.
ALTER TABLE auth_context ADD COLUMN epoch uuid NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE mall ENABLE ROW LEVEL SECURITY;
ALTER TABLE mall FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  EXECUTE format('CREATE POLICY bootstrap_mall ON mall TO %I USING (true)', current_user);
END $$;

-- The owner reads just the signed-in principal's choices, even before a mall is selected.
-- No arguments for a caller to supply a different account or scope.
CREATE FUNCTION identity_choices()
RETURNS TABLE (id uuid, role text, permissions text[], mall_id uuid, store_id uuid,
  revision integer, mall_name text, store_name text, writable boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT m.id,m.role,m.permissions,m.mall_id,m.store_id,m.revision,x.name,t.name,x.active
  FROM membership m JOIN mall x ON x.id=m.mall_id
  JOIN principal p ON p.id=m.user_id AND p.active AND NOT p.platform_owner
  JOIN "session" s ON s."userId"=p.id AND s.id=scope_id('sid') AND s."expiresAt">now()
  JOIN auth_context c ON c.session_id=s.id
  LEFT JOIN store t ON (t.mall_id,t.id)=(m.mall_id,m.store_id)
  WHERE m.user_id=scope_id('actor') AND m.active AND (m.store_id IS NULL OR t.active)
  ORDER BY x.name,t.name,m.id
$$;
REVOKE ALL ON FUNCTION identity_choices() FROM PUBLIC;

-- A staff flag alone is insufficient. Recheck the live membership, including MFA for admins.
CREATE FUNCTION may_manage_team(writing boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
    WHERE c.session_id=scope_id('sid') AND m.mall_id=scope_id('mall')
      AND m.store_id IS NOT DISTINCT FROM scope_id('store')
      AND current_setting('icon.staff',true)='on'
      AND (m.writable OR NOT writing)
      AND ((m.role='admin' AND c.assured AND (m.permissions IS NULL OR 'staff'=ANY(m.permissions)))
        OR (m.role='owner' AND (m.permissions IS NULL OR 'm.staff'=ANY(m.permissions))))
  )
$$;
REVOKE ALL ON FUNCTION may_manage_team(boolean) FROM PUBLIC;
DROP POLICY own_memberships ON membership;
ALTER POLICY staff_directory ON membership USING (
  mall_id=scope_id('mall') AND store_id IS NOT DISTINCT FROM scope_id('store')
  AND (SELECT may_manage_team(false))
);
ALTER POLICY delegate ON membership USING (
  mall_id=scope_id('mall') AND store_id IS NOT DISTINCT FROM scope_id('store')
  AND user_id<>scope_id('actor') AND role IN ('finance','moderator','employee','cashier')
  AND (SELECT may_manage_team(true))
);
CREATE POLICY scoped_mall ON mall FOR SELECT USING (
  (id=scope_id('mall') AND (
    (active AND nullif(current_setting('icon.subject',true),'') IS NOT NULL)
    OR EXISTS (SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
      WHERE c.session_id=scope_id('sid') AND m.mall_id=mall.id)
  ))
  OR EXISTS (SELECT FROM principal p JOIN "session" s ON s."userId"=p.id
    JOIN auth_context c ON c.session_id=s.id
    WHERE p.platform_owner AND p.active AND p.id=scope_id('actor') AND s.id=scope_id('sid')
      AND s."expiresAt">now() AND c.assured
      AND (c.preview_until IS NULL OR c.preview_until<=now() OR c.preview_mall=mall.id))
);
ALTER POLICY bound_store ON store USING (
  mall_id=scope_id('mall') AND (scope_id('store') IS NULL OR id=scope_id('store'))
  AND EXISTS (SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
    WHERE c.session_id=scope_id('sid') AND m.mall_id=store.mall_id
      AND (m.store_id IS NULL OR m.store_id=store.id))
);

ALTER TABLE principal ENABLE ROW LEVEL SECURITY;
ALTER TABLE principal FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_context ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_context FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  EXECUTE format('CREATE POLICY bootstrap_principal ON principal TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY bootstrap_context ON auth_context TO %I USING (true)', current_user);
END $$;
CREATE POLICY bound_principal ON principal USING (
  id=scope_id('actor') AND EXISTS (
    SELECT FROM "session" s WHERE s.id=scope_id('sid') AND s."userId"=principal.id AND s."expiresAt">now()
  )
);
CREATE POLICY bound_context ON auth_context USING (
  session_id=scope_id('sid') AND EXISTS (
    SELECT FROM "session" s WHERE s.id=auth_context.session_id AND s."userId"=scope_id('actor') AND s."expiresAt">now()
  )
);

-- Pre-login delivery needs a decision, never the recipient's profile or memberships.
CREATE FUNCTION delivery_allowed(uid uuid, resetting boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM principal p JOIN "user" u ON u.id=p.id WHERE p.id=uid AND p.active
      AND (resetting OR (NOT p.platform_owner AND NOT coalesce(u."twoFactorEnabled",false)
        AND NOT EXISTS (SELECT FROM membership m WHERE m.user_id=p.id AND m.active AND m.role='admin')))
  )
$$;
REVOKE ALL ON FUNCTION delivery_allowed(uuid,boolean) FROM PUBLIC;
