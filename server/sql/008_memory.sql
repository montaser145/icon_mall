ALTER TABLE guest_session ADD COLUMN active_thread uuid, ADD UNIQUE(mall_id,visitor_id,id);
CREATE TABLE agent_thread (
 mall_id uuid NOT NULL, visitor_id uuid NOT NULL, session_id uuid NOT NULL, id uuid NOT NULL,
 revision integer NOT NULL DEFAULT 0, generation integer NOT NULL DEFAULT 1,
 state jsonb, pinned boolean NOT NULL DEFAULT false, deleted boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, transient boolean NOT NULL,
 PRIMARY KEY(mall_id,id), FOREIGN KEY(mall_id,visitor_id,session_id) REFERENCES guest_session(mall_id,visitor_id,id)
);
CREATE INDEX thread_list ON agent_thread(mall_id,visitor_id,pinned DESC,updated_at DESC) WHERE NOT deleted;
CREATE TABLE agent_preference (
 mall_id uuid NOT NULL, visitor_id uuid NOT NULL, session_id uuid NOT NULL,
 revision uuid NOT NULL DEFAULT gen_random_uuid(), filters jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, transient boolean NOT NULL,
 scope uuid GENERATED ALWAYS AS (CASE WHEN transient THEN session_id ELSE visitor_id END) STORED,
 PRIMARY KEY(mall_id,visitor_id,scope), FOREIGN KEY(mall_id,visitor_id,session_id) REFERENCES guest_session(mall_id,visitor_id,id)
);
-- Proofs reference immutable revisions. No copy of the search or preference survives erasure.
CREATE TABLE agent_proof (
 mall_id uuid NOT NULL, visitor_id uuid NOT NULL, session_id uuid NOT NULL,
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text NOT NULL CHECK(action IN ('save','remove','forget','delete')),
 thread_id uuid, revision integer, preference uuid, consumed text,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
 FOREIGN KEY(mall_id,visitor_id,session_id) REFERENCES guest_session(mall_id,visitor_id,id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['agent_thread','agent_preference','agent_proof'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
  EXECUTE format('CREATE INDEX ON %I(expires_at)',t);
  EXECUTE format('CREATE POLICY own_memory ON %I USING (
    mall_id=scope_id(''mall'') AND visitor_id=(SELECT g.visitor_id FROM guest_session g
      WHERE g.mall_id=scope_id(''mall'') AND g.id=scope_id(''visit'') AND g.revoked_at IS NULL AND g.expires_at>now())
    AND %s)', t, CASE WHEN t='agent_proof' THEN 'session_id=scope_id(''visit'')'
      ELSE '(NOT transient OR session_id=scope_id(''visit''))' END);
 END LOOP;
END $$;

CREATE FUNCTION purge_agent_memory() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM agent_proof WHERE expires_at<=now();
 DELETE FROM agent_thread WHERE expires_at<=now();
 DELETE FROM agent_preference WHERE expires_at<=now();
END $$;

CREATE FUNCTION shorten_agent_memory() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE days int;
BEGIN
 IF TG_TABLE_NAME='guest_session' THEN
  DELETE FROM agent_proof WHERE mall_id=NEW.mall_id AND session_id=NEW.id;
  DELETE FROM agent_thread WHERE mall_id=NEW.mall_id AND session_id=NEW.id AND transient;
  DELETE FROM agent_preference WHERE mall_id=NEW.mall_id AND session_id=NEW.id AND transient;
 ELSE
  days=coalesce((NEW.settings->>'keepDays')::int,0);
  IF days<>coalesce((OLD.settings->>'keepDays')::int,0) THEN
   DELETE FROM agent_proof WHERE mall_id=NEW.mall_id;
  END IF;
  IF days<coalesce((OLD.settings->>'keepDays')::int,0) THEN
   UPDATE agent_thread SET expires_at=least(expires_at,updated_at+make_interval(days=>days))
    WHERE mall_id=NEW.mall_id AND NOT transient;
   UPDATE agent_preference SET expires_at=least(expires_at,updated_at+make_interval(days=>days))
    WHERE mall_id=NEW.mall_id AND NOT transient;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER memory_logout AFTER UPDATE OF revoked_at ON guest_session
 FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION shorten_agent_memory();
CREATE TRIGGER memory_retention AFTER UPDATE OF settings ON agent_policy
 FOR EACH ROW EXECUTE FUNCTION shorten_agent_memory();
REVOKE ALL ON FUNCTION purge_agent_memory(),shorten_agent_memory() FROM PUBLIC;
-- Older decisions could contain model-supplied free text. Keep accounting and request fingerprints.
UPDATE agent_turn SET decision=jsonb_build_object('mode',decision->>'mode') WHERE decision ? 'call';
