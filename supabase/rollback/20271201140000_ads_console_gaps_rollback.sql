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
