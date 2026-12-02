-- Rollback for 20271203120000_dipick_final_alert_summary.sql
-- Callers fall back to the previous separate count queries when the functions are missing — no writes involved.
DROP FUNCTION IF EXISTS public.admin_delivery_alert_summary(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.admin_delivery_order_metric_counts(timestamptz, timestamptz, timestamptz, text[], text[]);
