-- Anonymous correlation keys stay internal. Never persist questions, locations or coupon codes here.
ALTER TABLE journey ADD COLUMN analytics_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE guest_session ADD COLUMN metric_key uuid NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE report_event (
 mall_id uuid NOT NULL REFERENCES mall, kind text NOT NULL
 CHECK(kind IN ('search','miss','category','eligible','shown','planned','done','view')),
 event_id uuid NOT NULL, ref uuid NOT NULL, store_id uuid, at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(mall_id,kind,event_id,ref)
);
CREATE INDEX report_range ON report_event(mall_id,at);
CREATE INDEX report_shop ON report_event(mall_id,store_id,at);
CREATE INDEX coupon_issued_range ON coupon(mall_id,issued_at);
CREATE INDEX coupon_redeemed_range ON coupon(mall_id,redeemed_at) WHERE redeemed_at IS NOT NULL;
CREATE INDEX sponsored_range ON campaign_hit(mall_id,at);
ALTER TABLE report_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_event FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
 EXECUTE format('CREATE POLICY bootstrap ON report_event TO %I USING (true)',current_user);
 -- FORCE RLS also applies to a non-superuser function owner. Only that owner may
 -- join session IDs to visitors while aggregating a staff request in this mall.
 EXECUTE format('CREATE POLICY report_identity ON guest_session FOR SELECT TO %I USING (
   mall_id=scope_id(''mall'') AND scope_id(''sid'') IS NOT NULL AND scope_id(''visit'') IS NULL
   AND scope_id(''store'') IS NULL)', current_user);
END $$;

CREATE FUNCTION capture_search(turn_key uuid,categories uuid[],eligible uuid[],shown uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); k uuid:=gen_random_uuid();
BEGIN
 IF coupon_guest() IS NULL OR NOT EXISTS (SELECT FROM agent_turn WHERE mall_id=m AND session_id=scope_id('visit')
  AND id=turn_key AND decision IS NULL) THEN RAISE EXCEPTION 'invalid report source'; END IF;
 INSERT INTO report_event(mall_id,kind,event_id,ref,store_id)
 SELECT m,'search',k,k,null::uuid
 UNION ALL SELECT m,'miss',k,k,null::uuid WHERE cardinality(shown)=0
 UNION ALL SELECT m,'category',k,id,null::uuid FROM directory_category WHERE mall_id=m AND id=ANY(categories)
 UNION ALL SELECT m,'eligible',k,id,id FROM store WHERE mall_id=m AND id=ANY(eligible)
 UNION ALL SELECT m,'shown',k,id,id FROM store WHERE mall_id=m AND id=ANY(eligible) AND id=ANY(shown);
END $$;
CREATE FUNCTION capture_views(items uuid[]) RETURNS void LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO report_event(mall_id,kind,event_id,ref,store_id)
 SELECT g.mall_id,'view',g.metric_key,v.id,v.store_id FROM guest_session g CROSS JOIN visitor_catalog() v
 WHERE g.id=scope_id('visit') AND g.mall_id=scope_id('mall') AND g.visitor_id=coupon_guest()
 AND v.id=ANY(items) AND cardinality(items)<=30 ON CONFLICT DO NOTHING
$$;

-- Reorders and revisits to a stop are not new plan confirmations.
CREATE FUNCTION capture_stop() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 INSERT INTO report_event(mall_id,kind,event_id,ref,store_id)
 SELECT j.mall_id,k,j.analytics_id,NEW.store_id,NEW.store_id FROM journey j CROSS JOIN (VALUES ('planned'),('done')) kinds(k)
 WHERE j.mall_id=NEW.mall_id AND j.visitor_id=NEW.visitor_id AND (k='planned' OR NEW.state='done')
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER report_stop AFTER INSERT ON journey_stop FOR EACH ROW EXECUTE FUNCTION capture_stop();
-- Mark pre-upgrade stops as already counted without assigning them an invented activity date.
INSERT INTO report_event(mall_id,kind,event_id,ref,store_id,at)
 SELECT j.mall_id,k,j.analytics_id,s.store_id,s.store_id,'-infinity' FROM journey j JOIN journey_stop s USING(mall_id,visitor_id)
 CROSS JOIN (VALUES ('planned'),('done')) kinds(k) WHERE k='planned' OR s.state='done';

-- Each series is aggregated independently. Never multiply turns by retry count.
CREATE FUNCTION usage_summary(m uuid,lo timestamptz,hi timestamptz,tz text,details boolean)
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
  'perVisitor',CASE WHEN ok THEN cost/nullif(visitors,0) END,
  'perConversation',CASE WHEN ok THEN cost/nullif(conversations,0) END,
  'perQuestion',CASE WHEN ok THEN cost/nullif(questions,0) END,
  'perAttempt',CASE WHEN pending=0 THEN cost/nullif(attempts,0) END,
  'models',coalesce((SELECT jsonb_agg(models ORDER BY model,"inputRate","outputRate") FROM models),'[]'),
  'daily',(SELECT jsonb_agg(daily ORDER BY day) FROM daily),
  'recent',coalesce((SELECT jsonb_agg(recent ORDER BY at DESC) FROM recent),'[]'))
 FROM counts,costs,valid
$$;

CREATE FUNCTION demand_summary(m uuid,shop uuid,lo timestamptz,hi timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH events AS (
  SELECT kind,store_id,ref,event_id FROM report_event WHERE mall_id=m AND at>=lo AND at<hi
   AND (shop IS NULL OR store_id=shop OR (kind='category' AND ref=(
    SELECT category_id FROM listing WHERE mall_id=m AND store_id=shop)))
  UNION ALL SELECT 'sponsored',c.store_id,c.offer_id,null::uuid FROM campaign_hit h
   JOIN campaign c ON (c.mall_id,c.id)=(h.mall_id,h.campaign_id)
   WHERE h.mall_id=m AND h.at>=lo AND h.at<hi AND (shop IS NULL OR c.store_id=shop)
  UNION ALL SELECT 'issued',store_id,offer_id,null::uuid FROM coupon WHERE mall_id=m AND issued_at>=lo AND issued_at<hi
   AND (shop IS NULL OR store_id=shop)
  UNION ALL SELECT 'redeemed',store_id,offer_id,null::uuid FROM coupon WHERE mall_id=m AND redeemed_at>=lo AND redeemed_at<hi
   AND (shop IS NULL OR store_id=shop)
 ), by_shop AS (
  SELECT store_id,grouping(store_id) total,count(*) FILTER(WHERE kind='eligible') eligible,
   count(*) FILTER(WHERE kind='shown') shown,count(*) FILTER(WHERE kind='view') views,
   count(*) FILTER(WHERE kind='sponsored') sponsored,count(*) FILTER(WHERE kind='planned') planned,
   count(*) FILTER(WHERE kind='done') done,count(*) FILTER(WHERE kind='issued') issued,
   count(*) FILTER(WHERE kind='redeemed') redeemed
  FROM events GROUP BY GROUPING SETS ((store_id),())
 ), cats AS (
  SELECT c.name,count(e.ref) demand,
   CASE WHEN shop IS NULL THEN count(miss.event_id) END misses
  FROM directory_category c LEFT JOIN events e ON e.kind='category' AND e.ref=c.id
   LEFT JOIN events miss ON miss.kind='miss' AND miss.event_id=e.event_id
  WHERE c.mall_id=m AND (shop IS NULL OR c.id=(SELECT category_id FROM listing WHERE mall_id=m AND store_id=shop))
  GROUP BY c.id,c.name HAVING shop IS NOT NULL OR count(e.ref)>0
 ), shops AS (
  SELECT l.name,to_jsonb(b)-'store_id'-'total' stats,b.shown FROM by_shop b
   JOIN listing l ON l.mall_id=m AND l.store_id=b.store_id WHERE b.total=0 AND shop IS NULL
 ), offers AS (
  SELECT i.approved->'name' AS name,count(*) FILTER(WHERE e.kind='view') views,
    count(*) FILTER(WHERE e.kind='issued') issued,count(*) FILTER(WHERE e.kind='redeemed') redeemed,
    count(*) FILTER(WHERE e.kind='sponsored') sponsored
   FROM events e JOIN catalog_item i ON i.mall_id=m AND i.store_id=shop AND i.id=e.ref AND i.kind='offer'
   WHERE e.kind IN ('view','issued','redeemed','sponsored') GROUP BY i.id,i.approved->'name'
 )
 SELECT jsonb_build_object(
  'totals',(SELECT to_jsonb(b)-'store_id'-'total' FROM by_shop b WHERE total=1),
  'categories',coalesce((SELECT jsonb_agg(cats ORDER BY demand DESC,name) FROM cats),'[]'),
  'offers',coalesce((SELECT jsonb_agg(offers ORDER BY views DESC,name) FROM offers),'[]'),
  'stores',coalesce((SELECT jsonb_agg(to_jsonb(shops)-'shown' ORDER BY shown DESC,name) FROM shops),'[]')
 ) || CASE WHEN shop IS NULL THEN jsonb_build_object(
  'searches',(SELECT count(*) FROM events WHERE kind='search'),
  'misses',(SELECT count(*) FROM events WHERE kind='miss')) ELSE '{}'::jsonb END
$$;

CREATE FUNCTION scoped_report(first_day date,last_day date,days int,platform boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); shop uuid:=scope_id('store'); tz text; lo timestamptz; hi timestamptz;
 result jsonb; since_ts timestamptz;
BEGIN
 IF platform THEN
  IF NOT billing_platform() OR shop IS NOT NULL THEN RETURN NULL; END IF;
 ELSIF NOT EXISTS (
  SELECT FROM identity_choices() a JOIN auth_context c ON c.selection=a.id
  WHERE c.session_id=scope_id('sid') AND a.mall_id=m AND a.store_id IS NOT DISTINCT FROM shop
  AND (a.role<>'admin' OR c.assured) AND (c.preview_until IS NULL OR c.preview_until<=now())
  AND ((shop IS NULL AND a.role IN ('admin','finance') AND (a.permissions IS NULL OR 'reports'=ANY(a.permissions)))
  OR (shop IS NOT NULL AND a.role='owner' AND (a.permissions IS NULL OR 'm.analytics'=ANY(a.permissions))))
 ) THEN RETURN NULL;
 END IF;
 SELECT timezone INTO tz FROM mall WHERE id=m;
 IF tz IS NULL THEN RETURN NULL; END IF;
 IF shop IS NOT NULL AND NOT EXISTS(SELECT FROM catalog_grant WHERE mall_id=m AND store_id=shop
   AND state='active' AND starts_at<=now() AND ends_at>now() AND 'analytics'=ANY(features))
 THEN RETURN jsonb_build_object('locked',true); END IF;
 IF days IS NOT NULL THEN
  last_day:=(now() AT TIME ZONE tz)::date;
  first_day:=last_day-(days-1);
 END IF;
 IF first_day IS NULL OR last_day IS NULL OR last_day-first_day NOT BETWEEN 0 AND 365 THEN RETURN NULL; END IF;
 lo:=first_day::timestamp AT TIME ZONE tz;
 hi:=(last_day+1)::timestamp AT TIME ZONE tz;
 SELECT applied_at INTO since_ts FROM icon_migrations WHERE name='013_reports.sql';
 result:=jsonb_build_object('from',first_day,'to',last_day,'timezone',tz,'asOf',now());
 IF NOT platform THEN
  result:=result||jsonb_build_object('since',since_ts,'demand',demand_summary(m,shop,lo,hi));
 END IF;
 IF shop IS NULL THEN
  result:=result||jsonb_build_object('usage',usage_summary(m,lo,hi,tz,platform),
    'limits',(SELECT jsonb_build_object('month',least(coalesce(f.allocation,0),coalesce(p.monthly,0)),
     'day',coalesce(p.daily,0),'session',coalesce(p.per_session,0),'enabled',coalesce(p.enabled,false))
    FROM mall x LEFT JOIN agent_fund f ON f.mall_id=x.id LEFT JOIN agent_policy p ON p.mall_id=x.id WHERE x.id=m));
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION capture_search(uuid,uuid[],uuid[],uuid[]),capture_views(uuid[]),capture_stop(),
 usage_summary(uuid,timestamptz,timestamptz,text,boolean),demand_summary(uuid,uuid,timestamptz,timestamptz),
 scoped_report(date,date,int,boolean) FROM PUBLIC;

-- The live settings panel uses exactly the same attribution rules as reports.
-- Its narrower projection also works for admins granted AI controls alone.
CREATE FUNCTION agent_month_summary() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH monthly AS MATERIALIZED (
  SELECT usage_summary(id,date_trunc('month',now(),timezone),
   (((now() AT TIME ZONE timezone)::date+1)::timestamp AT TIME ZONE timezone),timezone,false) u
  FROM mall WHERE id=scope_id('mall') AND (billing_platform() OR agent_admin(false))
 )
 SELECT jsonb_build_object('counts',jsonb_build_object('visitors',u->'visitors',
  'conversations',u->'conversations','questions',u->'questions'),
  'averages',jsonb_build_object('visitors',u->'perVisitor','conversations',u->'perConversation',
  'questions',u->'perQuestion'),'usage',u->'models') FROM monthly
$$;
REVOKE ALL ON FUNCTION agent_month_summary() FROM PUBLIC;
