-- 주문 고객 (DIPICK 어드민 감사 v2 주문-4 · Owner 「남은 결함 진행」 2026-12-02)
-- 어드민 「주문 고객」 화면(/admin/stores/orders/buyers) — 주문한 고객 목록, 서버 페이지.
-- Design: docs/audit/dipick-admin-audit-v2-2026-12-02.md §3-2 주문-4 · mockup sheet 7.
--
-- New function only. Read-only (no order / payment / settlement writes). service_role only
-- (same grant pattern as admin_store_order_ops_page, 20270513120000).
--
-- Rules
-- * listed buyer = has ≥ 1 order created in [p_from, p_to) (null = no bound), order created_at <= p_as_of
-- * order_count · paid_amount · cancelled_count · refunded_count · review_count = orders in that period
-- * paid_amount = sum(payment_amount) of those orders, excluding current status cancelled / refunded
-- * cancelled / refunded = current order status (same basis as the order list summary ①)
-- * first_order_at / last_order_at = the buyer's first / latest order overall (up to p_as_of)
-- * tabs: all · recent_7d (latest order within 7 days of p_as_of) · cancel_refund (cancelled or refunded ≥ 1)
-- * search p_q: nickname · username · DIBAY ID · test display name / username (partial), or user id prefix
-- * order: latest order desc, buyer id desc

CREATE OR REPLACE FUNCTION public.admin_store_order_buyers_page(
  p_as_of timestamptz,
  p_from timestamptz,
  p_to timestamptz,
  p_q text,
  p_tab text,
  p_limit integer,
  p_offset integer
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH params AS (
    SELECT coalesce(p_as_of, now()) AS as_of,
           nullif(btrim(coalesce(p_q, '')), '') AS q,
           coalesce(nullif(btrim(coalesce(p_tab, '')), ''), 'all') AS tab,
           LEAST(100, GREATEST(1, coalesce(p_limit, 50))) AS lim,
           GREATEST(0, coalesce(p_offset, 0)) AS off
  ),
  period_orders AS (
    SELECT o.id, o.buyer_user_id, o.order_status, o.payment_amount, o.created_at
      FROM public.store_orders o
     CROSS JOIN params pr
     WHERE o.buyer_user_id IS NOT NULL
       AND o.created_at <= pr.as_of
       AND (p_from IS NULL OR o.created_at >= p_from)
       AND (p_to IS NULL OR o.created_at < p_to)
  ),
  buyers AS (
    SELECT po.buyer_user_id,
           count(*) AS order_count,
           coalesce(sum(po.payment_amount) FILTER (WHERE po.order_status NOT IN ('cancelled', 'refunded')), 0) AS paid_amount,
           count(*) FILTER (WHERE po.order_status = 'cancelled') AS cancelled_count,
           count(*) FILTER (WHERE po.order_status = 'refunded') AS refunded_count
      FROM period_orders po
     GROUP BY po.buyer_user_id
  ),
  searched AS (
    SELECT b.*,
           lt.first_order_at,
           lt.last_order_at,
           public.admin_store_orders_buyer_label(
             t.display_name, coalesce(p.nickname, t.username), coalesce(p.username, t.username), b.buyer_user_id
           ) AS buyer_label,
           coalesce(p.username, t.username) AS username
      FROM buyers b
     CROSS JOIN params pr
      LEFT JOIN public.profiles p ON p.id = b.buyer_user_id
      LEFT JOIN public.test_users t ON t.id = b.buyer_user_id
      LEFT JOIN LATERAL (
        SELECT min(o2.created_at) AS first_order_at, max(o2.created_at) AS last_order_at
          FROM public.store_orders o2
         WHERE o2.buyer_user_id = b.buyer_user_id
           AND o2.created_at <= pr.as_of
      ) lt ON true
     WHERE pr.q IS NULL
        OR b.buyer_user_id::text ILIKE pr.q || '%'
        OR p.nickname ILIKE '%' || pr.q || '%'
        OR p.username ILIKE '%' || pr.q || '%'
        OR p.dibay_id ILIKE '%' || pr.q || '%'
        OR t.display_name ILIKE '%' || pr.q || '%'
        OR t.username ILIKE '%' || pr.q || '%'
  ),
  tabbed AS (
    SELECT s.*
      FROM searched s
     CROSS JOIN params pr
     WHERE pr.tab = 'all'
        OR (pr.tab = 'recent_7d' AND s.last_order_at >= pr.as_of - interval '7 days')
        OR (pr.tab = 'cancel_refund' AND s.cancelled_count + s.refunded_count > 0)
  ),
  page AS (
    SELECT tb.*
      FROM tabbed tb
     ORDER BY tb.last_order_at DESC NULLS LAST, tb.buyer_user_id DESC
     LIMIT (SELECT lim FROM params)
    OFFSET (SELECT off FROM params)
  )
  SELECT jsonb_build_object(
    'as_of', (SELECT as_of FROM params),
    'total', (SELECT count(*) FROM tabbed),
    'tab_counts', jsonb_build_object(
      'all', (SELECT count(*) FROM searched),
      'recent_7d', (SELECT count(*) FROM searched s CROSS JOIN params pr WHERE s.last_order_at >= pr.as_of - interval '7 days'),
      'cancel_refund', (SELECT count(*) FROM searched s WHERE s.cancelled_count + s.refunded_count > 0)
    ),
    'rows', coalesce((
      SELECT jsonb_agg(r ORDER BY r.last_order_at DESC NULLS LAST, r.buyer_user_id DESC) FROM (
        SELECT pg.buyer_user_id,
               pg.buyer_label,
               pg.username,
               pg.first_order_at,
               pg.last_order_at,
               pg.order_count,
               pg.paid_amount,
               pg.cancelled_count,
               pg.refunded_count,
               (SELECT count(*)
                  FROM public.store_reviews rv
                 WHERE rv.buyer_user_id = pg.buyer_user_id
                   AND rv.order_id IN (SELECT po.id FROM period_orders po WHERE po.buyer_user_id = pg.buyer_user_id)
               ) AS review_count
          FROM page pg
      ) r
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.admin_store_order_buyers_page(timestamptz, timestamptz, timestamptz, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_store_order_buyers_page(timestamptz, timestamptz, timestamptz, text, text, integer, integer) TO service_role;
