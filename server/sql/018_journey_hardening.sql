-- Ask each access question once per statement, not once per row.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['journey','journey_stop','journey_proposal','journey_receipt'] LOOP
  EXECUTE format('ALTER POLICY own_journey ON %I USING (
   mall_id=scope_id(''mall'') AND (SELECT directory_access(false)) AND visitor_id=(
    SELECT visitor_id FROM guest_session WHERE mall_id=scope_id(''mall'') AND id=scope_id(''visit'')
     AND revoked_at IS NULL AND expires_at>now()) %s)',t,
   CASE WHEN t IN ('journey_proposal','journey_receipt') THEN 'AND session_id=scope_id(''visit'')' ELSE '' END);
 END LOOP;
END $$;
