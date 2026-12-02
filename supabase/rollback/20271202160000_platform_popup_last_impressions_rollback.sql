-- Rollback for 20271202160000_platform_popup_last_impressions.sql
-- The app falls back to the per-campaign reads when the function is missing (PGRST202 / 42883).
DROP FUNCTION IF EXISTS public.platform_popup_last_impressions(uuid[], uuid, text);
