-- Runs every minute on every server, within the eight seconds a request may take. After a pause there can be a very long
-- tail, so take a part of it each time, on one server at a time, and never wait for a row that a visitor is using.
CREATE OR REPLACE FUNCTION purge_expired_access() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtext('icon:expired')) THEN RETURN; END IF;
 DELETE FROM login_challenge WHERE ctid=ANY(ARRAY(SELECT ctid FROM login_challenge WHERE expires_at<=now() LIMIT 5000 FOR UPDATE SKIP LOCKED));
 DELETE FROM login_limit WHERE ctid=ANY(ARRAY(SELECT ctid FROM login_limit WHERE until_at<=now() LIMIT 5000 FOR UPDATE SKIP LOCKED));
 DELETE FROM verification WHERE ctid=ANY(ARRAY(SELECT ctid FROM verification WHERE "expiresAt"<=now() LIMIT 5000 FOR UPDATE SKIP LOCKED));
 DELETE FROM "session" WHERE id=ANY(ARRAY(SELECT id FROM "session" WHERE "expiresAt"<=now() LIMIT 1000 FOR UPDATE SKIP LOCKED));
 UPDATE guest_session SET entry_keys='{}',qr_id=NULL,arrived_node=NULL,arrived_map=NULL,arrived_revision=NULL,active_thread=NULL
 WHERE (mall_id,id) IN (SELECT mall_id,id FROM guest_session WHERE (expires_at<=now() OR revoked_at IS NOT NULL)
  AND (qr_id IS NOT NULL OR arrived_node IS NOT NULL OR active_thread IS NOT NULL OR entry_keys<>'{}') LIMIT 5000 FOR UPDATE SKIP LOCKED);
END $$;
CREATE INDEX guest_revoked ON guest_session(id) WHERE revoked_at IS NOT NULL
 AND (qr_id IS NOT NULL OR arrived_node IS NOT NULL OR active_thread IS NOT NULL OR entry_keys<>'{}');
-- A backup reads as the owner of the tables, without a mall or a person. Every other table already allows that. Without
-- this one, a backup ends without an error and holds no visitors.
DO $$ BEGIN
 EXECUTE format('CREATE POLICY backup_read ON guest FOR SELECT TO %I USING (
   scope_id(''mall'') IS NULL AND scope_id(''sid'') IS NULL AND scope_id(''visit'') IS NULL)',current_user);
END $$;
