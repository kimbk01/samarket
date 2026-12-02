-- Rollback for 20271202230000_admin_store_order_buyers_page.sql
-- The 「주문 고객」 API returns 503 (rpc_missing) when the function is missing — no fallback writes.
DROP FUNCTION IF EXISTS public.admin_store_order_buyers_page(timestamptz, timestamptz, timestamptz, text, text, integer, integer);
