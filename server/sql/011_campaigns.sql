-- Separate platform authorization from the mall's decision to run the slot.
CREATE TABLE campaign_gate (
 mall_id uuid REFERENCES mall, level text CHECK(level IN ('platform','mall')),
 enabled boolean NOT NULL, revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY(mall_id,level)
);
CREATE TABLE campaign_store (
 mall_id uuid, store_id uuid, hidden boolean NOT NULL, reason text NOT NULL,
 revision integer NOT NULL DEFAULT 1, PRIMARY KEY(mall_id,store_id),
 FOREIGN KEY(mall_id,store_id) REFERENCES store, CHECK(NOT hidden OR length(trim(reason))>=3)
);
CREATE TABLE campaign (
 mall_id uuid, id uuid DEFAULT gen_random_uuid(), store_id uuid NOT NULL, offer_id uuid NOT NULL,
 kind text NOT NULL DEFAULT 'offer' CHECK(kind='offer'), starts bigint NOT NULL, ends bigint NOT NULL,
 note text NOT NULL, reason text NOT NULL DEFAULT '', paused boolean NOT NULL DEFAULT false,
 state text NOT NULL CHECK(state IN ('pending','approved','rejected','withdrawn')),
 snapshot jsonb NOT NULL, author uuid NOT NULL REFERENCES principal, created_at timestamptz NOT NULL DEFAULT now(),
 revision integer NOT NULL DEFAULT 1, PRIMARY KEY(mall_id,id),
 FOREIGN KEY(mall_id,store_id,offer_id,kind) REFERENCES catalog_item(mall_id,store_id,id,kind),
 CHECK(ends>starts AND starts>0 AND length(note)<=300),
 CHECK(state<>'rejected' OR length(trim(reason))>=3), CHECK(NOT paused OR state='approved'),
 EXCLUDE USING gist(mall_id WITH =,offer_id WITH =,int8range(starts,ends,'[)') WITH &&)
 WHERE(state IN ('pending','approved'))
);
CREATE INDEX campaign_queue ON campaign(mall_id,store_id,created_at DESC);
CREATE TABLE campaign_hit (
 mall_id uuid, turn_id uuid, campaign_id uuid NOT NULL, local_day date NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(mall_id,turn_id),
 FOREIGN KEY(mall_id,campaign_id) REFERENCES campaign
);
CREATE INDEX campaign_rotation ON campaign_hit(mall_id,campaign_id,local_day);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['campaign_gate','campaign_store','campaign','campaign_hit'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY bootstrap ON %I TO %I USING (true)',t,current_user);
 END LOOP;
END $$;
CREATE FUNCTION campaign_access(writing boolean) RETURNS boolean LANGUAGE sql STABLE
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS (SELECT FROM identity_choices() m JOIN auth_context a ON a.selection=m.id
 WHERE a.session_id=scope_id('sid') AND m.mall_id=scope_id('mall')
 AND m.store_id IS NOT DISTINCT FROM scope_id('store') AND (NOT writing OR m.writable)
 AND ((m.role IN ('admin','moderator') AND (m.role<>'admin' OR a.assured) AND (m.permissions IS NULL OR 'campaigns'=ANY(m.permissions)))
 OR (m.role IN ('owner','employee') AND (m.permissions IS NULL OR 'm.offers'=ANY(m.permissions)))))
$$;
CREATE POLICY gate_view ON campaign_gate FOR SELECT USING
 (mall_id=scope_id('mall') AND (campaign_access(false) OR billing_platform()));
CREATE POLICY gate_change ON campaign_gate USING (mall_id=scope_id('mall') AND
 ((level='platform' AND billing_platform()) OR (level='mall' AND scope_id('store') IS NULL AND campaign_access(true))));
CREATE POLICY store_view ON campaign_store FOR SELECT USING
 (mall_id=scope_id('mall') AND campaign_access(false) AND (scope_id('store') IS NULL OR store_id=scope_id('store')));
CREATE POLICY store_visibility ON campaign_store USING
 (mall_id=scope_id('mall') AND scope_id('store') IS NULL AND campaign_access(true));
CREATE POLICY queue_view ON campaign FOR SELECT USING (mall_id=scope_id('mall') AND campaign_access(false)
 AND (scope_id('store') IS NULL OR store_id=scope_id('store')));
CREATE POLICY campaign_admin ON campaign USING (mall_id=scope_id('mall') AND scope_id('store') IS NULL AND campaign_access(true));
CREATE POLICY request_slot ON campaign FOR INSERT WITH CHECK (mall_id=scope_id('mall') AND store_id=scope_id('store')
 AND campaign_access(true) AND state='pending' AND author=scope_id('actor'));
CREATE POLICY withdraw_slot ON campaign FOR UPDATE USING (mall_id=scope_id('mall') AND store_id=scope_id('store')
 AND campaign_access(true) AND state IN ('pending','rejected'))
 WITH CHECK (mall_id=scope_id('mall') AND store_id=scope_id('store') AND state='withdrawn');

-- Limit the operations projection to this shop (or its mall). Never expose a visitor or their requests.
CREATE FUNCTION campaign_offers() RETURNS TABLE(offer uuid, shop uuid, title jsonb, details jsonb,
 blocker text, hours jsonb, agent boolean, grant_end bigint)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT i.id,s.id,coalesce(l.name,jsonb_build_object('ar',s.name,'en',s.name)),i.approved-'image',
 CASE WHEN NOT s.active OR NOT coalesce(l.listed,false) OR NOT EXISTS(SELECT FROM occupancy o WHERE o.mall_id=s.mall_id AND o.store_id=s.id AND ended_at IS NULL) THEN 'listing'
 WHEN g.id IS NULL OR NOT ('offer'=ANY(g.features) AND 'ai'=ANY(g.features)) THEN 'subscription'
 WHEN i.id IS NULL OR i.held OR i.pub<>'active' OR i.stock<>'in' THEN 'offer'
 WHEN i.product_id IS NOT NULL AND (p.approved IS NULL OR p.held OR p.pub<>'active' OR p.stock<>'in'
  OR p.approved->>'priceMinor' IS DISTINCT FROM i.approved->>'beforeMinor' OR NOT 'product'=ANY(g.features)) THEN 'product'
 WHEN (SELECT count(*) FROM coupon c WHERE c.mall_id=i.mall_id AND c.offer_id=i.id AND c.cancelled_at IS NULL)>=(i.approved->>'qty')::integer
 OR p.units<=(SELECT count(*) FROM coupon c WHERE c.mall_id=i.mall_id AND c.product_id=p.id AND c.cancelled_at IS NULL AND c.redeemed_at IS NULL AND c.expires_at>now()) THEN 'quota'
 END,
 coalesce((SELECT e->'hours' FROM jsonb_array_elements(a.settings->'exceptions') e WHERE e->>'storeId'=s.id::text LIMIT 1),a.settings->'hours'),
 coalesce(a.enabled,false),floor(extract(epoch from g.ends_at)*1000)::bigint
 FROM store s LEFT JOIN listing l ON (l.mall_id,l.store_id)=(s.mall_id,s.id)
 LEFT JOIN catalog_item i ON i.mall_id=s.mall_id AND i.store_id=s.id AND i.kind='offer' AND i.approved IS NOT NULL
 LEFT JOIN catalog_item p ON (p.mall_id,p.id)=(i.mall_id,i.product_id)
 LEFT JOIN catalog_grant g ON g.mall_id=s.mall_id AND g.store_id=s.id AND g.state='active' AND g.starts_at<=now() AND g.ends_at>now()
 LEFT JOIN agent_policy a ON a.mall_id=s.mall_id
 WHERE s.mall_id=scope_id('mall') AND campaign_access(false) AND (scope_id('store') IS NULL OR s.id=scope_id('store'))
$$;
CREATE FUNCTION campaign_counts() RETURNS TABLE(campaign_id uuid,today int,total int)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT c.id,count(*) FILTER(WHERE h.local_day=(now() AT TIME ZONE m.timezone)::date)::int,count(*)::int
 FROM campaign c JOIN mall m ON m.id=c.mall_id JOIN campaign_hit h ON h.mall_id=m.id AND h.campaign_id=c.id
 WHERE m.id=scope_id('mall') AND campaign_access(false) AND (scope_id('store') IS NULL OR c.store_id=scope_id('store'))
 GROUP BY c.id
$$;

-- Exclusions affect agent discovery only. Named searches and the neutral directory stay independent.
ALTER FUNCTION agent_inventory() RENAME TO qualified_inventory;
CREATE FUNCTION agent_inventory() RETURNS TABLE(id uuid,store_id uuid,kind text,data jsonb,boundary bigint,units integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT v.* FROM qualified_inventory() v WHERE NOT EXISTS
 (SELECT FROM campaign_store x WHERE x.mall_id=scope_id('mall') AND x.store_id=v.store_id AND x.hidden)
$$;

-- Called after semantic matching, exclusions, opening hours, budget and group-size checks.
-- A refresh can only recover the original placement. It cannot take another turn.
CREATE FUNCTION campaign_pick(turn_key uuid, candidates uuid[], fresh boolean)
 RETURNS TABLE(offer uuid,until_ms bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid:=scope_id('mall'); sid uuid:=scope_id('visit'); winner record; today date; stamp bigint;
BEGIN
 IF coupon_guest() IS NULL OR NOT EXISTS(SELECT FROM agent_turn t WHERE t.mall_id=m AND t.session_id=sid
   AND t.id=turn_key AND (NOT fresh OR t.decision IS NULL)) THEN RETURN; END IF;
 IF (SELECT count(*) FROM campaign_gate WHERE mall_id=m AND enabled)<>2 THEN RETURN; END IF;
 IF NOT EXISTS (SELECT FROM campaign c WHERE c.mall_id=m AND c.state='approved' AND NOT c.paused AND c.offer_id=ANY(candidates)) THEN RETURN; END IF;
 IF fresh THEN PERFORM pg_advisory_xact_lock(hashtextextended('promotion:'||m,0)); END IF;
 SELECT (clock_timestamp() AT TIME ZONE timezone)::date INTO today FROM mall WHERE id=m;
 stamp:=floor(extract(epoch FROM clock_timestamp())*1000);
 SELECT c.id,c.offer_id,c.ends INTO winner FROM campaign c
 JOIN agent_inventory() i ON i.id=c.offer_id AND i.store_id=c.store_id
 JOIN catalog_item x ON x.mall_id=c.mall_id AND x.id=c.offer_id
 LEFT JOIN LATERAL (SELECT count(*) FILTER(WHERE h.local_day=today) daily,count(*) total
    FROM campaign_hit h WHERE h.mall_id=m AND h.campaign_id=c.id) hits ON true
 WHERE c.mall_id=m AND c.offer_id=ANY(candidates) AND c.state='approved' AND NOT c.paused
 AND c.starts<=stamp AND stamp<c.ends AND stamp<i.boundary AND c.snapshot=x.approved-'image'
 AND (SELECT count(*) FROM campaign_gate WHERE mall_id=m AND enabled)=2
 AND (fresh OR EXISTS (SELECT FROM campaign_hit h WHERE h.mall_id=m AND h.turn_id=turn_key AND h.campaign_id=c.id))
 ORDER BY hits.daily,hits.total,c.id LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 IF fresh THEN
  INSERT INTO campaign_hit(mall_id,turn_id,campaign_id,local_day) VALUES(m,turn_key,winner.id,today);
 END IF;
 RETURN QUERY SELECT winner.offer_id,winner.ends;
END $$;
REVOKE ALL ON FUNCTION campaign_access(boolean),campaign_offers(),campaign_counts(),agent_inventory(),campaign_pick(uuid,uuid[],boolean) FROM PUBLIC;

-- Return a bounded feed of campaign actions only. Runtime has no direct SELECT on the audit log.
CREATE INDEX campaign_activity ON access_log(mall_id,at DESC)
 WHERE action IN ('placement.platform','placement.mall','admin/visibility','admin/campaign','shop/campaign',
  'shop/dropCampaign','admin/campaignReview','admin/campaignPause');
CREATE POLICY read_operations ON access_log FOR SELECT TO CURRENT_USER USING (
 mall_id=scope_id('mall') AND action IN ('placement.platform','placement.mall','admin/visibility','admin/campaign','shop/campaign',
  'shop/dropCampaign','admin/campaignReview','admin/campaignPause'));
CREATE FUNCTION campaign_history() RETURNS TABLE(id uuid,ms bigint,target uuid,event text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.id,floor(extract(epoch FROM a.at)*1000)::bigint,a.target,
 CASE a.action
 WHEN 'placement.platform' THEN CASE WHEN a.details->>'enabled'='true' THEN 'allow' ELSE 'disable' END
 WHEN 'placement.mall' THEN CASE WHEN a.details->>'enabled'='true' THEN 'on' ELSE 'off' END
 WHEN 'admin/visibility' THEN CASE WHEN a.details->>'hidden'='true' THEN 'hide' ELSE 'restore' END
 WHEN 'shop/campaign' THEN 'request'
 WHEN 'shop/dropCampaign' THEN 'withdraw'
 WHEN 'admin/campaign' THEN CASE WHEN a.details->>'revision'='1' THEN 'create' ELSE 'edit' END
 WHEN 'admin/campaignReview' THEN CASE WHEN a.details->>'state'='approved' THEN 'approve' ELSE 'reject' END
 WHEN 'admin/campaignPause' THEN CASE WHEN a.details->>'paused'='true' THEN 'pause' ELSE 'resume' END END
 FROM access_log a WHERE a.mall_id=scope_id('mall') AND scope_id('store') IS NULL AND campaign_access(false)
 AND a.action IN ('placement.platform','placement.mall','admin/visibility','admin/campaign','shop/campaign',
  'shop/dropCampaign','admin/campaignReview','admin/campaignPause') ORDER BY a.at DESC,a.id LIMIT 20
$$;
REVOKE ALL ON FUNCTION campaign_history() FROM PUBLIC;
