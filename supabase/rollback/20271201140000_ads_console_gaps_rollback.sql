-- Rollback only for 20271201140000_ads_console_gaps.sql. supabase/rollback/ is not auto-applied (manual, Owner approval).
-- Order: roll back the web first (old web rejects 'none'), then run this file.
-- Data: rows with destination_type 'none' block the old CHECK. Back them up first and decide (end or set a destination):
--   SELECT id, domain, placement, status, destination_type FROM public.feed_ad_campaigns WHERE destination_type = 'none';
--   SELECT id, domain, placement, status, destination_type FROM public.feed_ad_requests  WHERE destination_type = 'none';
-- This file stops (raises) if such rows exist instead of changing ad data.

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.feed_ad_campaigns WHERE destination_type = 'none')
     OR EXISTS (SELECT 1 FROM public.feed_ad_requests WHERE destination_type = 'none') THEN
    RAISE EXCEPTION 'rollback_blocked: destination_type none rows exist';
  END IF;
END $$;

ALTER TABLE public.feed_ad_campaigns DROP CONSTRAINT IF EXISTS feed_ad_campaigns_destination_type_check;
ALTER TABLE public.feed_ad_campaigns
  ADD CONSTRAINT feed_ad_campaigns_destination_type_check CHECK (
    destination_type IN ('trade_listing', 'community_post', 'store', 'internal_page', 'external_url')
  );

ALTER TABLE public.feed_ad_requests DROP CONSTRAINT IF EXISTS feed_ad_requests_destination_type_check;
ALTER TABLE public.feed_ad_requests
  ADD CONSTRAINT feed_ad_requests_destination_type_check CHECK (
    destination_type IN ('trade_listing', 'community_post', 'store', 'internal_page', 'external_url')
  );

COMMIT;

-- ============================================================================
-- Part 2 rollback (run BEFORE the part 1 block above if both are rolled back; roll back the web first).
-- Data notes (back up first):
--   * feed_ad_products.extend_max_days values are lost:
--       SELECT id, extend_max_days FROM public.feed_ad_products;
--   * Popup request delete marks are lost (those rows show again as not deleted):
--       SELECT id, deleted_at, deleted_by, delete_reason FROM public.platform_popup_owner_requests WHERE deleted_at IS NOT NULL;
--   * Promotion end_at changes made by admin_promotion_extend_free / admin_promotion_set_end are NOT reverted
--     (audit_logs action ad.promotion_extend_free / ad.promotion_period_update keep the before end_at).
-- ============================================================================

BEGIN;

-- Run supabase/rollback/20271201150000_ads_ledger_v4_rollback.sql first (the v4 ledger reads deleted_at).


DROP FUNCTION IF EXISTS public.admin_ad_undelete_extra(text, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.admin_ad_delete_extra(text, uuid, uuid, text, boolean);
DROP FUNCTION IF EXISTS public.admin_promotion_set_end(uuid, uuid, timestamptz, text);
DROP FUNCTION IF EXISTS public.admin_promotion_extend_free(uuid, uuid, integer, text);
DROP FUNCTION IF EXISTS public.admin_promotion_extend_cap(uuid);

DROP INDEX IF EXISTS public.platform_popup_owner_requests_deleted_at_idx;
ALTER TABLE public.platform_popup_owner_requests
  DROP COLUMN IF EXISTS deleted_at,
  DROP COLUMN IF EXISTS deleted_by,
  DROP COLUMN IF EXISTS delete_reason;

ALTER TABLE public.feed_ad_products DROP CONSTRAINT IF EXISTS feed_ad_products_extend_max_days_check;
ALTER TABLE public.feed_ad_products DROP COLUMN IF EXISTS extend_max_days;

COMMIT;
