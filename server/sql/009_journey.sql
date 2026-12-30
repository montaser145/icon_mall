-- A journey survives navigation and guest session rotation. A position never does.
ALTER TABLE guest_session ADD COLUMN arrived_map uuid, ADD COLUMN arrived_node uuid,
 ADD COLUMN arrived_revision integer,
 ADD FOREIGN KEY(mall_id,arrived_map,arrived_node) REFERENCES map_node;

CREATE TABLE journey (
 mall_id uuid, visitor_id uuid, revision uuid NOT NULL, expires_at timestamptz NOT NULL,
 budget bigint CHECK(budget BETWEEN 0 AND 999999999),
 PRIMARY KEY(mall_id,visitor_id), FOREIGN KEY(mall_id,visitor_id) REFERENCES guest
);
CREATE TABLE journey_stop (
 mall_id uuid, visitor_id uuid, id uuid, position smallint NOT NULL CHECK(position BETWEEN 1 AND 3),
 store_id uuid NOT NULL, item_id uuid, kind text CHECK(kind IN ('product','offer')),
 source text NOT NULL CHECK(source IN ('directory','catalog','assistant')),
 people integer CHECK(people BETWEEN 1 AND 100), quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100),
 quote jsonb NOT NULL, state text NOT NULL CHECK(state IN ('todo','done','skipped')),
 paid bigint CHECK(paid IS NULL OR (paid BETWEEN 0 AND 999999999 AND state='done')),
 PRIMARY KEY(mall_id,visitor_id,id), UNIQUE(mall_id,visitor_id,position), UNIQUE(mall_id,visitor_id,store_id),
 CHECK((item_id IS NULL)=(kind IS NULL) AND (source='directory')=(item_id IS NULL)),
 FOREIGN KEY(mall_id,visitor_id) REFERENCES journey ON DELETE CASCADE,
 FOREIGN KEY(mall_id,store_id) REFERENCES store,
 FOREIGN KEY(mall_id,store_id,item_id,kind) REFERENCES catalog_item(mall_id,store_id,id,kind)
);
CREATE TABLE journey_proposal (
 mall_id uuid NOT NULL,visitor_id uuid NOT NULL,session_id uuid NOT NULL,
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), payload jsonb NOT NULL,expires_at timestamptz NOT NULL,
 FOREIGN KEY(mall_id,visitor_id,session_id) REFERENCES guest_session(mall_id,visitor_id,id)
);
CREATE TABLE journey_receipt (
 mall_id uuid, visitor_id uuid NOT NULL,session_id uuid, nonce text, digest text NOT NULL,
 expires_at timestamptz NOT NULL, PRIMARY KEY(mall_id,session_id,nonce),
 FOREIGN KEY(mall_id,visitor_id,session_id) REFERENCES guest_session(mall_id,visitor_id,id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['journey','journey_stop','journey_proposal','journey_receipt'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
  IF t<>'journey_stop' THEN EXECUTE format('CREATE INDEX ON %I(expires_at)',t); END IF;
  EXECUTE format('CREATE POLICY own_journey ON %I USING (
   mall_id=scope_id(''mall'') AND directory_access(false) AND visitor_id=(
    SELECT visitor_id FROM guest_session WHERE mall_id=scope_id(''mall'') AND id=scope_id(''visit'')
     AND revoked_at IS NULL AND expires_at>now()) %s)',t,
   CASE WHEN t IN ('journey_proposal','journey_receipt') THEN 'AND session_id=scope_id(''visit'')' ELSE '' END);
 END LOOP;
END $$;
CREATE FUNCTION purge_journeys() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM journey_proposal WHERE expires_at<=now();
 DELETE FROM journey_receipt WHERE expires_at<=now();
 DELETE FROM journey WHERE expires_at<=now();
 UPDATE guest_session SET arrived_node=null, arrived_map=null, arrived_revision=null
  WHERE arrived_node IS NOT NULL AND (expires_at<=now() OR revoked_at IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION purge_journeys() FROM PUBLIC;
