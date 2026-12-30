-- A category that was asked for in vain is a row of its own, so every figure is a plain count.
ALTER TABLE report_event DROP CONSTRAINT report_event_kind_check;
ALTER TABLE report_event ADD CONSTRAINT report_event_kind_check
 CHECK(kind IN ('search','miss','category','unmet','eligible','shown','planned','done','view'));
INSERT INTO report_event(mall_id,kind,event_id,ref,store_id,at)
 SELECT c.mall_id,'unmet',c.event_id,c.ref,NULL,c.at FROM report_event c
 JOIN report_event x ON x.mall_id=c.mall_id AND x.kind='miss' AND x.event_id=c.event_id AND x.ref=c.event_id WHERE c.kind='category';
DROP INDEX report_range;
CREATE INDEX report_range ON report_event(mall_id,at) INCLUDE(kind,store_id,ref);
-- What visitors look for and the mall does not sell. Words of our product list only, never what a visitor typed.
CREATE TABLE report_word (
 mall_id uuid NOT NULL REFERENCES mall, at timestamptz NOT NULL DEFAULT now(), event_id uuid NOT NULL,
 word text NOT NULL CHECK(length(word) BETWEEN 2 AND 40), PRIMARY KEY(mall_id,event_id,word)
);
CREATE INDEX word_range ON report_word(mall_id,at) INCLUDE(word);
ALTER TABLE report_word ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_word FORCE ROW LEVEL SECURITY;
DO $$ BEGIN EXECUTE format('CREATE POLICY bootstrap ON report_word TO %I USING (true)',current_user); END $$;

-- `fresh`: a new wish. "Cheaper" and "something else" show more stores, they are not another request.
-- `missed`: nothing suits the wish. A shop that is closed at this hour is not a missing product.
CREATE FUNCTION capture_demand(turn_key uuid,categories uuid[],eligible uuid[],shown uuid[],fresh boolean,missed boolean,missing text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); k uuid:=gen_random_uuid();
BEGIN
 IF coupon_guest() IS NULL OR NOT EXISTS (SELECT FROM agent_turn WHERE mall_id=m AND session_id=scope_id('visit')
  AND id=turn_key AND decision IS NULL) THEN RETURN; END IF;
 INSERT INTO report_event(mall_id,kind,event_id,ref,store_id)
 SELECT m,'search',k,k,null::uuid WHERE fresh
 UNION ALL SELECT m,'miss',k,k,null::uuid WHERE fresh AND missed
 UNION ALL SELECT m,x.kind,k,c.id,null::uuid FROM directory_category c CROSS JOIN (VALUES ('category'),('unmet')) x(kind)
  WHERE c.mall_id=m AND c.id=ANY(categories) AND fresh AND (x.kind='category' OR missed)
 UNION ALL SELECT m,'eligible',k,id,id FROM store WHERE mall_id=m AND id=ANY(eligible)
 UNION ALL SELECT m,'shown',k,id,id FROM store WHERE mall_id=m AND id=ANY(eligible) AND id=ANY(shown);
 INSERT INTO report_word(mall_id,event_id,word) SELECT DISTINCT m,k,w FROM unnest(missing) w WHERE fresh;
END $$;
-- An offer stays a view for the visitor who already used it, and the shelf is read once for everybody.
CREATE OR REPLACE FUNCTION capture_views(items uuid[]) RETURNS void LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO report_event(mall_id,kind,event_id,ref,store_id)
 SELECT g.mall_id,'view',g.metric_key,v.id,v.store_id FROM guest_session g
 JOIN catalog_item v ON v.mall_id=g.mall_id AND v.id=ANY(items) AND v.approved IS NOT NULL AND v.pub='active' AND NOT v.held
 JOIN catalog_grant s ON s.mall_id=v.mall_id AND s.store_id=v.store_id AND s.state='active' AND s.starts_at<=now()
  AND s.ends_at>now() AND v.kind=ANY(s.features)
 WHERE g.id=scope_id('visit') AND g.mall_id=scope_id('mall') AND g.visitor_id=coupon_guest()
 AND cardinality(items)<=30 ON CONFLICT DO NOTHING
$$;

CREATE OR REPLACE FUNCTION demand_summary(m uuid,shop uuid,lo timestamptz,hi timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE own uuid; result jsonb;
BEGIN
 IF shop IS NOT NULL THEN SELECT category_id INTO own FROM listing WHERE mall_id=m AND store_id=shop; END IF;
 WITH events AS MATERIALIZED (
  SELECT kind,store_id,CASE WHEN kind IN ('category','unmet') OR (shop IS NOT NULL AND kind='view') THEN ref END AS ref,count(*) AS n
   FROM report_event WHERE mall_id=m AND at>=lo AND at<hi
   AND (shop IS NULL OR store_id=shop OR (kind='category' AND ref=own)) GROUP BY 1,2,3
  UNION ALL SELECT 'sponsored',c.store_id,c.offer_id,count(*) FROM campaign_hit h
   JOIN campaign c ON (c.mall_id,c.id)=(h.mall_id,h.campaign_id)
   WHERE h.mall_id=m AND h.at>=lo AND h.at<hi AND (shop IS NULL OR c.store_id=shop) GROUP BY 2,3
  UNION ALL SELECT 'issued',store_id,offer_id,count(*) FROM coupon WHERE mall_id=m AND issued_at>=lo AND issued_at<hi
   AND (shop IS NULL OR store_id=shop) GROUP BY 2,3
  UNION ALL SELECT 'redeemed',store_id,offer_id,count(*) FROM coupon WHERE mall_id=m AND redeemed_at>=lo AND redeemed_at<hi
   AND (shop IS NULL OR store_id=shop) GROUP BY 2,3
 ), by_shop AS (
  SELECT store_id,grouping(store_id) total,coalesce(sum(n) FILTER(WHERE kind='eligible'),0) eligible,
   coalesce(sum(n) FILTER(WHERE kind='shown'),0) shown,coalesce(sum(n) FILTER(WHERE kind='view'),0) views,
   coalesce(sum(n) FILTER(WHERE kind='sponsored'),0) sponsored,coalesce(sum(n) FILTER(WHERE kind='planned'),0) planned,
   coalesce(sum(n) FILTER(WHERE kind='done'),0) done,coalesce(sum(n) FILTER(WHERE kind='issued'),0) issued,
   coalesce(sum(n) FILTER(WHERE kind='redeemed'),0) redeemed
  FROM events GROUP BY GROUPING SETS ((store_id),())
 ), asked AS (
  SELECT ref,sum(n) FILTER(WHERE kind='category') demand,coalesce(sum(n) FILTER(WHERE kind='unmet'),0) misses
  FROM events WHERE kind IN ('category','unmet') GROUP BY ref
 ), cats AS (
  SELECT c.name,coalesce(a.demand,0) demand,CASE WHEN shop IS NULL THEN a.misses END misses
  FROM directory_category c LEFT JOIN asked a ON a.ref=c.id
  WHERE c.mall_id=m AND CASE WHEN shop IS NULL THEN a.demand>0 ELSE c.id=own END
 ), shops AS (
  SELECT l.name,to_jsonb(b)-'store_id'-'total' stats,b.shown FROM by_shop b
   JOIN listing l ON l.mall_id=m AND l.store_id=b.store_id WHERE b.total=0 AND shop IS NULL
 ), offers AS (
  SELECT i.approved->'name' AS name,coalesce(sum(n) FILTER(WHERE e.kind='view'),0) views,
    coalesce(sum(n) FILTER(WHERE e.kind='issued'),0) issued,coalesce(sum(n) FILTER(WHERE e.kind='redeemed'),0) redeemed,
    coalesce(sum(n) FILTER(WHERE e.kind='sponsored'),0) sponsored
   FROM events e JOIN catalog_item i ON i.mall_id=m AND i.store_id=shop AND i.id=e.ref AND i.kind='offer'
   WHERE e.kind IN ('view','issued','redeemed','sponsored') GROUP BY i.id,i.approved->'name'
 ), wanted AS (
  SELECT word,count(*) n FROM report_word WHERE shop IS NULL AND mall_id=m AND at>=lo AND at<hi GROUP BY word
   ORDER BY 2 DESC,1 LIMIT 20
 )
 SELECT jsonb_build_object(
  'totals',(SELECT to_jsonb(b)-'store_id'-'total' FROM by_shop b WHERE total=1),
  'categories',coalesce((SELECT jsonb_agg(cats ORDER BY demand DESC,name) FROM cats),'[]'),
  'offers',coalesce((SELECT jsonb_agg(offers ORDER BY views DESC,name) FROM offers),'[]'),
  'stores',coalesce((SELECT jsonb_agg(to_jsonb(shops)-'shown' ORDER BY shown DESC,name) FROM shops),'[]')
 ) || CASE WHEN shop IS NULL THEN jsonb_build_object(
  'searches',(SELECT coalesce(sum(n),0) FROM events WHERE kind='search'),
  'misses',(SELECT coalesce(sum(n),0) FROM events WHERE kind='miss'),
  'wanted',(SELECT coalesce(jsonb_agg(wanted ORDER BY n DESC,word),'[]') FROM wanted)) ELSE '{}'::jsonb END INTO result;
 RETURN result;
END $$;
-- One question that was cut off must not blank the averages of a whole month. They are shown, and marked as partial.
CREATE OR REPLACE FUNCTION usage_summary(m uuid,lo timestamptz,hi timestamptz,tz text,details boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH turns AS (
  SELECT t.created_at,t.conversation,g.visitor_id,t.decision,t.id,t.session_id FROM agent_turn t
  JOIN guest_session g USING(mall_id) WHERE g.id=t.session_id AND t.mall_id=m AND t.created_at>=lo AND t.created_at<hi
 ), counts AS (
  SELECT count(DISTINCT visitor_id) visitors,count(DISTINCT (visitor_id,conversation)) conversations,
   count(*) questions,count(*) FILTER(WHERE decision IS NULL) unfinished FROM turns
 ), attempts AS (
  SELECT a.*,a.started_at AT TIME ZONE tz AS local_time FROM agent_attempt a
  WHERE a.mall_id=m AND a.started_at>=lo AND a.started_at<hi
 ), costs AS (
  SELECT count(*) attempts,count(*) FILTER(WHERE attempt=2) fallbacks,count(*) FILTER(WHERE cost IS NULL) pending,
   coalesce(sum(reserved) FILTER(WHERE cost IS NULL),0) held, coalesce(sum(cost),0) cost,
   coalesce(sum(input_tokens),0) AS input,coalesce(sum(output_tokens),0) AS output,
   coalesce(sum(input_tokens::numeric*input_rate),0) AS "inputCost",
   coalesce(sum(output_tokens::numeric*output_rate),0) AS "outputCost"
  FROM attempts
 ), models AS (
  SELECT model,input_rate AS "inputRate",output_rate AS "outputRate",count(*) attempts,
   count(*) FILTER(WHERE cost IS NULL) pending,
   count(*) FILTER(WHERE attempt=2) fallbacks,coalesce(sum(cost),0) cost,
   coalesce(sum(input_tokens),0) AS input,coalesce(sum(output_tokens),0) AS output,
   coalesce(sum(input_tokens::numeric*input_rate),0) AS "inputCost",
   coalesce(sum(output_tokens::numeric*output_rate),0) AS "outputCost",
   coalesce(sum(reserved) FILTER(WHERE cost IS NULL),0) held
  FROM attempts GROUP BY model,input_rate,output_rate
 ), valid AS (
  SELECT pending=0 AND unfinished=0 AND NOT EXISTS (
   SELECT FROM attempts a LEFT JOIN turns t ON t.id=a.turn_id AND t.session_id=a.session_id WHERE t.id IS NULL
  ) AND NOT EXISTS (
   SELECT FROM turns t JOIN agent_attempt a ON a.mall_id=m AND a.turn_id=t.id AND a.session_id=t.session_id
   WHERE a.started_at<lo OR a.started_at>=hi
  ) AS ok FROM counts,costs
 ), daily AS (
  SELECT (lo AT TIME ZONE tz)::date + i AS day,coalesce(q.n,0) questions,coalesce(c.n,0) cost
  FROM generate_series(0,(hi AT TIME ZONE tz)::date-(lo AT TIME ZONE tz)::date-1) i
  LEFT JOIN (SELECT (created_at AT TIME ZONE tz)::date d,count(*) n FROM turns GROUP BY 1) q
    ON q.d=(lo AT TIME ZONE tz)::date+i
  LEFT JOIN (SELECT local_time::date d,sum(cost) n FROM attempts GROUP BY 1) c
    ON c.d=(lo AT TIME ZONE tz)::date+i
 ), recent AS (
  SELECT started_at AS at,model,attempt,input_tokens AS input,output_tokens AS output,cost,
    round(extract(epoch FROM (completed_at-started_at))*1000) ms
  FROM attempts WHERE details ORDER BY started_at DESC,id LIMIT 25
 )
 SELECT to_jsonb(counts)||to_jsonb(costs)||jsonb_build_object(
  'perVisitor',cost/nullif(visitors,0),
  'perConversation',cost/nullif(conversations,0),
  'perQuestion',cost/nullif(questions,0),
  'perAttempt',cost/nullif(attempts-pending,0),
  'partial',NOT ok,
  'models',coalesce((SELECT jsonb_agg(models ORDER BY model,"inputRate","outputRate") FROM models),'[]'),
  'daily',(SELECT jsonb_agg(daily ORDER BY day) FROM daily),
  'recent',coalesce((SELECT jsonb_agg(recent ORDER BY at DESC) FROM recent),'[]'))
 FROM counts,costs,valid
$$;

REVOKE ALL ON FUNCTION capture_demand(uuid,uuid[],uuid[],uuid[],boolean,boolean,text[]) FROM PUBLIC;

-- Each answer reads the settings of the assistant four times. For a visitor there is no staff session to look up, and
-- plpgsql keeps the plan of these checks between requests.
CREATE FUNCTION agent_may(writing boolean) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF scope_id('sid') IS NULL THEN RETURN NOT writing AND scope_id('visit') IS NOT NULL AND directory_access(false); END IF;
 IF agent_admin(writing) THEN RETURN true; END IF;
 RETURN NOT writing AND (billing_platform() OR (scope_id('visit') IS NOT NULL AND directory_access(false)));
END $$;
ALTER POLICY settings ON agent_policy USING(mall_id=scope_id('mall') AND (SELECT agent_may(true)));
ALTER POLICY settings_view ON agent_policy USING(mall_id=scope_id('mall') AND (SELECT agent_may(false)));
ALTER POLICY own_turn ON agent_turn USING(mall_id=scope_id('mall') AND session_id=scope_id('visit') AND (SELECT agent_may(false)));
REVOKE ALL ON FUNCTION agent_may(boolean) FROM PUBLIC;
