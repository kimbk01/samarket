-- Rollback for 20271201170000_feed_ad_wide_anchor.sql
-- Web keeps working without the column (anchor falls back to center).

alter table public.feed_ad_creatives drop constraint if exists feed_ad_creatives_image_wide_anchor_check;
alter table public.feed_ad_request_creatives drop constraint if exists feed_ad_request_creatives_image_wide_anchor_check;
alter table public.feed_ad_creatives drop column if exists image_wide_anchor;
alter table public.feed_ad_request_creatives drop column if exists image_wide_anchor;
