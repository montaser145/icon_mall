-- A store that never had a unit cannot move. The owner may know that about the own store, and nothing about others.
CREATE FUNCTION store_placed() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT ops_member('m.store',false) IS NOT NULL AND EXISTS(SELECT FROM occupancy o
  WHERE o.mall_id=scope_id('mall') AND o.store_id=scope_id('store') AND o.ended_at IS NULL)
$$;
REVOKE ALL ON FUNCTION store_placed() FROM PUBLIC;
