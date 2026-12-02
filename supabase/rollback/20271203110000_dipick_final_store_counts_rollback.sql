-- Rollback for 20271203110000_dipick_final_store_counts.sql
-- Callers fall back to the previous separate count queries / product rows when the functions are missing — no writes involved.
DROP FUNCTION IF EXISTS public.admin_store_approval_status_counts(text, uuid[], text, uuid, uuid, boolean);
DROP FUNCTION IF EXISTS public.admin_store_menu_stats(uuid[]);
