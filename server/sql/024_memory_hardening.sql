-- The renewal of session-only memory in 019_live_service.sql looks these up on every renewal.
CREATE INDEX ON agent_thread(mall_id,session_id) WHERE transient;
