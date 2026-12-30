-- An open page extends the visit. Session-only memory must live as long, or the conversation vanishes in the middle.
CREATE FUNCTION extend_agent_memory() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE agent_thread SET expires_at=greatest(expires_at,NEW.expires_at)
  WHERE mall_id=NEW.mall_id AND session_id=NEW.id AND transient;
 UPDATE agent_preference SET expires_at=greatest(expires_at,NEW.expires_at)
  WHERE mall_id=NEW.mall_id AND session_id=NEW.id AND transient;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION extend_agent_memory() FROM PUBLIC;
CREATE TRIGGER memory_extended AFTER UPDATE OF expires_at ON guest_session FOR EACH ROW
 WHEN (NEW.revoked_at IS NULL AND NEW.expires_at>OLD.expires_at) EXECUTE FUNCTION extend_agent_memory();
CREATE INDEX ON agent_thread(mall_id,session_id) WHERE transient;
