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
