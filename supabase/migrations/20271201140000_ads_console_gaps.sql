-- 20271201140000_ads_console_gaps.sql
-- Owner decision 2026-12-01 (DS-3 exception): lounge (domain community) feed banners may have no destination.
--   destination_type 'none' = image only (no link, no click record). destination_id / destination_url must be empty.
--   Market (domain trade) feed banners keep destination required (rejected here too, not only in the web layer).
-- Tables: feed_ad_campaigns, feed_ad_requests (both had an inline CHECK on destination_type without 'none').
-- Inline CHECK constraints get the default name <table>_destination_type_check (Postgres naming).
-- Rollback: supabase/rollback/20271201140000_ads_console_gaps_rollback.sql (fails while 'none' rows exist; see that file).

BEGIN;

ALTER TABLE public.feed_ad_campaigns
  DROP CONSTRAINT IF EXISTS feed_ad_campaigns_destination_type_check;
ALTER TABLE public.feed_ad_campaigns
  ADD CONSTRAINT feed_ad_campaigns_destination_type_check CHECK (
    destination_type IN ('trade_listing', 'community_post', 'store', 'internal_page', 'external_url', 'none')
    AND (
      destination_type <> 'none'
      OR (domain = 'community' AND destination_id = '' AND destination_url = '')
    )
  );

ALTER TABLE public.feed_ad_requests
  DROP CONSTRAINT IF EXISTS feed_ad_requests_destination_type_check;
ALTER TABLE public.feed_ad_requests
  ADD CONSTRAINT feed_ad_requests_destination_type_check CHECK (
    destination_type IN ('trade_listing', 'community_post', 'store', 'internal_page', 'external_url', 'none')
    AND (
      destination_type <> 'none'
      OR (domain = 'community' AND destination_id = '' AND destination_url = '')
    )
  );

COMMIT;

-- ============================================================================
-- Part 2 (plan.html v3 section 5-2 / 6 , Owner approved 2026-12-01) - all function bodies ASCII only.
--   2-A feed_ad_products.extend_max_days (1..365, default 90): max days of admin free extend (per action) and
--       of member paid renewals (cumulative) for that product. Web reads it; missing column = 90 (old behavior).
--   2-B Promotion (point_promotion_orders, domain trade/community) free extend + period edit, no money movement:
--       admin_promotion_extend_cap(order)               -> {ok, end_at, cap_end_at, max_days}
--       admin_promotion_extend_free(order, admin, days, reason)
--       admin_promotion_set_end(order, admin, end_at, reason)  (later end only)
--       cap = original end (start + duration_days + paid extension days + paused seconds) + 90 days.
--       Only running orders (order_status active|paused, end_at > now). audit_logs 1 row each.
--   2-C Store popup request rows before a campaign exists (platform_popup_owner_requests): soft delete columns +
--       admin_ad_delete_extra / admin_ad_undelete_extra (kind popup_owner_request). Funded -> payment_held.
--       Pending (submitted/under_review/approved) -> status_not_deletable (reject first).
--   2-D (moved): the ledger deleted flag for popup request rows is part of the full ledger definitions in
--       20271201150000_ads_ledger_v4.sql (that file also removes old intro publication rows from the ledger).
--   Home banner delete is web only (admin_settings home_layout save path with revision check).
-- ============================================================================

BEGIN;

-- 2-A
ALTER TABLE public.feed_ad_products
  ADD COLUMN IF NOT EXISTS extend_max_days integer NOT NULL DEFAULT 90;
ALTER TABLE public.feed_ad_products DROP CONSTRAINT IF EXISTS feed_ad_products_extend_max_days_check;
ALTER TABLE public.feed_ad_products
  ADD CONSTRAINT feed_ad_products_extend_max_days_check CHECK (extend_max_days BETWEEN 1 AND 365);

-- 2-C columns
ALTER TABLE public.platform_popup_owner_requests
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_by uuid NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text NULL;
CREATE INDEX IF NOT EXISTS platform_popup_owner_requests_deleted_at_idx
  ON public.platform_popup_owner_requests (deleted_at) WHERE deleted_at IS NOT NULL;

-- 2-B
CREATE OR REPLACE FUNCTION public.admin_promotion_extend_cap(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.point_promotion_orders%rowtype;
  v_paid_days integer;
  v_cap timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO v_row FROM public.point_promotion_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  SELECT coalesce(sum(e.days), 0)::integer INTO v_paid_days
    FROM public.point_promotion_order_extensions e WHERE e.order_id = p_order_id;
  v_cap := v_row.start_at
           + make_interval(days => greatest(1, v_row.duration_days) + v_paid_days)
           + make_interval(secs => coalesce(v_row.paused_seconds_total, 0))
           + interval '90 days';
  RETURN jsonb_build_object(
    'ok', true,
    'end_at', v_row.end_at,
    'cap_end_at', v_cap,
    'max_days', greatest(0, floor(extract(epoch FROM (v_cap - v_row.end_at)) / 86400))::integer,
    'running', v_row.deleted_at IS NULL AND v_row.order_status IN ('active', 'paused') AND v_row.end_at > now()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_promotion_extend_free(
  p_order_id uuid,
  p_admin uuid,
  p_days integer,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_row public.point_promotion_orders%rowtype;
  v_cap jsonb;
  v_cap_end timestamptz;
  v_new_end timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_admin IS NULL OR p_order_id IS NULL OR NOT public.is_platform_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 90 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'days_out_of_range');
  END IF;
  SELECT * INTO v_row FROM public.point_promotion_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF v_row.domain NOT IN ('trade', 'community') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_row.deleted_at IS NOT NULL OR v_row.order_status NOT IN ('active', 'paused') OR v_row.end_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_running');
  END IF;
  v_cap := public.admin_promotion_extend_cap(p_order_id);
  v_cap_end := (v_cap ->> 'cap_end_at')::timestamptz;
  v_new_end := v_row.end_at + make_interval(days => p_days);
  IF v_new_end > v_cap_end THEN
    RETURN jsonb_build_object('ok', false, 'error', 'extend_cap_exceeded',
      'cap_end_at', v_cap_end, 'max_days', (v_cap ->> 'max_days')::integer);
  END IF;
  UPDATE public.point_promotion_orders SET end_at = v_new_end WHERE id = p_order_id;
  INSERT INTO public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, created_at)
  VALUES ('admin', p_admin,
          CASE WHEN v_row.domain = 'trade' THEN 'ad:trade_promotion' ELSE 'ad:community_promotion' END,
          p_order_id::text, 'ad.promotion_extend_free',
          jsonb_build_object('end_at', v_row.end_at, 'order_status', v_row.order_status),
          jsonb_build_object('end_at', v_new_end, 'days', p_days, 'reason', v_reason, 'money', 'none'),
          clock_timestamp());
  RETURN jsonb_build_object('ok', true, 'previous_end_at', v_row.end_at, 'end_at', v_new_end, 'days', p_days);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_promotion_set_end(
  p_order_id uuid,
  p_admin uuid,
  p_end_at timestamptz,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_row public.point_promotion_orders%rowtype;
  v_cap jsonb;
  v_cap_end timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_admin IS NULL OR p_order_id IS NULL OR NOT public.is_platform_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  IF p_end_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'end_required');
  END IF;
  SELECT * INTO v_row FROM public.point_promotion_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF v_row.domain NOT IN ('trade', 'community') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_row.deleted_at IS NOT NULL OR v_row.order_status NOT IN ('active', 'paused') OR v_row.end_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_running');
  END IF;
  IF p_end_at <= now() OR p_end_at <= v_row.start_at OR p_end_at <= v_row.end_at THEN
    RETURN jsonb_build_object('ok', false, 'error', 'end_not_later', 'end_at', v_row.end_at);
  END IF;
  v_cap := public.admin_promotion_extend_cap(p_order_id);
  v_cap_end := (v_cap ->> 'cap_end_at')::timestamptz;
  IF p_end_at > v_cap_end THEN
    RETURN jsonb_build_object('ok', false, 'error', 'extend_cap_exceeded',
      'cap_end_at', v_cap_end, 'max_days', (v_cap ->> 'max_days')::integer);
  END IF;
  UPDATE public.point_promotion_orders SET end_at = p_end_at WHERE id = p_order_id;
  INSERT INTO public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, created_at)
  VALUES ('admin', p_admin,
          CASE WHEN v_row.domain = 'trade' THEN 'ad:trade_promotion' ELSE 'ad:community_promotion' END,
          p_order_id::text, 'ad.promotion_period_update',
          jsonb_build_object('end_at', v_row.end_at, 'order_status', v_row.order_status),
          jsonb_build_object('end_at', p_end_at, 'reason', v_reason, 'money', 'none'),
          clock_timestamp());
  RETURN jsonb_build_object('ok', true, 'previous_end_at', v_row.end_at, 'end_at', p_end_at);
END;
$function$;

-- 2-C functions
CREATE OR REPLACE FUNCTION public.admin_ad_delete_extra(
  p_kind text,
  p_id uuid,
  p_admin uuid,
  p_reason text,
  p_preview boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_req public.platform_popup_owner_requests%rowtype;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_admin IS NULL OR p_id IS NULL OR NOT public.is_platform_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  IF v_kind <> 'popup_owner_request' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;
  SELECT * INTO v_req FROM public.platform_popup_owner_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF v_req.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'already_deleted'); END IF;
  IF v_req.admin_campaign_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.platform_popup_campaigns c WHERE c.id = v_req.admin_campaign_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'kind_mismatch');
  END IF;
  IF v_req.payment_status = 'funded' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_held');
  END IF;
  IF v_req.request_status NOT IN ('draft', 'revision_required', 'rejected', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'status_not_deletable');
  END IF;
  IF coalesce(p_preview, false) THEN
    RETURN jsonb_build_object('ok', true, 'preview', true, 'kind', v_kind, 'id', p_id, 'mode', 'soft',
      'refund_amount', 0, 'paid_amount', 0, 'refund_unit', 'none', 'needs_fault', false);
  END IF;
  UPDATE public.platform_popup_owner_requests
     SET deleted_at = now(), deleted_by = p_admin, delete_reason = v_reason
   WHERE id = p_id;
  INSERT INTO public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, created_at)
  VALUES ('admin', p_admin, 'ad:popup_owner_request', p_id::text, 'ad.delete',
          jsonb_build_object('request_status', v_req.request_status, 'payment_status', v_req.payment_status),
          jsonb_build_object('mode', 'soft', 'reason', v_reason, 'refund_amount', 0, 'paid_amount', 0, 'refund_unit', 'none'),
          clock_timestamp());
  RETURN jsonb_build_object('ok', true, 'preview', false, 'kind', v_kind, 'id', p_id, 'mode', 'soft',
    'refund_amount', 0, 'paid_amount', 0, 'refund_unit', 'none', 'needs_fault', false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_ad_undelete_extra(p_kind text, p_id uuid, p_admin uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_req public.platform_popup_owner_requests%rowtype;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_admin IS NULL OR p_id IS NULL OR NOT public.is_platform_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  IF v_kind <> 'popup_owner_request' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;
  SELECT * INTO v_req FROM public.platform_popup_owner_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF v_req.deleted_at IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_deleted'); END IF;
  UPDATE public.platform_popup_owner_requests
     SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
   WHERE id = p_id;
  INSERT INTO public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, created_at)
  VALUES ('admin', p_admin, 'ad:popup_owner_request', p_id::text, 'ad.undelete',
          jsonb_build_object('deleted_at', v_req.deleted_at, 'deleted_by', v_req.deleted_by, 'delete_reason', v_req.delete_reason),
          jsonb_build_object('reason', v_reason),
          clock_timestamp());
  RETURN jsonb_build_object('ok', true, 'kind', v_kind, 'id', p_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_promotion_extend_cap(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_promotion_extend_free(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_promotion_set_end(uuid, uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_ad_delete_extra(text, uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_ad_undelete_extra(text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_promotion_extend_cap(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotion_extend_free(uuid, uuid, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotion_set_end(uuid, uuid, timestamptz, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_ad_delete_extra(text, uuid, uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_ad_undelete_extra(text, uuid, uuid, text) TO service_role;

COMMIT;
