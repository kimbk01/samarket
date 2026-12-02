-- Rollback for 20271202120100_feed_ad_request_hold_atomic.sql
BEGIN;
DROP FUNCTION IF EXISTS public.member_feed_ad_request_hold(uuid, uuid, integer, text);
DROP INDEX IF EXISTS public.feed_ad_requests_one_pending_per_user_uidx;
COMMIT;
