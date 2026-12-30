-- One row per campaign and day. Counting every impression again for each answer grows with the campaign.
CREATE TABLE campaign_tally (
 mall_id uuid, campaign_id uuid, local_day date, n integer NOT NULL, last_at timestamptz NOT NULL,
 PRIMARY KEY(mall_id,campaign_id,local_day), FOREIGN KEY(mall_id,campaign_id) REFERENCES campaign
);
ALTER TABLE campaign_tally ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaign_tally FORCE ROW LEVEL SECURITY;
DO $$ BEGIN EXECUTE format('CREATE POLICY bootstrap ON campaign_tally TO %I USING (true)',current_user); END $$;
INSERT INTO campaign_tally SELECT mall_id,campaign_id,local_day,count(*),max(at) FROM campaign_hit GROUP BY 1,2,3;
CREATE FUNCTION campaign_count() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  UPDATE campaign_tally SET n=n-1 WHERE (mall_id,campaign_id,local_day)=(OLD.mall_id,OLD.campaign_id,OLD.local_day);
 END IF;
 INSERT INTO campaign_tally AS c VALUES(NEW.mall_id,NEW.campaign_id,NEW.local_day,1,NEW.at)
  ON CONFLICT(mall_id,campaign_id,local_day) DO UPDATE SET n=c.n+1,last_at=greatest(c.last_at,EXCLUDED.last_at);
 RETURN NULL;
END $$;
CREATE TRIGGER campaign_counted AFTER INSERT OR UPDATE ON campaign_hit FOR EACH ROW EXECUTE FUNCTION campaign_count();
DROP INDEX campaign_rotation;
CREATE INDEX campaign_hit_age ON campaign_hit(at);

CREATE OR REPLACE FUNCTION campaign_counts() RETURNS TABLE(campaign_id uuid,today int,total int)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT c.id,coalesce(sum(h.n) FILTER(WHERE h.local_day=(now() AT TIME ZONE m.timezone)::date),0)::int,sum(h.n)::int
 FROM campaign c JOIN mall m ON m.id=c.mall_id JOIN campaign_tally h ON h.mall_id=m.id AND h.campaign_id=c.id
 WHERE m.id=scope_id('mall') AND campaign_access(false) AND (scope_id('store') IS NULL OR c.store_id=scope_id('store'))
 GROUP BY c.id
$$;

-- The candidates come from the live inventory read a moment ago in this transaction. All visitors of the mall take
-- turns here, so only the campaign itself is checked again.
CREATE OR REPLACE FUNCTION campaign_pick(turn_key uuid, candidates uuid[], fresh boolean)
 RETURNS TABLE(offer uuid,until_ms bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); sid uuid:=scope_id('visit'); winner record; today date; stamp bigint;
BEGIN
 IF coupon_guest() IS NULL OR NOT EXISTS(SELECT FROM agent_turn t WHERE t.mall_id=m AND t.session_id=sid
   AND t.id=turn_key AND (NOT fresh OR t.decision IS NULL)) THEN RETURN; END IF;
 IF NOT EXISTS (SELECT FROM campaign c WHERE c.mall_id=m AND c.state='approved' AND NOT c.paused AND c.offer_id=ANY(candidates)) THEN RETURN; END IF;
 IF fresh THEN PERFORM pg_advisory_xact_lock(hashtextextended('promotion:'||m,0)); END IF;
 IF (SELECT count(*) FROM campaign_gate WHERE mall_id=m AND enabled)<>2 THEN RETURN; END IF;
 SELECT (clock_timestamp() AT TIME ZONE timezone)::date INTO today FROM mall WHERE id=m;
 stamp:=floor(extract(epoch FROM clock_timestamp())*1000);
 WITH ready AS MATERIALIZED (
  SELECT c.id,c.store_id,c.offer_id,c.ends,coalesce(h.daily,0) AS daily,coalesce(h.total,0) AS total,h.last_at
  FROM campaign c JOIN catalog_item x ON x.mall_id=c.mall_id AND x.id=c.offer_id
  LEFT JOIN LATERAL (SELECT sum(t.n) FILTER(WHERE t.local_day=today) AS daily,sum(t.n) AS total,max(t.last_at) AS last_at
    FROM campaign_tally t WHERE t.mall_id=m AND t.campaign_id=c.id) h ON true
  WHERE c.mall_id=m AND c.offer_id=ANY(candidates) AND c.state='approved' AND NOT c.paused
  AND c.starts<=stamp AND stamp<c.ends AND c.snapshot=x.approved-'image' AND x.pub='active' AND NOT x.held AND x.stock='in'
  AND NOT EXISTS (SELECT FROM campaign_store v WHERE v.mall_id=m AND v.store_id=c.store_id AND v.hidden)
  AND (fresh OR EXISTS (SELECT FROM campaign_hit h WHERE h.mall_id=m AND h.turn_id=turn_key AND h.campaign_id=c.id))
 ), previous AS (SELECT r.store_id FROM ready r WHERE r.last_at IS NOT NULL ORDER BY r.last_at DESC LIMIT 1)
 -- Stores take turns, not campaigns: five campaigns of one store are one turn. The store shown last waits while another
 -- one is ready, so a store that joins or opens late catches up without taking every answer in a row.
 SELECT r.* INTO winner FROM ready r
  ORDER BY r.store_id IS NOT DISTINCT FROM (SELECT p.store_id FROM previous p),
   sum(r.daily) OVER (PARTITION BY r.store_id),sum(r.total) OVER (PARTITION BY r.store_id),r.store_id,
   r.daily,r.total,r.id LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 IF fresh THEN
  INSERT INTO campaign_hit(mall_id,turn_id,campaign_id,local_day) VALUES(m,turn_key,winner.id,today);
 END IF;
 RETURN QUERY SELECT winner.offer_id,winner.ends;
END $$;

-- A store may stop its own campaign at any time, also to ask again after it changed the offer.
DROP POLICY withdraw_slot ON campaign;
CREATE POLICY withdraw_slot ON campaign FOR UPDATE USING (mall_id=scope_id('mall') AND store_id=scope_id('store')
 AND campaign_access(true) AND state IN ('pending','rejected','approved'))
 WITH CHECK (mall_id=scope_id('mall') AND store_id=scope_id('store') AND state='withdrawn');

-- Leaving the recommendations does not cancel what a visitor already planned.
CREATE FUNCTION visit_inventory() RETURNS TABLE(id uuid,store_id uuid,kind text,data jsonb,boundary bigint,units integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$ SELECT * FROM qualified_inventory() $$;
REVOKE ALL ON FUNCTION visit_inventory(),campaign_count() FROM PUBLIC;
