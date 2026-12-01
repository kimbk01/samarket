-- 20271201180000_ads_v4_atomic_fixes.sql
-- Ads admin design v4, fix worker G3 (independent audit defects, Owner "all parts without defects, decide by the
-- recommended option" 2026-12-01). Written as a file only; production apply needs Owner approval.
--
-- Part 1  admin_ads_placement_reorder(p_table, p_items)
--         Placement order save was one conditional UPDATE per row from TS: a 409 in the middle left a partial
--         order with duplicate order values. Now one call = one transaction: lock all rows, check every expected
--         value first, then write all rows or nothing. Tables: store_banner_ad_campaigns.sort_order,
--         platform_popup_campaigns.priority, my_page_banners.priority (whitelist, no dynamic SQL).
-- Part 2  admin_launch_intro_reorder(p_items)
--         Same defect for intro creatives (reorderLaunchIntroPoolCreatives). Expected value = updated_at, compared
--         at millisecond precision (the web compares revisions in ms, lib/admin/same-revision.ts).
--         Deleted creatives (Part 3) are refused (not_found).
-- Part 3  launch_intro_creatives soft delete: deleted_at column + check (a deleted creative is never 'active', so
--         every reader that serves only status = 'active' skips it even before the web filter) + ledger rows report
--         deleted = true (status tab 'deleted') for deleted creatives. Ledger functions are copied whole from
--         20271201150000_ads_ledger_v4.sql with only the intro edits (is_deleted). Order: apply 20271201150000 first.
-- Part 4  member_feed_ad_renew_v2: renew cap (product extend_max_days) moved inside the payment transaction.
--         Copied whole from 20271127110000_ad_db_b_feed_ad.sql (current definition; 20271127130000 only drops the
--         old 5-arg function), comments made ASCII, the ledger description string written with U&'' escapes
--         (same text). New error code renew_max_exceeded (+ max_days, renewed_days). Needs
--         feed_ad_products.extend_max_days (20271201140000) applied first.
-- Function bodies are ASCII only. Rollback: supabase/rollback/20271201180000_ads_v4_atomic_fixes_rollback.sql

BEGIN;

-- ---------------------------------------------------------------------------------------------------------------
-- Part 1
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_ads_placement_reorder(p_table text, p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ids uuid[];
  v_n integer;
  v_distinct integer;
  v_bad integer;
  v_found integer;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_table IS NULL OR p_table NOT IN ('store_banner_ad_campaigns', 'platform_popup_campaigns', 'my_page_banners') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_table');
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_items');
  END IF;
  -- items = [{id uuid, expected integer|null (value the admin screen read), value integer (new value)}]
  BEGIN
    SELECT array_agg(i.id), count(*), count(DISTINCT i.id), count(*) FILTER (WHERE i.id IS NULL OR i.value IS NULL)
      INTO v_ids, v_n, v_distinct, v_bad
      FROM jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer);
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_parameter_value THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_items');
  END;
  IF v_n = 0 OR v_n > 50 OR v_distinct <> v_n OR v_bad > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_items');
  END IF;

  -- lock every row first (id order = no deadlock between two saves), check every expected value, then write all
  IF p_table = 'store_banner_ad_campaigns' THEN
    PERFORM 1 FROM public.store_banner_ad_campaigns t WHERE t.id = ANY (v_ids) ORDER BY t.id FOR UPDATE;
    SELECT count(*) INTO v_found FROM public.store_banner_ad_campaigns t WHERE t.id = ANY (v_ids);
    IF v_found <> v_n THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF EXISTS (SELECT 1 FROM public.store_banner_ad_campaigns t
                 JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer) ON i.id = t.id
                WHERE t.sort_order IS DISTINCT FROM i.expected) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'stale_order');
    END IF;
    SELECT coalesce(jsonb_object_agg(t.id::text, t.sort_order), '{}'::jsonb),
           coalesce(jsonb_object_agg(t.id::text, i.value), '{}'::jsonb)
      INTO v_before, v_after
      FROM public.store_banner_ad_campaigns t
      JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer) ON i.id = t.id
     WHERE t.sort_order IS DISTINCT FROM i.value;
    UPDATE public.store_banner_ad_campaigns t SET sort_order = i.value, updated_at = now()
      FROM jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer)
     WHERE t.id = i.id AND t.sort_order IS DISTINCT FROM i.value;
  ELSIF p_table = 'platform_popup_campaigns' THEN
    PERFORM 1 FROM public.platform_popup_campaigns t WHERE t.id = ANY (v_ids) ORDER BY t.id FOR UPDATE;
    SELECT count(*) INTO v_found FROM public.platform_popup_campaigns t WHERE t.id = ANY (v_ids);
    IF v_found <> v_n THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF EXISTS (SELECT 1 FROM public.platform_popup_campaigns t
                 JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer) ON i.id = t.id
                WHERE t.priority IS DISTINCT FROM i.expected) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'stale_order');
    END IF;
    SELECT coalesce(jsonb_object_agg(t.id::text, t.priority), '{}'::jsonb),
           coalesce(jsonb_object_agg(t.id::text, i.value), '{}'::jsonb)
      INTO v_before, v_after
      FROM public.platform_popup_campaigns t
      JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer) ON i.id = t.id
     WHERE t.priority IS DISTINCT FROM i.value;
    UPDATE public.platform_popup_campaigns t SET priority = i.value, updated_at = now()
      FROM jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer)
     WHERE t.id = i.id AND t.priority IS DISTINCT FROM i.value;
  ELSE
    PERFORM 1 FROM public.my_page_banners t WHERE t.id = ANY (v_ids) ORDER BY t.id FOR UPDATE;
    SELECT count(*) INTO v_found FROM public.my_page_banners t WHERE t.id = ANY (v_ids);
    IF v_found <> v_n THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF EXISTS (SELECT 1 FROM public.my_page_banners t
                 JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer) ON i.id = t.id
                WHERE t.priority IS DISTINCT FROM i.expected) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'stale_order');
    END IF;
    SELECT coalesce(jsonb_object_agg(t.id::text, t.priority), '{}'::jsonb),
           coalesce(jsonb_object_agg(t.id::text, i.value), '{}'::jsonb)
      INTO v_before, v_after
      FROM public.my_page_banners t
      JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer) ON i.id = t.id
     WHERE t.priority IS DISTINCT FROM i.value;
    UPDATE public.my_page_banners t SET priority = i.value, updated_at = now()
      FROM jsonb_to_recordset(p_items) AS i(id uuid, expected integer, value integer)
     WHERE t.id = i.id AND t.priority IS DISTINCT FROM i.value;
  END IF;

  RETURN jsonb_build_object('ok', true, 'before', v_before, 'after', v_after);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_ads_placement_reorder(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_ads_placement_reorder(text, jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Part 3 (column first: Part 2 reads it)
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE public.launch_intro_creatives
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL;
ALTER TABLE public.launch_intro_creatives DROP CONSTRAINT IF EXISTS launch_intro_creatives_deleted_not_active_check;
ALTER TABLE public.launch_intro_creatives
  ADD CONSTRAINT launch_intro_creatives_deleted_not_active_check CHECK (deleted_at IS NULL OR status <> 'active');
COMMENT ON COLUMN public.launch_intro_creatives.deleted_at IS
  'Ads v4 soft delete (admin Deleted list -> restore / delete for good). Set together with status ended; never active.';

-- ---------------------------------------------------------------------------------------------------------------
-- Part 2
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_launch_intro_reorder(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ids uuid[];
  v_n integer;
  v_distinct integer;
  v_bad integer;
  v_range integer;
  v_found integer;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_items');
  END IF;
  -- items = [{id uuid, expected_updated_at timestamptz (revision the admin screen read), sort_order integer}]
  BEGIN
    SELECT array_agg(i.id), count(*), count(DISTINCT i.id),
           count(*) FILTER (WHERE i.id IS NULL OR i.expected_updated_at IS NULL OR i.sort_order IS NULL),
           count(*) FILTER (WHERE abs(i.sort_order) > 100000)
      INTO v_ids, v_n, v_distinct, v_bad, v_range
      FROM jsonb_to_recordset(p_items) AS i(id uuid, expected_updated_at timestamptz, sort_order integer);
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_datetime_format
              OR datetime_field_overflow OR invalid_parameter_value THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_items');
  END;
  IF v_n = 0 OR v_n > 200 OR v_distinct <> v_n OR v_bad > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_items');
  END IF;
  IF v_range > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sort_order_invalid');
  END IF;

  PERFORM 1 FROM public.launch_intro_creatives c WHERE c.id = ANY (v_ids) ORDER BY c.id FOR UPDATE;
  SELECT count(*) INTO v_found FROM public.launch_intro_creatives c WHERE c.id = ANY (v_ids) AND c.deleted_at IS NULL;
  IF v_found <> v_n THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.launch_intro_creatives c JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected_updated_at timestamptz, sort_order integer) ON i.id = c.id
              WHERE date_trunc('milliseconds', c.updated_at) <> date_trunc('milliseconds', i.expected_updated_at)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_revision');
  END IF;
  SELECT coalesce(jsonb_object_agg(c.id::text, c.sort_order), '{}'::jsonb),
         coalesce(jsonb_object_agg(c.id::text, i.sort_order), '{}'::jsonb)
    INTO v_before, v_after
    FROM public.launch_intro_creatives c JOIN jsonb_to_recordset(p_items) AS i(id uuid, expected_updated_at timestamptz, sort_order integer) ON i.id = c.id
   WHERE c.sort_order <> i.sort_order;
  UPDATE public.launch_intro_creatives c SET sort_order = i.sort_order, updated_at = now()
    FROM jsonb_to_recordset(p_items) AS i(id uuid, expected_updated_at timestamptz, sort_order integer)
   WHERE c.id = i.id AND c.sort_order <> i.sort_order;
  RETURN jsonb_build_object('ok', true, 'before', v_before, 'after', v_after);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_launch_intro_reorder(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_launch_intro_reorder(jsonb) TO service_role;

-- Part 3 ledger: intro rows report deleted = (deleted_at IS NOT NULL). Everything else equals 20271201150000.
CREATE OR REPLACE FUNCTION public.admin_ads_ledger_rows(
  p_popup_winner_ids uuid[],
  p_pending_asset text,
  p_now timestamptz,
  p_include_deleted boolean DEFAULT false
)
RETURNS TABLE(
  family text, family_ord integer, source_id uuid, item_id text, domain text, product text, source_kind text,
  entity text, ops text, status_tab text, at timestamptz, store_id uuid, popup_surfaces text,
  kind text, ledger_domain text, location_key text, location_target text, location_target_name text,
  advertiser_type text, advertiser_id uuid, advertiser_name text,
  pay_currency text, pay_amount bigint, pay_status text, refund_amount bigint,
  impressions bigint, clicks bigint, start_at timestamptz, end_at timestamptz, paused_by text,
  title text, image_url text, destination text, priority integer,
  delete_kind text, deleted boolean, linked_request_id uuid, linked_campaign_id uuid, ended_reason text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH now_ AS (SELECT coalesce(p_now, now()) AS t),
  event_refs AS (
    SELECT d.channel_ref_type, d.channel_ref_id, max(e.title) AS event_title, (array_agg(e.id ORDER BY e.updated_at DESC))[1] AS event_id
      FROM public.platform_promotion_distributions d
      JOIN public.platform_events e ON e.id = d.content_id AND d.content_type = 'platform_event'
     WHERE d.channel_ref_id IS NOT NULL
     GROUP BY d.channel_ref_type, d.channel_ref_id
  ),
  delivery AS (
    SELECT x.id, x.product_kind, x.store_id, x.owner_user_id, x.updated_at, x.campaign_source, x.store_name,
           x.start_at, x.end_at, x.image_url, x.sort_order,
           coalesce(nullif(btrim(x.title), ''), nullif(btrim(x.headline), '')) AS ttl,
           coalesce(x.inventory_keys[1],
                    CASE WHEN x.product_kind <> 'banner' THEN
                      CASE WHEN lower(coalesce(p.placement, '')) = 'stores_browse' THEN 'STORES_CATEGORY_FEED' ELSE 'STORES_HOME_FEED' END
                    END) AS inv_key,
           nullif(lower(btrim(coalesce(b.browse_primary_slug, p.browse_primary_slug, ''))), '') AS browse_slug,
           b.cta_href,
           (coalesce(b.deleted_at, p.deleted_at) IS NOT NULL) AS is_deleted,
           CASE
             WHEN upper(x.lifecycle_status) = 'REJECTED' THEN 'rejected'
             WHEN upper(x.lifecycle_status) IN ('ENDED', 'TERMINATED', 'ARCHIVED', 'EXHAUSTED') THEN 'ended'
             WHEN upper(x.lifecycle_status) LIKE 'PAUSED%' THEN 'paused'
             WHEN upper(x.lifecycle_status) = 'ACTIVE'
               THEN public.admin_ads_project_ops('active', x.start_at, x.end_at, false, n.t)
             WHEN upper(x.lifecycle_status) IN ('SCHEDULED', 'APPROVED')
               THEN public.admin_ads_project_ops('scheduled', x.start_at, x.end_at, false, n.t)
             WHEN upper(x.lifecycle_status) IN ('SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED') THEN 'pending'
             WHEN upper(x.lifecycle_status) = 'DRAFT' THEN 'draft'
             ELSE public.admin_ads_map_raw_ops(upper(x.lifecycle_status))
           END AS ops,
           CASE WHEN upper(x.lifecycle_status) LIKE 'PAUSED%' THEN lower(x.lifecycle_status) END AS paused_kind
      FROM public.admin_delivery_ad_campaign_index(p_pending_asset) x
      LEFT JOIN public.store_banner_ad_campaigns b ON x.product_kind = 'banner' AND b.id = x.id
      LEFT JOIN public.store_paid_ad_campaigns p ON x.product_kind <> 'banner' AND p.id = x.id
      CROSS JOIN now_ n
  ),
  dpay AS (
    SELECT z.cid, sum(z.amt)::bigint AS amt, sum(z.refunded)::bigint AS refunded, bool_or(z.secured) AS secured
      FROM (
        SELECT f.application_id AS cid, f.amount_minor AS amt,
               CASE WHEN upper(f.status) = 'REFUNDED' THEN f.amount_minor ELSE 0 END AS refunded,
               upper(f.status) = 'SECURED' AS secured
          FROM public.delivery_ad_canonical_bc_fundings f WHERE f.application_id IS NOT NULL
        UNION ALL
        SELECT s.campaign_id, s.amount_minor,
               CASE WHEN upper(s.status) = 'REFUNDED' THEN s.amount_minor ELSE 0 END,
               upper(s.status) = 'SECURED'
          FROM public.delivery_ad_store_cash_spends s WHERE s.campaign_id IS NOT NULL
      ) z
     GROUP BY z.cid
  ),
  feed_req AS (
    SELECT r.id, r.user_id, r.created_at, lower(coalesce(r.domain, 'trade')) = 'community' AS community,
           r.point_cost, c.id AS camp_id,
           coalesce(c.placement, r.placement) AS plc,
           coalesce(c.target_category_id, r.target_category_id) AS cat_id,
           coalesce(c.target_topic_slug, r.target_topic_slug) AS topic,
           CASE WHEN c.id IS NOT NULL THEN c.start_at ELSE r.start_at END AS s,
           CASE WHEN c.id IS NOT NULL THEN c.end_at ELSE r.end_at END AS e,
           CASE WHEN c.id IS NOT NULL
                THEN public.admin_ads_project_ops(coalesce(c.status, 'draft'), c.start_at, c.end_at, false, n.t)
                ELSE public.admin_ads_project_ops(r.status, r.start_at, r.end_at, false, n.t) END AS ops,
           c.impression_count, c.click_count, c.priority, c.paused_by, c.name,
           (r.deleted_at IS NOT NULL OR c.deleted_at IS NOT NULL) AS is_deleted,
           lower(coalesce(h.status, '')) AS hold_status,
           coalesce(nullif(btrim(c.destination_url), ''), nullif(btrim(r.destination_url), ''),
                    nullif(btrim(coalesce(r.destination_type, '') || ':' || coalesce(r.destination_id, '')), ':')) AS dest
      FROM public.feed_ad_requests r
      LEFT JOIN public.feed_ad_campaigns c ON c.id = r.campaign_id
      LEFT JOIN public.feed_ad_point_holds h ON h.id = r.hold_id
      CROSS JOIN now_ n
  ),
  feed_renew AS (
    SELECT split_part(l.related_id, ':', 2) AS cid, (-sum(l.amount))::bigint AS amt
      FROM public.point_ledger l
     WHERE l.entry_type = 'ad_purchase' AND l.related_type = 'feed_ad_request' AND l.related_id LIKE 'renew:%'
     GROUP BY 1
  ),
  feed_refund AS (
    SELECT substr(l.related_id, length('feed-ad-end-refund:') + 1) AS cid, sum(l.amount)::bigint AS amt
      FROM public.point_ledger l
     WHERE l.entry_type = 'ad_refund' AND l.related_id LIKE 'feed-ad-end-refund:%'
     GROUP BY 1
  ),
  feed_camp AS (
    SELECT c.id, coalesce(c.start_at, c.end_at, n.t) AS at, c.name, c.domain AS c_domain, c.placement,
           c.target_category_id, c.target_topic_slug, c.start_at, c.end_at, c.priority, c.paused_by,
           c.impression_count, c.click_count, c.source, c.created_by,
           (c.deleted_at IS NOT NULL) AS is_deleted,
           coalesce(nullif(btrim(c.destination_url), ''),
                    nullif(btrim(coalesce(c.destination_type, '') || ':' || coalesce(c.destination_id, '')), ':')) AS dest,
           er.event_id, er.event_title,
           public.admin_ads_project_ops(coalesce(c.status, 'draft'), c.start_at, c.end_at, false, n.t) AS ops
      FROM public.feed_ad_campaigns c
      LEFT JOIN event_refs er ON er.channel_ref_type = 'feed_ad_campaign' AND er.channel_ref_id = c.id
      CROSS JOIN now_ n
     WHERE NOT (c.request_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.feed_ad_requests r WHERE r.id = c.request_id))
  ),
  popup_base AS (
    SELECT c.id, c.updated_at, c.owner_store_id, c.owner_request_id, c.start_at, c.end_at, c.status AS raw_status,
           c.name, c.priority, coalesce(nullif(btrim(c.external_url), ''), nullif(btrim(c.cta_target), '')) AS dest,
           (coalesce(c.presentation_type, '') = 'ptr_reveal') AS is_ptr,
           lower(coalesce(c.status, '')) AS st, lower(coalesce(c.approval_status, '')) AS ap,
           (c.owner_store_id IS NULL AND c.owner_request_id IS NULL) AS admin_direct,
           (c.deleted_at IS NOT NULL) AS is_deleted,
           EXISTS (
             SELECT 1 FROM public.platform_popup_creatives cr
              WHERE cr.campaign_id = c.id AND cr.status = 'ready'
                AND lower(btrim(coalesce(cr.variant, ''))) NOT IN ('tablet', 'logo')
                AND (coalesce(btrim(cr.asset_url), '') ~* '^https://'
                     OR (ltrim(btrim(coalesce(cr.asset_path, '')), '/') <> ''
                         AND strpos(cr.asset_path, '..') = 0))
           ) AS has_creative,
           (SELECT cr.asset_url FROM public.platform_popup_creatives cr
             WHERE cr.campaign_id = c.id AND cr.status = 'ready'
               AND lower(btrim(coalesce(cr.variant, ''))) NOT IN ('tablet', 'logo')
               AND coalesce(btrim(cr.asset_url), '') ~* '^https://'
             ORDER BY cr.created_at DESC LIMIT 1) AS img,
           coalesce((SELECT string_agg(s.surface, ',' ORDER BY s.surface)
                       FROM public.platform_popup_campaign_surfaces s WHERE s.campaign_id = c.id), '') AS surfaces
      FROM public.platform_popup_campaigns c
  ),
  popup_cls AS (
    SELECT p.*,
           CASE
             WHEN p.st IN ('ended', 'archived') THEN 'operating'
             WHEN NOT p.admin_direct AND (p.st = 'pending_review' OR p.ap = 'pending_review') THEN 'pending_review'
             WHEN p.st IN ('draft', 'not_submitted') OR p.ap = 'not_submitted'
                  OR (p.admin_direct AND (p.st = 'pending_review' OR p.ap = 'pending_review')) THEN
               CASE
                 WHEN p.admin_direct AND (p.st = 'pending_review' OR p.ap = 'pending_review') THEN 'incomplete'
                 WHEN (NOT p.has_creative)::int + (NOT (p.start_at IS NOT NULL AND p.end_at IS NOT NULL))::int >= 2
                   THEN 'orphan_partial'
                 WHEN (NOT p.has_creative) OR NOT (p.start_at IS NOT NULL AND p.end_at IS NOT NULL) THEN 'incomplete'
                 ELSE 'draft_ready'
               END
             ELSE 'operating'
           END AS completeness,
           CASE
             WHEN p.st IN ('ended', 'archived') THEN 'ended'
             WHEN p.ap = 'rejected' OR p.st = 'rejected' THEN 'rejected'
             WHEN NOT p.admin_direct AND (p.ap = 'pending_review' OR p.st = 'pending_review') THEN 'pending'
             WHEN p.admin_direct AND (p.ap = 'pending_review' OR p.st = 'pending_review') THEN 'draft'
             ELSE public.admin_ads_project_ops(p.raw_status, p.start_at, p.end_at, false, n.t)
           END AS ops
      FROM popup_base p CROSS JOIN now_ n
  ),
  popup AS (
    SELECT pc.*,
           CASE
             WHEN pc.completeness IN ('orphan_partial', 'incomplete') THEN 'incomplete'
             WHEN pc.ops = 'live' THEN
               CASE WHEN pc.is_ptr OR pc.id = ANY (coalesce(p_popup_winner_ids, '{}'::uuid[])) THEN 'live' ELSE 'waiting' END
             WHEN pc.ops = 'scheduled' THEN 'scheduled'
             WHEN pc.ops = 'paused' THEN 'paused'
             WHEN pc.ops = 'rejected' THEN 'rejected'
             WHEN pc.ops = 'draft' THEN 'incomplete'
             WHEN pc.ops = 'pending' THEN 'pending'
             ELSE 'ended'
           END AS tab,
           rq.id AS req_id, rq.price_minor, lower(coalesce(rq.payment_status, '')) AS req_pay, rq.owner_user_id AS req_owner,
           er.event_id, er.event_title, sto.store_name
      FROM popup_cls pc
      LEFT JOIN public.platform_popup_owner_requests rq ON rq.id = pc.owner_request_id
      LEFT JOIN event_refs er ON er.channel_ref_type = 'platform_popup_campaign' AND er.channel_ref_id = pc.id
      LEFT JOIN public.stores sto ON sto.id = pc.owner_store_id
  ),
  popup_req AS (
    SELECT r.id, r.store_id, r.owner_user_id, r.created_at, r.price_minor, lower(coalesce(r.payment_status, '')) AS pay,
           r.requested_start_at, r.requested_end_at, coalesce(nullif(btrim(r.external_url), ''), nullif(btrim(r.cta_target), '')) AS dest,
           r.creative_asset_url, array_to_string(r.requested_surfaces, ',') AS surfaces, sto.store_name,
           public.admin_ads_project_ops(r.request_status, r.requested_start_at, r.requested_end_at, false, n.t) AS ops
      FROM public.platform_popup_owner_requests r
      LEFT JOIN public.stores sto ON sto.id = r.store_id
      CROSS JOIN now_ n
     WHERE NOT (r.admin_campaign_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.platform_popup_campaigns c WHERE c.id = r.admin_campaign_id))
  ),
  promote_b AS (
    SELECT o.id, o.created_at, o.domain, o.product_id, o.order_status, o.user_id, o.user_nickname, o.target_title,
           o.target_id, o.point_cost, o.refund_points, o.paused_by,
           (o.deleted_at IS NOT NULL) AS is_deleted,
           CASE WHEN o.start_at >= timestamptz '2000-01-01' THEN o.start_at END AS s,
           CASE WHEN o.end_at >= timestamptz '2000-01-01' THEN o.end_at END AS e0,
           o.duration_days
      FROM public.point_promotion_orders o
     WHERE o.domain IN ('trade', 'community')
  ),
  promote AS (
    SELECT b.*,
           CASE WHEN b.s IS NOT NULL AND b.e0 IS NULL AND b.duration_days >= 1
                THEN b.s + make_interval(days => b.duration_days) ELSE b.e0 END AS e,
           (SELECT lower(h.status) FROM public.promotion_point_holds h
             WHERE h.promotion_order_id = b.id ORDER BY h.created_at DESC LIMIT 1) AS hold_status
      FROM promote_b b
  ),
  promote_o AS (
    SELECT p.*, public.admin_ads_project_ops(p.order_status, p.s, p.e, true, n.t) AS ops
      FROM promote p CROSS JOIN now_ n
  ),
  event_hero AS (
    SELECT d.id, d.updated_at, d.enabled, lower(coalesce(d.status, '')) AS dst, d.config, e.id AS event_id, e.title AS event_title,
           CASE WHEN coalesce(d.config->>'startAt', '') ~ '^\d{4}-\d{2}-\d{2}' THEN (d.config->>'startAt')::timestamptz END AS s,
           CASE WHEN coalesce(d.config->>'endAt', '') ~ '^\d{4}-\d{2}-\d{2}' THEN (d.config->>'endAt')::timestamptz END AS e,
           (d.deleted_at IS NOT NULL) AS is_deleted
      FROM public.platform_promotion_distributions d
      LEFT JOIN public.platform_events e ON e.id = d.content_id AND d.content_type = 'platform_event'
     WHERE d.channel = 'banner' AND upper(coalesce(d.config->>'presentation', '')) = 'HERO_BANNER'
  ),
  event_hero_o AS (
    SELECT h.*,
           CASE WHEN NOT coalesce(h.enabled, false) OR h.dst = 'disabled' THEN 'paused'
                ELSE public.admin_ads_project_ops('active', h.s, h.e, false, n.t) END AS ops
      FROM event_hero h CROSS JOIN now_ n
  ),
  my_banner AS (
    SELECT m.id, m.title, m.image_url, m.link_url, m.priority, m.start_at, m.end_at, m.updated_at,
           m.impression_count, m.click_count, lower(coalesce(m.status, '')) AS mst,
           (lower(coalesce(m.status, '')) = 'hidden') AS is_deleted,
           CASE
             WHEN lower(coalesce(m.status, '')) = 'draft' THEN 'draft'
             WHEN lower(coalesce(m.status, '')) = 'paused' OR (lower(coalesce(m.status, '')) = 'active' AND NOT coalesce(m.is_active, false)) THEN 'paused'
             WHEN lower(coalesce(m.status, '')) IN ('expired', 'hidden') THEN 'ended'
             ELSE public.admin_ads_project_ops('active', m.start_at, m.end_at, false, n.t)
           END AS ops
      FROM public.my_page_banners m CROSS JOIN now_ n
  ),
  intro_pool AS (
    SELECT c.id, c.name, c.start_at, c.end_at, c.cta_href, c.sort_order, c.updated_at,
           (c.deleted_at IS NOT NULL) AS is_deleted,
           CASE
             WHEN lower(coalesce(c.status, '')) = 'paused' THEN 'paused'
             WHEN lower(coalesce(c.status, '')) <> 'active' THEN 'ended'
             WHEN c.end_at IS NOT NULL AND c.end_at <= n.t THEN 'ended'
             WHEN EXISTS (SELECT 1 FROM public.admin_settings s
                           WHERE s.key = 'launch_intro_pool_policy_v1' AND s.value_json -> 'enabled' = 'false'::jsonb) THEN 'paused'
             WHEN c.start_at IS NOT NULL AND c.start_at > n.t THEN 'scheduled'
             ELSE 'live'
           END AS ops
      FROM public.launch_intro_creatives c CROSS JOIN now_ n
  ),
  unioned AS (
    SELECT 'delivery'::text AS family, 1 AS family_ord, d.id AS source_id, 'delivery:' || d.id::text AS item_id,
           'delivery'::text AS domain, d.product_kind AS product,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'admin_direct' ELSE 'owner' END AS source_kind,
           CASE WHEN d.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END AS entity,
           d.ops,
           CASE d.ops WHEN 'live' THEN 'live' WHEN 'scheduled' THEN 'scheduled' WHEN 'paused' THEN 'paused'
                      WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END AS status_tab,
           d.updated_at AS at, d.store_id, NULL::text AS popup_surfaces,
           CASE WHEN d.product_kind = 'banner' THEN 'delivery_banner' ELSE 'delivery_sponsored' END AS kind,
           'delivery'::text AS ledger_domain,
           d.inv_key AS location_key, d.browse_slug AS location_target,
           coalesce((SELECT sc.name FROM public.store_categories sc WHERE sc.slug = d.browse_slug LIMIT 1),
                    (SELECT tp.name FROM public.store_topics tp WHERE tp.slug = d.browse_slug LIMIT 1)) AS location_target_name,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'operator' ELSE 'store' END AS advertiser_type,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN NULL ELSE d.store_id END AS advertiser_id,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN NULL ELSE d.store_name END AS advertiser_name,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'NONE' ELSE 'BUSINESS_CASH' END AS pay_currency,
           dp.amt AS pay_amount,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'none'
                WHEN dp.cid IS NULL THEN 'unpaid'
                WHEN coalesce(dp.refunded, 0) > 0 AND coalesce(dp.refunded, 0) >= coalesce(dp.amt, 0) THEN 'refunded'
                WHEN coalesce(dp.refunded, 0) > 0 THEN 'partial_refund'
                ELSE 'paid' END AS pay_status,
           nullif(coalesce(dp.refunded, 0), 0) AS refund_amount,
           NULL::bigint AS impressions, NULL::bigint AS clicks,
           d.start_at, d.end_at,
           CASE WHEN d.paused_kind IS NULL THEN NULL WHEN strpos(d.paused_kind, 'system') > 0 OR strpos(d.paused_kind, 'budget') > 0 THEN 'system' ELSE 'admin' END AS paused_by,
           d.ttl AS title, d.image_url, d.cta_href AS destination, d.sort_order AS priority,
           CASE WHEN d.product_kind = 'banner' THEN 'delivery_banner' ELSE 'delivery_sponsored' END AS delete_kind,
           d.is_deleted AS deleted, NULL::uuid AS linked_request_id, NULL::uuid AS linked_campaign_id
      FROM delivery d
      LEFT JOIN dpay dp ON dp.cid = d.id
    UNION ALL
    SELECT 'feed_request', 2, f.id, 'feed:' || f.id::text, 'feed',
           CASE WHEN f.community THEN 'feed_banner_community' ELSE 'feed_banner_trade' END,
           'member',
           CASE WHEN f.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           f.ops,
           CASE f.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           f.created_at, NULL::uuid, NULL::text,
           'feed_member',
           CASE WHEN f.community THEN 'community' ELSE 'trade' END,
           coalesce(upper(nullif(btrim(f.plc), '')), CASE WHEN f.community THEN 'COMMUNITY_HOME' ELSE 'TRADE_HOME' END),
           coalesce(nullif(btrim(f.topic), ''), nullif(btrim(f.cat_id), '')),
           coalesce((SELECT ct.name FROM public.community_topics ct WHERE ct.slug = nullif(btrim(f.topic), '') LIMIT 1),
                    (SELECT cg.name FROM public.categories cg WHERE cg.id::text = nullif(btrim(f.cat_id), '') LIMIT 1)),
           'member', f.user_id, (SELECT coalesce(nullif(btrim(pr.nickname), ''), nullif(btrim(pr.display_name), ''), nullif(btrim(pr.username), '')) FROM public.profiles pr WHERE pr.id = f.user_id),
           'POINT', (coalesce(f.point_cost, 0) + coalesce(rn.amt, 0))::bigint,
           CASE WHEN f.hold_status = 'held' THEN 'held'
                WHEN f.hold_status = 'released' THEN 'refunded'
                WHEN coalesce(fr.amt, 0) > 0 THEN 'partial_refund'
                WHEN f.hold_status = 'captured' THEN 'paid'
                WHEN coalesce(f.point_cost, 0) > 0 THEN 'paid'
                ELSE 'none' END,
           CASE WHEN f.hold_status = 'released' THEN f.point_cost::bigint ELSE fr.amt END,
           f.impression_count::bigint, f.click_count::bigint,
           f.s, f.e, f.paused_by,
           coalesce(nullif(btrim(f.name), ''), nullif(btrim(f.topic), '')), NULL::text, f.dest, f.priority,
           'feed_request', f.is_deleted, f.id, f.camp_id
      FROM feed_req f
      LEFT JOIN feed_refund fr ON fr.cid = f.camp_id::text
      LEFT JOIN feed_renew rn ON rn.cid = f.camp_id::text
    UNION ALL
    SELECT 'feed_campaign', 3, c.id, 'feed_campaign:' || c.id::text, 'feed',
           CASE WHEN lower(coalesce(c.c_domain, '')) = 'community' THEN 'feed_banner_community' ELSE 'feed_banner' END,
           CASE WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' THEN 'member' ELSE 'admin_direct' END,
           CASE WHEN c.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           c.ops,
           CASE c.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           c.at, NULL::uuid, NULL::text,
           CASE WHEN c.event_id IS NOT NULL THEN 'feed_event'
                WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' THEN 'feed_member' ELSE 'feed_admin' END,
           CASE WHEN lower(coalesce(c.c_domain, '')) = 'community' THEN 'community' ELSE 'trade' END,
           coalesce(upper(nullif(btrim(c.placement), '')),
                    CASE WHEN lower(coalesce(c.c_domain, '')) = 'community' THEN 'COMMUNITY_HOME' ELSE 'TRADE_HOME' END),
           coalesce(nullif(btrim(c.target_topic_slug), ''), nullif(btrim(c.target_category_id), '')),
           coalesce((SELECT ct.name FROM public.community_topics ct WHERE ct.slug = nullif(btrim(c.target_topic_slug), '') LIMIT 1),
                    (SELECT cg.name FROM public.categories cg WHERE cg.id::text = nullif(btrim(c.target_category_id), '') LIMIT 1)),
           CASE WHEN c.event_id IS NOT NULL THEN 'event'
                WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' THEN 'unknown' ELSE 'operator' END,
           c.event_id,
           c.event_title,
           CASE WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' AND c.event_id IS NULL THEN 'POINT' ELSE 'NONE' END,
           NULL::bigint,
           CASE WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' AND c.event_id IS NULL THEN 'unknown' ELSE 'none' END,
           NULL::bigint,
           c.impression_count::bigint, c.click_count::bigint,
           c.start_at, c.end_at, c.paused_by,
           c.name, NULL::text, c.dest, c.priority,
           'feed_campaign', c.is_deleted, NULL::uuid, c.id
      FROM feed_camp c
    UNION ALL
    SELECT CASE WHEN p.is_ptr THEN 'ptr' ELSE 'popup_campaign' END,
           CASE WHEN p.is_ptr THEN 7 ELSE 4 END,
           p.id, CASE WHEN p.is_ptr THEN 'ptr:' ELSE 'popup_campaign:' END || p.id::text, 'popup',
           CASE WHEN p.is_ptr THEN 'ptr_reveal' ELSE 'platform_popup' END,
           CASE WHEN p.admin_direct THEN 'admin_direct' ELSE 'owner' END,
           CASE WHEN p.admin_direct OR p.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           p.ops, p.tab, p.updated_at, p.owner_store_id,
           coalesce(nullif(p.surfaces, ''), 'GLOBAL'),
           CASE WHEN p.is_ptr THEN 'ptr' WHEN p.admin_direct THEN 'popup_admin' ELSE 'popup_owner' END,
           CASE WHEN NOT p.admin_direct THEN 'delivery' ELSE 'platform' END,
           CASE WHEN p.is_ptr THEN 'PTR' ELSE 'POPUP' END,
           coalesce(nullif(p.surfaces, ''), 'GLOBAL'),
           NULL::text,
           CASE WHEN NOT p.admin_direct THEN 'store' WHEN p.event_id IS NOT NULL THEN 'event' ELSE 'operator' END,
           CASE WHEN NOT p.admin_direct THEN p.owner_store_id WHEN p.event_id IS NOT NULL THEN p.event_id END,
           CASE WHEN NOT p.admin_direct THEN p.store_name WHEN p.event_id IS NOT NULL THEN p.event_title END,
           CASE WHEN p.admin_direct THEN 'NONE' ELSE 'BUSINESS_CASH' END,
           CASE WHEN p.admin_direct THEN NULL ELSE p.price_minor::bigint END,
           CASE WHEN p.admin_direct THEN 'none'
                WHEN p.req_pay = 'refunded' THEN 'refunded'
                WHEN p.req_pay IN ('funded', 'paid', 'captured', 'secured') THEN 'paid'
                WHEN p.req_pay IN ('held', 'pending', 'reserved') THEN 'held'
                ELSE 'unpaid' END,
           CASE WHEN p.req_pay = 'refunded' THEN p.price_minor::bigint END,
           NULL::bigint, NULL::bigint,
           p.start_at, p.end_at,
           CASE WHEN p.ops = 'paused' THEN 'admin' END,
           p.name, p.img, p.dest, p.priority,
           CASE WHEN p.is_ptr THEN 'ptr' ELSE 'popup_campaign' END,
           p.is_deleted, p.req_id, p.id
      FROM popup p
    UNION ALL
    SELECT 'promote', 5, o.id,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promo:' ELSE 'trade_promo:' END || o.id::text,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promote' ELSE 'trade_promote' END,
           coalesce(o.product_id, CASE WHEN lower(o.domain) = 'community' THEN 'community_promote' ELSE 'trade_promote' END),
           'member',
           CASE WHEN o.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           o.ops,
           CASE o.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           o.created_at, NULL::uuid, NULL::text,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promotion' ELSE 'trade_promotion' END,
           CASE WHEN lower(o.domain) = 'community' THEN 'community' ELSE 'trade' END,
           CASE WHEN lower(o.domain) = 'community' THEN 'COMMUNITY_BOOST_TOP' ELSE 'TRADE_BOOST_TOP' END,
           o.target_id, o.target_title,
           'member', o.user_id,
           coalesce(nullif(btrim(o.user_nickname), ''), (SELECT coalesce(nullif(btrim(pr.nickname), ''), nullif(btrim(pr.display_name), ''), nullif(btrim(pr.username), '')) FROM public.profiles pr WHERE pr.id = o.user_id)),
           'POINT', o.point_cost::bigint,
           CASE WHEN o.hold_status = 'held' THEN 'held'
                WHEN o.hold_status = 'released' THEN 'refunded'
                WHEN coalesce(o.refund_points, 0) > 0 AND coalesce(o.refund_points, 0) >= coalesce(o.point_cost, 0) THEN 'refunded'
                WHEN coalesce(o.refund_points, 0) > 0 THEN 'partial_refund'
                WHEN coalesce(o.point_cost, 0) > 0 THEN 'paid'
                ELSE 'none' END,
           CASE WHEN o.hold_status = 'released' THEN o.point_cost::bigint ELSE nullif(coalesce(o.refund_points, 0), 0)::bigint END,
           NULL::bigint, NULL::bigint,
           o.s, o.e, o.paused_by,
           o.target_title, NULL::text, o.target_id, NULL::integer,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promotion' ELSE 'trade_promotion' END,
           o.is_deleted, NULL::uuid, NULL::uuid
      FROM promote_o o
    UNION ALL
    SELECT 'popup_request', 6, q.id, 'popup:' || q.id::text, 'popup', 'platform_popup',
           'owner', 'application',
           q.ops,
           CASE q.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           q.created_at, q.store_id, NULL::text,
           'popup_owner', 'delivery', 'POPUP', coalesce(nullif(q.surfaces, ''), 'GLOBAL'), NULL::text,
           'store', q.store_id, q.store_name,
           'BUSINESS_CASH', q.price_minor::bigint,
           CASE WHEN q.pay = 'refunded' THEN 'refunded'
                WHEN q.pay IN ('funded', 'paid', 'captured', 'secured') THEN 'paid'
                WHEN q.pay IN ('held', 'pending', 'reserved') THEN 'held'
                ELSE 'unpaid' END,
           CASE WHEN q.pay = 'refunded' THEN q.price_minor::bigint END,
           NULL::bigint, NULL::bigint,
           q.requested_start_at, q.requested_end_at, NULL::text,
           q.store_name, q.creative_asset_url, q.dest, NULL::integer,
           NULL::text, EXISTS (SELECT 1 FROM public.platform_popup_owner_requests drq WHERE drq.id = q.id AND drq.deleted_at IS NOT NULL), q.id, NULL::uuid
      FROM popup_req q
    UNION ALL
    SELECT 'event_hero', 8, h.id, 'event_hero:' || h.id::text, 'event_banner', 'event_hero_banner',
           'admin_direct',
           'execution',
           h.ops,
           CASE h.ops WHEN 'scheduled' THEN 'scheduled' WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' ELSE 'ended' END,
           h.updated_at, NULL::uuid, NULL::text,
           'event_hero', 'platform', 'EVENT_HERO', upper(nullif(btrim(h.config->>'placement'), '')), NULL::text,
           'event', h.event_id, h.event_title,
           'NONE', NULL::bigint, 'none', NULL::bigint,
           NULL::bigint, NULL::bigint,
           h.s, h.e, CASE WHEN h.ops = 'paused' THEN 'admin' END,
           coalesce(nullif(btrim(h.config->>'headline'), ''), h.event_title), nullif(btrim(h.config->>'imageUrl'), ''),
           CASE WHEN h.event_id IS NOT NULL THEN '/events/' || h.event_id::text END, NULL::integer,
           'event_distribution', h.is_deleted, NULL::uuid, NULL::uuid
      FROM event_hero_o h
    UNION ALL
    SELECT 'my_banner', 9, m.id, 'my_banner:' || m.id::text, 'my_banner', 'my_banner',
           'admin_direct', 'execution',
           m.ops,
           CASE m.ops WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled' WHEN 'live' THEN 'live'
                      WHEN 'paused' THEN 'paused' ELSE 'ended' END,
           m.updated_at, NULL::uuid, NULL::text,
           'my_banner', 'mypage', 'MYPAGE_TOP', NULL::text, NULL::text,
           'operator', NULL::uuid, NULL::text,
           'NONE', NULL::bigint, 'none', NULL::bigint,
           m.impression_count::bigint, m.click_count::bigint,
           m.start_at, m.end_at, CASE WHEN m.ops = 'paused' THEN 'admin' END,
           m.title, m.image_url, m.link_url, m.priority,
           'my_banner', m.is_deleted, NULL::uuid, NULL::uuid
      FROM my_banner m
    UNION ALL
    SELECT 'intro', 10, ip.id, 'intro:' || ip.id::text, 'intro', 'launch_intro',
           'admin_direct', 'execution',
           ip.ops, ip.ops,
           ip.updated_at, NULL::uuid, NULL::text,
           'intro', 'platform', 'APP_INTRO', NULL::text, NULL::text,
           'operator', NULL::uuid, NULL::text,
           'NONE', NULL::bigint, 'none', NULL::bigint,
           NULL::bigint, NULL::bigint,
           ip.start_at, ip.end_at, CASE WHEN ip.ops = 'paused' THEN 'admin' END,
           nullif(btrim(ip.name), ''), NULL::text, nullif(btrim(ip.cta_href), ''), ip.sort_order,
           NULL::text, ip.is_deleted, NULL::uuid, NULL::uuid
      FROM intro_pool ip
  )
  SELECT u.family, u.family_ord, u.source_id, u.item_id, u.domain, u.product, u.source_kind, u.entity,
         CASE WHEN u.ops = 'paused' AND u.end_at IS NOT NULL AND u.end_at <= (SELECT t FROM now_) THEN 'ended' ELSE u.ops END AS ops,
         CASE WHEN u.deleted THEN 'deleted'
              WHEN u.ops = 'paused' AND u.end_at IS NOT NULL AND u.end_at <= (SELECT t FROM now_) THEN 'ended'
              ELSE u.status_tab END AS status_tab,
         u.at, u.store_id, u.popup_surfaces,
         u.kind, u.ledger_domain, u.location_key, u.location_target, u.location_target_name,
         u.advertiser_type, u.advertiser_id, u.advertiser_name,
         u.pay_currency, u.pay_amount, u.pay_status, u.refund_amount,
         u.impressions, u.clicks, u.start_at, u.end_at, u.paused_by,
         u.title, u.image_url, u.destination, u.priority,
         u.delete_kind, u.deleted, u.linked_request_id, u.linked_campaign_id,
         CASE WHEN u.ops = 'paused' AND u.end_at IS NOT NULL AND u.end_at <= (SELECT t FROM now_) THEN 'expired' END AS ended_reason
    FROM unioned u
   WHERE coalesce(p_include_deleted, false) OR NOT u.deleted;
$function$;

REVOKE ALL ON FUNCTION public.admin_ads_ledger_rows(uuid[], text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_ads_ledger_rows(uuid[], text, timestamptz, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_ads_ledger_row(
  p_kind text,
  p_id uuid,
  p_popup_winner_ids uuid[] DEFAULT '{}'::uuid[],
  p_pending_asset text DEFAULT NULL,
  p_now timestamptz DEFAULT NULL
)
RETURNS TABLE(
  family text, family_ord integer, source_id uuid, item_id text, domain text, product text, source_kind text,
  entity text, ops text, status_tab text, at timestamptz, store_id uuid, popup_surfaces text,
  kind text, ledger_domain text, location_key text, location_target text, location_target_name text,
  advertiser_type text, advertiser_id uuid, advertiser_name text,
  pay_currency text, pay_amount bigint, pay_status text, refund_amount bigint,
  impressions bigint, clicks bigint, start_at timestamptz, end_at timestamptz, paused_by text,
  title text, image_url text, destination text, priority integer,
  delete_kind text, deleted boolean, linked_request_id uuid, linked_campaign_id uuid, ended_reason text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$  WITH now_ AS (SELECT coalesce(p_now, now()) AS t),
  event_refs AS (
    SELECT d.channel_ref_type, d.channel_ref_id, max(e.title) AS event_title, (array_agg(e.id ORDER BY e.updated_at DESC))[1] AS event_id
      FROM public.platform_promotion_distributions d
      JOIN public.platform_events e ON e.id = d.content_id AND d.content_type = 'platform_event'
     WHERE d.channel_ref_id = p_id
     GROUP BY d.channel_ref_type, d.channel_ref_id
  ),
  delivery AS (
    SELECT x.id, x.product_kind, x.store_id, x.owner_user_id, x.updated_at, x.campaign_source, x.store_name,
           x.start_at, x.end_at, x.image_url, x.sort_order,
           coalesce(nullif(btrim(x.title), ''), nullif(btrim(x.headline), '')) AS ttl,
           coalesce(x.inventory_keys[1],
                    CASE WHEN x.product_kind <> 'banner' THEN
                      CASE WHEN lower(coalesce(p.placement, '')) = 'stores_browse' THEN 'STORES_CATEGORY_FEED' ELSE 'STORES_HOME_FEED' END
                    END) AS inv_key,
           nullif(lower(btrim(coalesce(b.browse_primary_slug, p.browse_primary_slug, ''))), '') AS browse_slug,
           b.cta_href,
           (coalesce(b.deleted_at, p.deleted_at) IS NOT NULL) AS is_deleted,
           CASE
             WHEN upper(x.lifecycle_status) = 'REJECTED' THEN 'rejected'
             WHEN upper(x.lifecycle_status) IN ('ENDED', 'TERMINATED', 'ARCHIVED', 'EXHAUSTED') THEN 'ended'
             WHEN upper(x.lifecycle_status) LIKE 'PAUSED%' THEN 'paused'
             WHEN upper(x.lifecycle_status) = 'ACTIVE'
               THEN public.admin_ads_project_ops('active', x.start_at, x.end_at, false, n.t)
             WHEN upper(x.lifecycle_status) IN ('SCHEDULED', 'APPROVED')
               THEN public.admin_ads_project_ops('scheduled', x.start_at, x.end_at, false, n.t)
             WHEN upper(x.lifecycle_status) IN ('SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED') THEN 'pending'
             WHEN upper(x.lifecycle_status) = 'DRAFT' THEN 'draft'
             ELSE public.admin_ads_map_raw_ops(upper(x.lifecycle_status))
           END AS ops,
           CASE WHEN upper(x.lifecycle_status) LIKE 'PAUSED%' THEN lower(x.lifecycle_status) END AS paused_kind
      FROM public.admin_delivery_ad_campaign_index(p_pending_asset) x
      LEFT JOIN public.store_banner_ad_campaigns b ON x.product_kind = 'banner' AND b.id = x.id
      LEFT JOIN public.store_paid_ad_campaigns p ON x.product_kind <> 'banner' AND p.id = x.id
      CROSS JOIN now_ n
     WHERE x.id = p_id AND p_kind IN ('delivery_banner', 'delivery_sponsored')
  ),
  dpay AS (
    SELECT z.cid, sum(z.amt)::bigint AS amt, sum(z.refunded)::bigint AS refunded, bool_or(z.secured) AS secured
      FROM (
        SELECT f.application_id AS cid, f.amount_minor AS amt,
               CASE WHEN upper(f.status) = 'REFUNDED' THEN f.amount_minor ELSE 0 END AS refunded,
               upper(f.status) = 'SECURED' AS secured
          FROM public.delivery_ad_canonical_bc_fundings f WHERE f.application_id = p_id
        UNION ALL
        SELECT s.campaign_id, s.amount_minor,
               CASE WHEN upper(s.status) = 'REFUNDED' THEN s.amount_minor ELSE 0 END,
               upper(s.status) = 'SECURED'
          FROM public.delivery_ad_store_cash_spends s WHERE s.campaign_id = p_id
      ) z
     GROUP BY z.cid
  ),
  feed_req AS (
    SELECT r.id, r.user_id, r.created_at, lower(coalesce(r.domain, 'trade')) = 'community' AS community,
           r.point_cost, c.id AS camp_id,
           coalesce(c.placement, r.placement) AS plc,
           coalesce(c.target_category_id, r.target_category_id) AS cat_id,
           coalesce(c.target_topic_slug, r.target_topic_slug) AS topic,
           CASE WHEN c.id IS NOT NULL THEN c.start_at ELSE r.start_at END AS s,
           CASE WHEN c.id IS NOT NULL THEN c.end_at ELSE r.end_at END AS e,
           CASE WHEN c.id IS NOT NULL
                THEN public.admin_ads_project_ops(coalesce(c.status, 'draft'), c.start_at, c.end_at, false, n.t)
                ELSE public.admin_ads_project_ops(r.status, r.start_at, r.end_at, false, n.t) END AS ops,
           c.impression_count, c.click_count, c.priority, c.paused_by, c.name,
           (r.deleted_at IS NOT NULL OR c.deleted_at IS NOT NULL) AS is_deleted,
           lower(coalesce(h.status, '')) AS hold_status,
           coalesce(nullif(btrim(c.destination_url), ''), nullif(btrim(r.destination_url), ''),
                    nullif(btrim(coalesce(r.destination_type, '') || ':' || coalesce(r.destination_id, '')), ':')) AS dest
      FROM public.feed_ad_requests r
      LEFT JOIN public.feed_ad_campaigns c ON c.id = r.campaign_id
      LEFT JOIN public.feed_ad_point_holds h ON h.id = r.hold_id
      CROSS JOIN now_ n
     WHERE r.id = p_id AND p_kind = 'feed_member'
  ),
  feed_link AS (
    SELECT f.user_id AS uid, f.camp_id::text AS cid FROM feed_req f WHERE f.camp_id IS NOT NULL
  ),
  feed_renew AS (
    SELECT fl.cid, (-sum(l.amount))::bigint AS amt
      FROM feed_link fl
      JOIN public.point_ledger l ON l.user_id = fl.uid
     WHERE l.entry_type = 'ad_purchase' AND l.related_type = 'feed_ad_request'
       AND l.related_id LIKE 'renew:' || fl.cid || ':%'
     GROUP BY 1
  ),
  feed_refund AS (
    SELECT fl.cid, sum(l.amount)::bigint AS amt
      FROM feed_link fl
      JOIN public.point_ledger l ON l.user_id = fl.uid
     WHERE l.entry_type = 'ad_refund' AND l.related_id = 'feed-ad-end-refund:' || fl.cid
     GROUP BY 1
  ),
  feed_camp AS (
    SELECT c.id, coalesce(c.start_at, c.end_at, n.t) AS at, c.name, c.domain AS c_domain, c.placement,
           c.target_category_id, c.target_topic_slug, c.start_at, c.end_at, c.priority, c.paused_by,
           c.impression_count, c.click_count, c.source, c.created_by,
           (c.deleted_at IS NOT NULL) AS is_deleted,
           coalesce(nullif(btrim(c.destination_url), ''),
                    nullif(btrim(coalesce(c.destination_type, '') || ':' || coalesce(c.destination_id, '')), ':')) AS dest,
           er.event_id, er.event_title,
           public.admin_ads_project_ops(coalesce(c.status, 'draft'), c.start_at, c.end_at, false, n.t) AS ops
      FROM public.feed_ad_campaigns c
      LEFT JOIN event_refs er ON er.channel_ref_type = 'feed_ad_campaign' AND er.channel_ref_id = c.id
      CROSS JOIN now_ n
     WHERE c.id = p_id AND p_kind IN ('feed_member', 'feed_admin', 'feed_event')
       AND NOT (c.request_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.feed_ad_requests r WHERE r.id = c.request_id))
  ),
  popup_base AS (
    SELECT c.id, c.updated_at, c.owner_store_id, c.owner_request_id, c.start_at, c.end_at, c.status AS raw_status,
           c.name, c.priority, coalesce(nullif(btrim(c.external_url), ''), nullif(btrim(c.cta_target), '')) AS dest,
           (coalesce(c.presentation_type, '') = 'ptr_reveal') AS is_ptr,
           lower(coalesce(c.status, '')) AS st, lower(coalesce(c.approval_status, '')) AS ap,
           (c.owner_store_id IS NULL AND c.owner_request_id IS NULL) AS admin_direct,
           (c.deleted_at IS NOT NULL) AS is_deleted,
           EXISTS (
             SELECT 1 FROM public.platform_popup_creatives cr
              WHERE cr.campaign_id = c.id AND cr.status = 'ready'
                AND lower(btrim(coalesce(cr.variant, ''))) NOT IN ('tablet', 'logo')
                AND (coalesce(btrim(cr.asset_url), '') ~* '^https://'
                     OR (ltrim(btrim(coalesce(cr.asset_path, '')), '/') <> ''
                         AND strpos(cr.asset_path, '..') = 0))
           ) AS has_creative,
           (SELECT cr.asset_url FROM public.platform_popup_creatives cr
             WHERE cr.campaign_id = c.id AND cr.status = 'ready'
               AND lower(btrim(coalesce(cr.variant, ''))) NOT IN ('tablet', 'logo')
               AND coalesce(btrim(cr.asset_url), '') ~* '^https://'
             ORDER BY cr.created_at DESC LIMIT 1) AS img,
           coalesce((SELECT string_agg(s.surface, ',' ORDER BY s.surface)
                       FROM public.platform_popup_campaign_surfaces s WHERE s.campaign_id = c.id), '') AS surfaces
      FROM public.platform_popup_campaigns c
     WHERE c.id = p_id AND p_kind IN ('ptr', 'popup_admin', 'popup_owner')
  ),
  popup_cls AS (
    SELECT p.*,
           CASE
             WHEN p.st IN ('ended', 'archived') THEN 'operating'
             WHEN NOT p.admin_direct AND (p.st = 'pending_review' OR p.ap = 'pending_review') THEN 'pending_review'
             WHEN p.st IN ('draft', 'not_submitted') OR p.ap = 'not_submitted'
                  OR (p.admin_direct AND (p.st = 'pending_review' OR p.ap = 'pending_review')) THEN
               CASE
                 WHEN p.admin_direct AND (p.st = 'pending_review' OR p.ap = 'pending_review') THEN 'incomplete'
                 WHEN (NOT p.has_creative)::int + (NOT (p.start_at IS NOT NULL AND p.end_at IS NOT NULL))::int >= 2
                   THEN 'orphan_partial'
                 WHEN (NOT p.has_creative) OR NOT (p.start_at IS NOT NULL AND p.end_at IS NOT NULL) THEN 'incomplete'
                 ELSE 'draft_ready'
               END
             ELSE 'operating'
           END AS completeness,
           CASE
             WHEN p.st IN ('ended', 'archived') THEN 'ended'
             WHEN p.ap = 'rejected' OR p.st = 'rejected' THEN 'rejected'
             WHEN NOT p.admin_direct AND (p.ap = 'pending_review' OR p.st = 'pending_review') THEN 'pending'
             WHEN p.admin_direct AND (p.ap = 'pending_review' OR p.st = 'pending_review') THEN 'draft'
             ELSE public.admin_ads_project_ops(p.raw_status, p.start_at, p.end_at, false, n.t)
           END AS ops
      FROM popup_base p CROSS JOIN now_ n
  ),
  popup AS (
    SELECT pc.*,
           CASE
             WHEN pc.completeness IN ('orphan_partial', 'incomplete') THEN 'incomplete'
             WHEN pc.ops = 'live' THEN
               CASE WHEN pc.is_ptr OR pc.id = ANY (coalesce(p_popup_winner_ids, '{}'::uuid[])) THEN 'live' ELSE 'waiting' END
             WHEN pc.ops = 'scheduled' THEN 'scheduled'
             WHEN pc.ops = 'paused' THEN 'paused'
             WHEN pc.ops = 'rejected' THEN 'rejected'
             WHEN pc.ops = 'draft' THEN 'incomplete'
             WHEN pc.ops = 'pending' THEN 'pending'
             ELSE 'ended'
           END AS tab,
           rq.id AS req_id, rq.price_minor, lower(coalesce(rq.payment_status, '')) AS req_pay, rq.owner_user_id AS req_owner,
           er.event_id, er.event_title, sto.store_name
      FROM popup_cls pc
      LEFT JOIN public.platform_popup_owner_requests rq ON rq.id = pc.owner_request_id
      LEFT JOIN event_refs er ON er.channel_ref_type = 'platform_popup_campaign' AND er.channel_ref_id = pc.id
      LEFT JOIN public.stores sto ON sto.id = pc.owner_store_id
  ),
  popup_req AS (
    SELECT r.id, r.store_id, r.owner_user_id, r.created_at, r.price_minor, lower(coalesce(r.payment_status, '')) AS pay,
           r.requested_start_at, r.requested_end_at, coalesce(nullif(btrim(r.external_url), ''), nullif(btrim(r.cta_target), '')) AS dest,
           r.creative_asset_url, array_to_string(r.requested_surfaces, ',') AS surfaces, sto.store_name,
           public.admin_ads_project_ops(r.request_status, r.requested_start_at, r.requested_end_at, false, n.t) AS ops
      FROM public.platform_popup_owner_requests r
      LEFT JOIN public.stores sto ON sto.id = r.store_id
      CROSS JOIN now_ n
     WHERE r.id = p_id AND p_kind = 'popup_owner'
       AND NOT (r.admin_campaign_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.platform_popup_campaigns c WHERE c.id = r.admin_campaign_id))
  ),
  promote_b AS (
    SELECT o.id, o.created_at, o.domain, o.product_id, o.order_status, o.user_id, o.user_nickname, o.target_title,
           o.target_id, o.point_cost, o.refund_points, o.paused_by,
           (o.deleted_at IS NOT NULL) AS is_deleted,
           CASE WHEN o.start_at >= timestamptz '2000-01-01' THEN o.start_at END AS s,
           CASE WHEN o.end_at >= timestamptz '2000-01-01' THEN o.end_at END AS e0,
           o.duration_days
      FROM public.point_promotion_orders o
     WHERE o.id = p_id AND p_kind IN ('trade_promotion', 'community_promotion')
       AND o.domain IN ('trade', 'community')
  ),
  promote AS (
    SELECT b.*,
           CASE WHEN b.s IS NOT NULL AND b.e0 IS NULL AND b.duration_days >= 1
                THEN b.s + make_interval(days => b.duration_days) ELSE b.e0 END AS e,
           (SELECT lower(h.status) FROM public.promotion_point_holds h
             WHERE h.promotion_order_id = b.id ORDER BY h.created_at DESC LIMIT 1) AS hold_status
      FROM promote_b b
  ),
  promote_o AS (
    SELECT p.*, public.admin_ads_project_ops(p.order_status, p.s, p.e, true, n.t) AS ops
      FROM promote p CROSS JOIN now_ n
  ),
  event_hero AS (
    SELECT d.id, d.updated_at, d.enabled, lower(coalesce(d.status, '')) AS dst, d.config, e.id AS event_id, e.title AS event_title,
           CASE WHEN coalesce(d.config->>'startAt', '') ~ '^\d{4}-\d{2}-\d{2}' THEN (d.config->>'startAt')::timestamptz END AS s,
           CASE WHEN coalesce(d.config->>'endAt', '') ~ '^\d{4}-\d{2}-\d{2}' THEN (d.config->>'endAt')::timestamptz END AS e,
           (d.deleted_at IS NOT NULL) AS is_deleted
      FROM public.platform_promotion_distributions d
      LEFT JOIN public.platform_events e ON e.id = d.content_id AND d.content_type = 'platform_event'
     WHERE d.id = p_id AND p_kind = 'event_hero'
       AND d.channel = 'banner' AND upper(coalesce(d.config->>'presentation', '')) = 'HERO_BANNER'
  ),
  event_hero_o AS (
    SELECT h.*,
           CASE WHEN NOT coalesce(h.enabled, false) OR h.dst = 'disabled' THEN 'paused'
                ELSE public.admin_ads_project_ops('active', h.s, h.e, false, n.t) END AS ops
      FROM event_hero h CROSS JOIN now_ n
  ),
  my_banner AS (
    SELECT m.id, m.title, m.image_url, m.link_url, m.priority, m.start_at, m.end_at, m.updated_at,
           m.impression_count, m.click_count, lower(coalesce(m.status, '')) AS mst,
           (lower(coalesce(m.status, '')) = 'hidden') AS is_deleted,
           CASE
             WHEN lower(coalesce(m.status, '')) = 'draft' THEN 'draft'
             WHEN lower(coalesce(m.status, '')) = 'paused' OR (lower(coalesce(m.status, '')) = 'active' AND NOT coalesce(m.is_active, false)) THEN 'paused'
             WHEN lower(coalesce(m.status, '')) IN ('expired', 'hidden') THEN 'ended'
             ELSE public.admin_ads_project_ops('active', m.start_at, m.end_at, false, n.t)
           END AS ops
      FROM public.my_page_banners m CROSS JOIN now_ n
     WHERE m.id = p_id AND p_kind = 'my_banner'
  ),
  intro_pool AS (
    SELECT c.id, c.name, c.start_at, c.end_at, c.cta_href, c.sort_order, c.updated_at,
           (c.deleted_at IS NOT NULL) AS is_deleted,
           CASE
             WHEN lower(coalesce(c.status, '')) = 'paused' THEN 'paused'
             WHEN lower(coalesce(c.status, '')) <> 'active' THEN 'ended'
             WHEN c.end_at IS NOT NULL AND c.end_at <= n.t THEN 'ended'
             WHEN EXISTS (SELECT 1 FROM public.admin_settings s
                           WHERE s.key = 'launch_intro_pool_policy_v1' AND s.value_json -> 'enabled' = 'false'::jsonb) THEN 'paused'
             WHEN c.start_at IS NOT NULL AND c.start_at > n.t THEN 'scheduled'
             ELSE 'live'
           END AS ops
      FROM public.launch_intro_creatives c CROSS JOIN now_ n
     WHERE c.id = p_id AND p_kind = 'intro'
  ),
  unioned AS (
    SELECT 'delivery'::text AS family, 1 AS family_ord, d.id AS source_id, 'delivery:' || d.id::text AS item_id,
           'delivery'::text AS domain, d.product_kind AS product,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'admin_direct' ELSE 'owner' END AS source_kind,
           CASE WHEN d.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END AS entity,
           d.ops,
           CASE d.ops WHEN 'live' THEN 'live' WHEN 'scheduled' THEN 'scheduled' WHEN 'paused' THEN 'paused'
                      WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END AS status_tab,
           d.updated_at AS at, d.store_id, NULL::text AS popup_surfaces,
           CASE WHEN d.product_kind = 'banner' THEN 'delivery_banner' ELSE 'delivery_sponsored' END AS kind,
           'delivery'::text AS ledger_domain,
           d.inv_key AS location_key, d.browse_slug AS location_target,
           coalesce((SELECT sc.name FROM public.store_categories sc WHERE sc.slug = d.browse_slug LIMIT 1),
                    (SELECT tp.name FROM public.store_topics tp WHERE tp.slug = d.browse_slug LIMIT 1)) AS location_target_name,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'operator' ELSE 'store' END AS advertiser_type,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN NULL ELSE d.store_id END AS advertiser_id,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN NULL ELSE d.store_name END AS advertiser_name,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'NONE' ELSE 'BUSINESS_CASH' END AS pay_currency,
           dp.amt AS pay_amount,
           CASE WHEN d.campaign_source = 'DIBAY_FIRST_PARTY' THEN 'none'
                WHEN dp.cid IS NULL THEN 'unpaid'
                WHEN coalesce(dp.refunded, 0) > 0 AND coalesce(dp.refunded, 0) >= coalesce(dp.amt, 0) THEN 'refunded'
                WHEN coalesce(dp.refunded, 0) > 0 THEN 'partial_refund'
                ELSE 'paid' END AS pay_status,
           nullif(coalesce(dp.refunded, 0), 0) AS refund_amount,
           NULL::bigint AS impressions, NULL::bigint AS clicks,
           d.start_at, d.end_at,
           CASE WHEN d.paused_kind IS NULL THEN NULL WHEN strpos(d.paused_kind, 'system') > 0 OR strpos(d.paused_kind, 'budget') > 0 THEN 'system' ELSE 'admin' END AS paused_by,
           d.ttl AS title, d.image_url, d.cta_href AS destination, d.sort_order AS priority,
           CASE WHEN d.product_kind = 'banner' THEN 'delivery_banner' ELSE 'delivery_sponsored' END AS delete_kind,
           d.is_deleted AS deleted, NULL::uuid AS linked_request_id, NULL::uuid AS linked_campaign_id
      FROM delivery d
      LEFT JOIN dpay dp ON dp.cid = d.id
    UNION ALL
    SELECT 'feed_request', 2, f.id, 'feed:' || f.id::text, 'feed',
           CASE WHEN f.community THEN 'feed_banner_community' ELSE 'feed_banner_trade' END,
           'member',
           CASE WHEN f.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           f.ops,
           CASE f.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           f.created_at, NULL::uuid, NULL::text,
           'feed_member',
           CASE WHEN f.community THEN 'community' ELSE 'trade' END,
           coalesce(upper(nullif(btrim(f.plc), '')), CASE WHEN f.community THEN 'COMMUNITY_HOME' ELSE 'TRADE_HOME' END),
           coalesce(nullif(btrim(f.topic), ''), nullif(btrim(f.cat_id), '')),
           coalesce((SELECT ct.name FROM public.community_topics ct WHERE ct.slug = nullif(btrim(f.topic), '') LIMIT 1),
                    (SELECT cg.name FROM public.categories cg WHERE cg.id::text = nullif(btrim(f.cat_id), '') LIMIT 1)),
           'member', f.user_id, (SELECT coalesce(nullif(btrim(pr.nickname), ''), nullif(btrim(pr.display_name), ''), nullif(btrim(pr.username), '')) FROM public.profiles pr WHERE pr.id = f.user_id),
           'POINT', (coalesce(f.point_cost, 0) + coalesce(rn.amt, 0))::bigint,
           CASE WHEN f.hold_status = 'held' THEN 'held'
                WHEN f.hold_status = 'released' THEN 'refunded'
                WHEN coalesce(fr.amt, 0) > 0 THEN 'partial_refund'
                WHEN f.hold_status = 'captured' THEN 'paid'
                WHEN coalesce(f.point_cost, 0) > 0 THEN 'paid'
                ELSE 'none' END,
           CASE WHEN f.hold_status = 'released' THEN f.point_cost::bigint ELSE fr.amt END,
           f.impression_count::bigint, f.click_count::bigint,
           f.s, f.e, f.paused_by,
           coalesce(nullif(btrim(f.name), ''), nullif(btrim(f.topic), '')), NULL::text, f.dest, f.priority,
           'feed_request', f.is_deleted, f.id, f.camp_id
      FROM feed_req f
      LEFT JOIN feed_refund fr ON fr.cid = f.camp_id::text
      LEFT JOIN feed_renew rn ON rn.cid = f.camp_id::text
    UNION ALL
    SELECT 'feed_campaign', 3, c.id, 'feed_campaign:' || c.id::text, 'feed',
           CASE WHEN lower(coalesce(c.c_domain, '')) = 'community' THEN 'feed_banner_community' ELSE 'feed_banner' END,
           CASE WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' THEN 'member' ELSE 'admin_direct' END,
           CASE WHEN c.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           c.ops,
           CASE c.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           c.at, NULL::uuid, NULL::text,
           CASE WHEN c.event_id IS NOT NULL THEN 'feed_event'
                WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' THEN 'feed_member' ELSE 'feed_admin' END,
           CASE WHEN lower(coalesce(c.c_domain, '')) = 'community' THEN 'community' ELSE 'trade' END,
           coalesce(upper(nullif(btrim(c.placement), '')),
                    CASE WHEN lower(coalesce(c.c_domain, '')) = 'community' THEN 'COMMUNITY_HOME' ELSE 'TRADE_HOME' END),
           coalesce(nullif(btrim(c.target_topic_slug), ''), nullif(btrim(c.target_category_id), '')),
           coalesce((SELECT ct.name FROM public.community_topics ct WHERE ct.slug = nullif(btrim(c.target_topic_slug), '') LIMIT 1),
                    (SELECT cg.name FROM public.categories cg WHERE cg.id::text = nullif(btrim(c.target_category_id), '') LIMIT 1)),
           CASE WHEN c.event_id IS NOT NULL THEN 'event'
                WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' THEN 'unknown' ELSE 'operator' END,
           c.event_id,
           c.event_title,
           CASE WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' AND c.event_id IS NULL THEN 'POINT' ELSE 'NONE' END,
           NULL::bigint,
           CASE WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' AND c.event_id IS NULL THEN 'unknown' ELSE 'none' END,
           NULL::bigint,
           c.impression_count::bigint, c.click_count::bigint,
           c.start_at, c.end_at, c.paused_by,
           c.name, NULL::text, c.dest, c.priority,
           'feed_campaign', c.is_deleted, NULL::uuid, c.id
      FROM feed_camp c
    UNION ALL
    SELECT CASE WHEN p.is_ptr THEN 'ptr' ELSE 'popup_campaign' END,
           CASE WHEN p.is_ptr THEN 7 ELSE 4 END,
           p.id, CASE WHEN p.is_ptr THEN 'ptr:' ELSE 'popup_campaign:' END || p.id::text, 'popup',
           CASE WHEN p.is_ptr THEN 'ptr_reveal' ELSE 'platform_popup' END,
           CASE WHEN p.admin_direct THEN 'admin_direct' ELSE 'owner' END,
           CASE WHEN p.admin_direct OR p.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           p.ops, p.tab, p.updated_at, p.owner_store_id,
           coalesce(nullif(p.surfaces, ''), 'GLOBAL'),
           CASE WHEN p.is_ptr THEN 'ptr' WHEN p.admin_direct THEN 'popup_admin' ELSE 'popup_owner' END,
           CASE WHEN NOT p.admin_direct THEN 'delivery' ELSE 'platform' END,
           CASE WHEN p.is_ptr THEN 'PTR' ELSE 'POPUP' END,
           coalesce(nullif(p.surfaces, ''), 'GLOBAL'),
           NULL::text,
           CASE WHEN NOT p.admin_direct THEN 'store' WHEN p.event_id IS NOT NULL THEN 'event' ELSE 'operator' END,
           CASE WHEN NOT p.admin_direct THEN p.owner_store_id WHEN p.event_id IS NOT NULL THEN p.event_id END,
           CASE WHEN NOT p.admin_direct THEN p.store_name WHEN p.event_id IS NOT NULL THEN p.event_title END,
           CASE WHEN p.admin_direct THEN 'NONE' ELSE 'BUSINESS_CASH' END,
           CASE WHEN p.admin_direct THEN NULL ELSE p.price_minor::bigint END,
           CASE WHEN p.admin_direct THEN 'none'
                WHEN p.req_pay = 'refunded' THEN 'refunded'
                WHEN p.req_pay IN ('funded', 'paid', 'captured', 'secured') THEN 'paid'
                WHEN p.req_pay IN ('held', 'pending', 'reserved') THEN 'held'
                ELSE 'unpaid' END,
           CASE WHEN p.req_pay = 'refunded' THEN p.price_minor::bigint END,
           NULL::bigint, NULL::bigint,
           p.start_at, p.end_at,
           CASE WHEN p.ops = 'paused' THEN 'admin' END,
           p.name, p.img, p.dest, p.priority,
           CASE WHEN p.is_ptr THEN 'ptr' ELSE 'popup_campaign' END,
           p.is_deleted, p.req_id, p.id
      FROM popup p
    UNION ALL
    SELECT 'promote', 5, o.id,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promo:' ELSE 'trade_promo:' END || o.id::text,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promote' ELSE 'trade_promote' END,
           coalesce(o.product_id, CASE WHEN lower(o.domain) = 'community' THEN 'community_promote' ELSE 'trade_promote' END),
           'member',
           CASE WHEN o.ops IN ('live', 'scheduled', 'paused') THEN 'execution' ELSE 'application' END,
           o.ops,
           CASE o.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           o.created_at, NULL::uuid, NULL::text,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promotion' ELSE 'trade_promotion' END,
           CASE WHEN lower(o.domain) = 'community' THEN 'community' ELSE 'trade' END,
           CASE WHEN lower(o.domain) = 'community' THEN 'COMMUNITY_BOOST_TOP' ELSE 'TRADE_BOOST_TOP' END,
           o.target_id, o.target_title,
           'member', o.user_id,
           coalesce(nullif(btrim(o.user_nickname), ''), (SELECT coalesce(nullif(btrim(pr.nickname), ''), nullif(btrim(pr.display_name), ''), nullif(btrim(pr.username), '')) FROM public.profiles pr WHERE pr.id = o.user_id)),
           'POINT', o.point_cost::bigint,
           CASE WHEN o.hold_status = 'held' THEN 'held'
                WHEN o.hold_status = 'released' THEN 'refunded'
                WHEN coalesce(o.refund_points, 0) > 0 AND coalesce(o.refund_points, 0) >= coalesce(o.point_cost, 0) THEN 'refunded'
                WHEN coalesce(o.refund_points, 0) > 0 THEN 'partial_refund'
                WHEN coalesce(o.point_cost, 0) > 0 THEN 'paid'
                ELSE 'none' END,
           CASE WHEN o.hold_status = 'released' THEN o.point_cost::bigint ELSE nullif(coalesce(o.refund_points, 0), 0)::bigint END,
           NULL::bigint, NULL::bigint,
           o.s, o.e, o.paused_by,
           o.target_title, NULL::text, o.target_id, NULL::integer,
           CASE WHEN lower(o.domain) = 'community' THEN 'community_promotion' ELSE 'trade_promotion' END,
           o.is_deleted, NULL::uuid, NULL::uuid
      FROM promote_o o
    UNION ALL
    SELECT 'popup_request', 6, q.id, 'popup:' || q.id::text, 'popup', 'platform_popup',
           'owner', 'application',
           q.ops,
           CASE q.ops WHEN 'pending' THEN 'pending' WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled'
                      WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' WHEN 'rejected' THEN 'rejected'
                      ELSE 'ended' END,
           q.created_at, q.store_id, NULL::text,
           'popup_owner', 'delivery', 'POPUP', coalesce(nullif(q.surfaces, ''), 'GLOBAL'), NULL::text,
           'store', q.store_id, q.store_name,
           'BUSINESS_CASH', q.price_minor::bigint,
           CASE WHEN q.pay = 'refunded' THEN 'refunded'
                WHEN q.pay IN ('funded', 'paid', 'captured', 'secured') THEN 'paid'
                WHEN q.pay IN ('held', 'pending', 'reserved') THEN 'held'
                ELSE 'unpaid' END,
           CASE WHEN q.pay = 'refunded' THEN q.price_minor::bigint END,
           NULL::bigint, NULL::bigint,
           q.requested_start_at, q.requested_end_at, NULL::text,
           q.store_name, q.creative_asset_url, q.dest, NULL::integer,
           NULL::text, EXISTS (SELECT 1 FROM public.platform_popup_owner_requests drq WHERE drq.id = q.id AND drq.deleted_at IS NOT NULL), q.id, NULL::uuid
      FROM popup_req q
    UNION ALL
    SELECT 'event_hero', 8, h.id, 'event_hero:' || h.id::text, 'event_banner', 'event_hero_banner',
           'admin_direct',
           'execution',
           h.ops,
           CASE h.ops WHEN 'scheduled' THEN 'scheduled' WHEN 'live' THEN 'live' WHEN 'paused' THEN 'paused' ELSE 'ended' END,
           h.updated_at, NULL::uuid, NULL::text,
           'event_hero', 'platform', 'EVENT_HERO', upper(nullif(btrim(h.config->>'placement'), '')), NULL::text,
           'event', h.event_id, h.event_title,
           'NONE', NULL::bigint, 'none', NULL::bigint,
           NULL::bigint, NULL::bigint,
           h.s, h.e, CASE WHEN h.ops = 'paused' THEN 'admin' END,
           coalesce(nullif(btrim(h.config->>'headline'), ''), h.event_title), nullif(btrim(h.config->>'imageUrl'), ''),
           CASE WHEN h.event_id IS NOT NULL THEN '/events/' || h.event_id::text END, NULL::integer,
           'event_distribution', h.is_deleted, NULL::uuid, NULL::uuid
      FROM event_hero_o h
    UNION ALL
    SELECT 'my_banner', 9, m.id, 'my_banner:' || m.id::text, 'my_banner', 'my_banner',
           'admin_direct', 'execution',
           m.ops,
           CASE m.ops WHEN 'draft' THEN 'incomplete' WHEN 'scheduled' THEN 'scheduled' WHEN 'live' THEN 'live'
                      WHEN 'paused' THEN 'paused' ELSE 'ended' END,
           m.updated_at, NULL::uuid, NULL::text,
           'my_banner', 'mypage', 'MYPAGE_TOP', NULL::text, NULL::text,
           'operator', NULL::uuid, NULL::text,
           'NONE', NULL::bigint, 'none', NULL::bigint,
           m.impression_count::bigint, m.click_count::bigint,
           m.start_at, m.end_at, CASE WHEN m.ops = 'paused' THEN 'admin' END,
           m.title, m.image_url, m.link_url, m.priority,
           'my_banner', m.is_deleted, NULL::uuid, NULL::uuid
      FROM my_banner m
    UNION ALL
    SELECT 'intro', 10, ip.id, 'intro:' || ip.id::text, 'intro', 'launch_intro',
           'admin_direct', 'execution',
           ip.ops, ip.ops,
           ip.updated_at, NULL::uuid, NULL::text,
           'intro', 'platform', 'APP_INTRO', NULL::text, NULL::text,
           'operator', NULL::uuid, NULL::text,
           'NONE', NULL::bigint, 'none', NULL::bigint,
           NULL::bigint, NULL::bigint,
           ip.start_at, ip.end_at, CASE WHEN ip.ops = 'paused' THEN 'admin' END,
           nullif(btrim(ip.name), ''), NULL::text, nullif(btrim(ip.cta_href), ''), ip.sort_order,
           NULL::text, ip.is_deleted, NULL::uuid, NULL::uuid
      FROM intro_pool ip
  )
  SELECT u.family, u.family_ord, u.source_id, u.item_id, u.domain, u.product, u.source_kind, u.entity,
         CASE WHEN u.kind = 'feed_event' AND NOT u.deleted THEN 'ended'
              WHEN u.ops = 'paused' AND u.end_at IS NOT NULL AND u.end_at <= (SELECT t FROM now_) THEN 'ended' ELSE u.ops END AS ops,
         CASE WHEN u.deleted THEN 'deleted'
              WHEN u.kind = 'feed_event' THEN 'ended'
              WHEN u.ops = 'paused' AND u.end_at IS NOT NULL AND u.end_at <= (SELECT t FROM now_) THEN 'ended'
              ELSE u.status_tab END AS status_tab,
         u.at, u.store_id, u.popup_surfaces,
         u.kind, u.ledger_domain, u.location_key, u.location_target, u.location_target_name,
         u.advertiser_type, u.advertiser_id, u.advertiser_name,
         u.pay_currency, u.pay_amount, u.pay_status, u.refund_amount,
         u.impressions, u.clicks, u.start_at, u.end_at, u.paused_by,
         u.title, u.image_url, u.destination, u.priority,
         u.delete_kind, u.deleted, u.linked_request_id, u.linked_campaign_id,
         CASE WHEN u.kind = 'feed_event' AND NOT u.deleted THEN 'event_inline_not_served'
              WHEN u.ops = 'paused' AND u.end_at IS NOT NULL AND u.end_at <= (SELECT t FROM now_) THEN 'expired' END AS ended_reason
    FROM unioned u
   WHERE u.kind = p_kind AND u.source_id = p_id;
$function$;

REVOKE ALL ON FUNCTION public.admin_ads_ledger_row(text, uuid, uuid[], text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_ads_ledger_row(text, uuid, uuid[], text, timestamptz) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Part 4
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_feed_ad_renew_v2(
  p_user uuid, p_campaign uuid, p_product text, p_key text, p_expected_cost integer, p_expected_days integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_camp public.feed_ad_campaigns%rowtype;
  v_req public.feed_ad_requests%rowtype;
  v_prod public.feed_ad_products%rowtype;
  v_key text := left(btrim(coalesce(p_key, '')), 128);
  v_related text;
  v_paid integer;
  v_status text;
  v_new_end timestamptz;
  v_spend jsonb;
  v_end timestamptz;
  v_max integer;
  v_renewed integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_user is null or p_campaign is null or v_key = '' or coalesce(btrim(p_product), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  -- (1) lock the campaign: renews of one campaign run one at a time
  select * into v_camp from public.feed_ad_campaigns where id = p_campaign for update;
  if not found or v_camp.source <> 'MEMBER_REQUESTED' or v_camp.request_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into v_req from public.feed_ad_requests where id = v_camp.request_id for update;
  if not found or v_req.user_id is distinct from p_user then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  -- (2) same key replay comes before price/period checks: return the first result (current end) only
  v_related := left('renew:' || p_campaign::text || ':' || v_key, 200);
  select abs(l.amount)::integer into v_paid
    from public.point_ledger l
   where l.user_id = p_user and l.related_type = 'feed_ad_request' and l.related_id = v_related
   order by l.created_at asc
   limit 1;
  if found then
    if exists (
      select 1 from public.point_ledger l
       where l.user_id = p_user and l.related_type = 'feed_ad_request'
         and l.related_id = left('renew-refund:' || p_campaign::text || ':' || v_key, 200)
    ) then
      return jsonb_build_object('ok', false, 'error', 'not_renewable');
    end if;
    return jsonb_build_object('ok', true, 'idempotent', true, 'campaign_id', p_campaign,
      'end_at', v_camp.end_at, 'point_cost', v_paid);
  end if;

  -- (3) new renew: admin pause / end can not be bypassed by a member renew
  v_status := lower(coalesce(v_camp.status, ''));
  if v_status = 'paused' and lower(coalesce(v_camp.paused_by, '')) = 'admin' then
    return jsonb_build_object('ok', false, 'error', 'admin_paused');
  end if;
  if v_status = 'ended' then
    return jsonb_build_object('ok', false, 'error', 'admin_ended');
  end if;
  if v_req.status in ('pending_review', 'rejected', 'cancelled') or v_status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'not_renewable');
  end if;

  select * into v_prod from public.feed_ad_products where id = btrim(p_product) for share;
  if not found or v_prod.is_active is not true
     or v_prod.duration_days < 1 or v_prod.duration_days > 90 or v_prod.point_cost < 1 then
    return jsonb_build_object('ok', false, 'error', 'product_not_found');
  end if;
  if v_prod.domain is distinct from v_camp.domain then
    return jsonb_build_object('ok', false, 'error', 'domain_mismatch');
  end if;
  -- FB-06: compare price AND period with what the screen showed (no charge when different)
  if p_expected_cost is null or p_expected_cost <> v_prod.point_cost
     or p_expected_days is null or p_expected_days <> v_prod.duration_days then
    return jsonb_build_object('ok', false, 'error', 'price_changed',
      'point_cost', v_prod.point_cost, 'duration_days', v_prod.duration_days);
  end if;

  -- v4 G3: renew cap inside the same transaction. The campaign row is locked FOR UPDATE above, so two renews of
  -- the same campaign (even with different idempotency keys) run one after the other and the second one sees the
  -- first one's renewal row. Cap = product extend_max_days (sum of paid renew days + this product's days).
  v_max := coalesce(v_prod.extend_max_days, 90);
  select coalesce(sum(r.days), 0)::integer into v_renewed
    from public.feed_ad_request_renewals r
   where r.campaign_id = p_campaign;
  if v_renewed + v_prod.duration_days > v_max then
    return jsonb_build_object('ok', false, 'error', 'renew_max_exceeded',
      'max_days', v_max, 'renewed_days', v_renewed);
  end if;

  v_new_end := greatest(now(), coalesce(v_camp.end_at, now())) + make_interval(days => v_prod.duration_days);

  begin
    v_spend := public.spend_user_points(
      p_user, v_prod.point_cost, 'ad_purchase', 'feed_ad_request', v_related,
      format(U&'\D53C\B4DC \BC30\B108 \C5F0\C7A5 \2014 %s\C77C (%sP)', v_prod.duration_days, v_prod.point_cost), 'user');
    if coalesce((v_spend ->> 'ok')::boolean, false) is not true then
      if v_spend ->> 'error' = 'insufficient_balance' then
        return jsonb_build_object('ok', false, 'error', 'insufficient_balance');
      end if;
      raise exception 'member_feed_ad_renew_spend_failed:%', coalesce(v_spend ->> 'error', 'unknown');
    end if;
    if coalesce((v_spend ->> 'duplicate')::boolean, false) then
      raise exception 'member_feed_ad_renew_duplicate_spend';
    end if;

    update public.feed_ad_campaigns
       set end_at = v_new_end, status = 'active', updated_at = now()
     where id = p_campaign
     returning end_at into v_end;

    -- FB-06: the request row keeps its first price / period / product; only end and status change
    update public.feed_ad_requests
       set status = 'active', end_at = v_new_end, updated_at = now()
     where id = v_req.id and user_id = p_user;

    insert into public.feed_ad_request_renewals (
      request_id, campaign_id, user_id, product_id, days, points, ledger_id, idempotency_key, end_at_after
    ) values (
      v_req.id, p_campaign, p_user, v_prod.id, v_prod.duration_days, v_prod.point_cost,
      (select l.id from public.point_ledger l
        where l.user_id = p_user and l.related_type = 'feed_ad_request' and l.related_id = v_related
        order by l.created_at asc limit 1),
      v_key, v_end
    );
  exception when raise_exception then
    if sqlerrm = 'feed_ad_pool_capacity_full' then
      return jsonb_build_object('ok', false, 'error', 'capacity_full');
    end if;
    raise;
  end;

  return jsonb_build_object('ok', true, 'idempotent', false, 'campaign_id', p_campaign,
    'end_at', v_end, 'point_cost', v_prod.point_cost, 'duration_days', v_prod.duration_days);
end;
$function$;

REVOKE ALL ON FUNCTION public.member_feed_ad_renew_v2(uuid, uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_feed_ad_renew_v2(uuid, uuid, text, text, integer, integer) TO service_role;

COMMIT;
