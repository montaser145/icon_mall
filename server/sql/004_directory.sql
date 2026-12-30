-- Physical units survive changes of tenant. Shapes and routes belong to one map edition.
CREATE TABLE mall_floor (
 mall_id uuid REFERENCES mall, id uuid DEFAULT gen_random_uuid(), level smallint NOT NULL,
 name jsonb NOT NULL, PRIMARY KEY(mall_id,id), UNIQUE(mall_id,level)
);
CREATE TABLE directory_category (
 mall_id uuid REFERENCES mall, id uuid DEFAULT gen_random_uuid(), name jsonb NOT NULL,
 PRIMARY KEY(mall_id,id)
);
CREATE TABLE map_version (
 mall_id uuid REFERENCES mall, id uuid DEFAULT gen_random_uuid(), revision integer NOT NULL DEFAULT 1,
 asset text NOT NULL, published_at timestamptz, PRIMARY KEY(mall_id,id)
);
CREATE UNIQUE INDEX published_map ON map_version(mall_id) WHERE published_at IS NOT NULL;
CREATE TABLE mall_unit (
 mall_id uuid, id uuid DEFAULT gen_random_uuid(), floor_id uuid NOT NULL, number integer NOT NULL CHECK(number>0),
 PRIMARY KEY(mall_id,id), UNIQUE(mall_id,floor_id,id), UNIQUE(mall_id,floor_id,number),
 FOREIGN KEY(mall_id,floor_id) REFERENCES mall_floor
);
CREATE TABLE unit_shape (
 mall_id uuid, map_id uuid, unit_id uuid, shape_id text NOT NULL, accuracy text NOT NULL CHECK(accuracy IN ('approximate','verified')),
 PRIMARY KEY(mall_id,map_id,unit_id), UNIQUE(mall_id,map_id,shape_id),
 FOREIGN KEY(mall_id,map_id) REFERENCES map_version, FOREIGN KEY(mall_id,unit_id) REFERENCES mall_unit
);
CREATE TABLE listing (
 mall_id uuid, store_id uuid, category_id uuid, name jsonb NOT NULL, way jsonb NOT NULL,
 listed boolean NOT NULL DEFAULT true, PRIMARY KEY(mall_id,store_id),
 FOREIGN KEY(mall_id,store_id) REFERENCES store, FOREIGN KEY(mall_id,category_id) REFERENCES directory_category
);
CREATE TABLE occupancy (
 mall_id uuid, store_id uuid, unit_id uuid NOT NULL, started_at timestamptz NOT NULL DEFAULT clock_timestamp(), ended_at timestamptz,
 PRIMARY KEY(mall_id,store_id,started_at), CHECK(ended_at IS NULL OR ended_at>started_at),
 FOREIGN KEY(mall_id,store_id) REFERENCES listing, FOREIGN KEY(mall_id,unit_id) REFERENCES mall_unit
);
-- Only current placements are inserted by the application. Moves close an existing placement first.
CREATE UNIQUE INDEX one_occupant ON occupancy(mall_id,unit_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX one_location ON occupancy(mall_id,store_id) WHERE ended_at IS NULL;

CREATE TABLE map_node (
 mall_id uuid, map_id uuid, id uuid DEFAULT gen_random_uuid(), floor_id uuid NOT NULL, unit_id uuid,
 kind text NOT NULL CHECK(kind IN ('unit','zone','entrance','lift','stairs','facility')),
 name jsonb NOT NULL, x float8 NOT NULL, y float8 NOT NULL, active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(mall_id,map_id,id), UNIQUE(mall_id,map_id,unit_id), CHECK ((kind='unit')=(unit_id IS NOT NULL)),
 FOREIGN KEY(mall_id,map_id) REFERENCES map_version, FOREIGN KEY(mall_id,floor_id) REFERENCES mall_floor,
 FOREIGN KEY(mall_id,floor_id,unit_id) REFERENCES mall_unit(mall_id,floor_id,id)
);
CREATE TABLE map_edge (
 mall_id uuid, map_id uuid, a uuid, b uuid, length float8 NOT NULL CHECK(length>0), accessible boolean NOT NULL,
 points jsonb NOT NULL, PRIMARY KEY(mall_id,map_id,a,b), CHECK(a<>b),
 FOREIGN KEY(mall_id,map_id,a) REFERENCES map_node, FOREIGN KEY(mall_id,map_id,b) REFERENCES map_node
);
CREATE TABLE mall_qr (
 mall_id uuid, id uuid DEFAULT gen_random_uuid(), slug text NOT NULL CHECK(slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
 map_id uuid NOT NULL, node_id uuid NOT NULL, enabled boolean NOT NULL DEFAULT true,
 PRIMARY KEY(mall_id,id), UNIQUE(mall_id,slug), FOREIGN KEY(mall_id,map_id,node_id) REFERENCES map_node
);
ALTER TABLE guest_session ADD COLUMN qr_id uuid, ADD FOREIGN KEY(mall_id,qr_id) REFERENCES mall_qr;

CREATE FUNCTION directory_access(writing boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT FROM identity_choices() m JOIN auth_context c ON c.selection=m.id
    WHERE c.session_id=scope_id('sid') AND c.assured AND m.mall_id=scope_id('mall')
    AND m.role='admin' AND (m.permissions IS NULL OR 'structure'=ANY(m.permissions))
    AND (NOT writing OR m.writable))
 OR (NOT writing AND EXISTS (SELECT FROM guest_session g JOIN mall x ON x.id=g.mall_id
    WHERE g.mall_id=scope_id('mall') AND g.id=scope_id('visit') AND g.revoked_at IS NULL
      AND g.expires_at>now() AND x.active))
$$;
REVOKE ALL ON FUNCTION directory_access(boolean) FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mall_floor','directory_category','map_version','mall_unit','unit_shape','listing','occupancy','map_node','map_edge','mall_qr'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
   EXECUTE format('CREATE POLICY directory_read ON %I FOR SELECT USING (mall_id=scope_id(''mall'') AND (SELECT directory_access(false)))',t);
   EXECUTE format('CREATE POLICY directory_write ON %I FOR ALL USING (mall_id=scope_id(''mall'') AND (SELECT directory_access(true)))',t);
 END LOOP;
END $$;
CREATE POLICY directory_stores ON store FOR SELECT USING (
 mall_id=scope_id('mall') AND active AND (SELECT directory_access(false))
);
