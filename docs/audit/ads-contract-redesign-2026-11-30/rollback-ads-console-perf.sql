-- Rollback for supabase/migrations/20271201130000_ads_console_perf.sql
-- The web falls back to admin_ads_ledger_rows / ad_advertiser_is_restricted when the new functions are missing,
-- so dropping them does not break the console or the purchase gate.
DROP FUNCTION IF EXISTS public.admin_ads_ledger_row(text, uuid, uuid[], text, timestamptz);
DROP FUNCTION IF EXISTS public.ad_advertiser_any_restricted(text[], uuid[]);
DROP INDEX IF EXISTS public.point_ledger_ad_created_id_idx;
DROP INDEX IF EXISTS public.business_cash_ledger_ad_created_id_idx;
