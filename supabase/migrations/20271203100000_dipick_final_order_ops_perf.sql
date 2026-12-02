-- DIPICK 어드민 최종 감사 C-5 (2026-12-03 PHT) — 주문 목록·요약 DB 함수 병목 정리. 결과 모양은 그대로.
-- 근거: docs/audit/dipick-admin-final-audit-2026-12-02.md §6 C-5
--   이전 정의: 20270513120000_admin_store_order_ops.sql (뒤 마이그레이션에서 다시 정의한 곳 없음)
--   1) admin_store_order_ops_page: 계산값(상품권 장부·요청 정보)을 조건에 맞는 전체 주문이 아니라 화면에 나가는 줄에만.
--      주문 생성 기준 화면은 기간을 계산보다 먼저 건다. 취소·환불 기준 화면은 기준 시각 1개만 줄마다 읽는다.
--      「금액 불일치만」 거름은 켠 경우에만 줄마다 계산한다.
--   2) admin_store_order_ops_summary: 주문 현황은 기간을 먼저 걸고 그 주문만 계산(이전: 모든 주문 계산 뒤 기간).
--   3) admin_store_order_ops_summary_all: 요약 3종을 한 번에 (웹은 이 함수가 없으면 예전 3번 호출로 돌아간다 — 배포 순서 무관).
--   4) 색인: 주문번호·닉네임·아이디 부분 검색(trigram), 처리 필요 표시(부분 색인).
-- 쓰기 없음. service_role 만.
-- 되돌리기: supabase/rollback/20271203100000_dipick_final_order_ops_perf_rollback.sql

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE INDEX IF NOT EXISTS idx_store_orders_order_no_trgm
  ON public.store_orders USING gin (order_no extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_profiles_nickname_trgm
  ON public.profiles USING gin (nickname extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_profiles_username_trgm
  ON public.profiles USING gin (username extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_store_orders_needs_admin_attention
  ON public.store_orders (created_at DESC)
  WHERE needs_admin_attention;

CREATE OR REPLACE FUNCTION public.admin_store_order_ops_page(
  p_as_of timestamptz,
  p_from timestamptz,
  p_to timestamptz,
  p_basis text,
  p_scope_statuses text[],
  p_tab_groups jsonb,
  p_tab text,
  p_order_status text,
  p_store_id uuid,
  p_order_id uuid,
  p_buyer_user_id uuid,
  p_q text,
  p_fulfillment_type text,
  p_payment_status text,
  p_payment_method text,
  p_mismatch_only boolean,
  p_queue_closed_statuses text[],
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
           coalesce(nullif(btrim(coalesce(p_basis, '')), ''), 'created') AS basis,
           nullif(btrim(coalesce(p_q, '')), '') AS q,
           nullif(btrim(coalesce(p_order_status, '')), '') AS status_q,
           nullif(btrim(coalesce(p_fulfillment_type, '')), '') AS fulfillment_q,
           nullif(btrim(coalesce(p_payment_status, '')), '') AS payment_q,
           nullif(btrim(coalesce(p_payment_method, '')), '') AS method_q,
           CASE
             WHEN p_tab IS NULL OR p_tab_groups IS NULL OR NOT (p_tab_groups ? p_tab) THEN NULL
             ELSE ARRAY(SELECT jsonb_array_elements_text(p_tab_groups -> p_tab))
           END AS tab_statuses,
           LEAST(200, GREATEST(1, coalesce(p_limit, 50))) AS lim,
           GREATEST(0, coalesce(p_offset, 0)) AS off
  ),
  scoped AS (
    SELECT o.id, o.order_status, o.created_at, o.refunded_at, o.store_id, o.buyer_user_id, o.order_no,
           o.fulfillment_type, o.payment_status, o.buyer_payment_method
      FROM public.store_orders o
     CROSS JOIN params pr
     WHERE o.created_at <= pr.as_of
       -- 최종 감사 C-5: 주문 생성 기준 화면은 기간을 계산값보다 먼저 건다.
       AND (pr.basis <> 'created'
            OR ((p_from IS NULL OR o.created_at >= p_from) AND (p_to IS NULL OR o.created_at < p_to)))
       AND (p_scope_statuses IS NULL OR o.order_status = ANY (p_scope_statuses))
       -- 주문 액션 (운영 예외): same predicate as the Bell `orders_attention` COUNT.
       AND (p_queue_closed_statuses IS NULL
            OR (coalesce(o.needs_admin_attention, false) AND NOT (o.order_status = ANY (p_queue_closed_statuses))))
       AND (p_store_id IS NULL OR o.store_id = p_store_id)
       AND (p_order_id IS NULL OR o.id = p_order_id)
       AND (p_buyer_user_id IS NULL OR o.buyer_user_id = p_buyer_user_id)
       AND (pr.fulfillment_q IS NULL OR o.fulfillment_type = pr.fulfillment_q)
       AND (pr.payment_q IS NULL OR o.payment_status = pr.payment_q)
       AND (pr.method_q IS NULL
            OR (pr.method_q = 'none' AND nullif(btrim(coalesce(o.buyer_payment_method, '')), '') IS NULL)
            OR o.buyer_payment_method = pr.method_q)
       -- 통합 검색: 주문번호 · 매장명 · 구매자
       AND (pr.q IS NULL
            OR o.order_no ILIKE '%' || pr.q || '%'
            OR o.store_id IN (SELECT s.id FROM public.stores s WHERE s.store_name ILIKE '%' || pr.q || '%')
            OR o.buyer_user_id IN (
                 SELECT p.id FROM public.profiles p
                  WHERE p.nickname ILIKE '%' || pr.q || '%' OR p.username ILIKE '%' || pr.q || '%'
                 UNION
                 SELECT t.id FROM public.test_users t
                  WHERE t.display_name ILIKE '%' || pr.q || '%' OR t.username ILIKE '%' || pr.q || '%'))
  ),
  base AS (
    -- Basis time only (same values as admin_store_order_ops_facts). CASE evaluates one branch per row,
    -- so the created basis reads no other table.
    SELECT sc.*,
           CASE pr.basis
             WHEN 'cancel_requested' THEN coalesce(
               (SELECT max(c.created_at) FROM public.store_order_cancel_requests c WHERE c.order_id = sc.id), sc.created_at)
             WHEN 'cancelled' THEN coalesce(
               (SELECT max(e.created_at) FROM public.store_order_events e WHERE e.order_id = sc.id AND e.to_status = 'cancelled'),
               sc.created_at)
             WHEN 'refund_requested' THEN coalesce(
               (SELECT max(e.created_at) FROM public.store_order_events e WHERE e.order_id = sc.id AND e.to_status = 'refund_requested'),
               sc.created_at)
             WHEN 'refunded' THEN coalesce(
               sc.refunded_at,
               (SELECT max(e.created_at) FROM public.store_order_events e WHERE e.order_id = sc.id AND e.to_status = 'refunded'),
               sc.created_at)
             ELSE sc.created_at
           END AS basis_at
      FROM scoped sc
     CROSS JOIN params pr
  ),
  ranged AS (
    SELECT b.* FROM base b
     WHERE (p_from IS NULL OR b.basis_at >= p_from)
       AND (p_to IS NULL OR b.basis_at < p_to)
       -- 금액 불일치만: 이 거름을 켠 경우에만 줄마다 계산한다.
       AND (CASE WHEN coalesce(p_mismatch_only, false)
                 THEN coalesce((SELECT f.money_mismatch FROM public.admin_store_order_ops_facts(ARRAY[b.id]) f), false)
                 ELSE true
            END)
  ),
  filtered AS (
    SELECT r.* FROM ranged r
     CROSS JOIN params pr
     WHERE (pr.tab_statuses IS NULL OR r.order_status = ANY (pr.tab_statuses))
       AND (pr.status_q IS NULL OR r.order_status = pr.status_q)
  ),
  page AS (
    SELECT f.id, f.basis_at, f.created_at
      FROM filtered f
     ORDER BY f.basis_at DESC, f.id DESC
     LIMIT (SELECT lim FROM params)
    OFFSET (SELECT off FROM params)
  ),
  facts AS (
    -- 최종 감사 C-5: 화면에 나가는 줄만 계산한다(이전: 조건에 맞는 전체 주문).
    SELECT f.* FROM public.admin_store_order_ops_facts(ARRAY(SELECT id FROM page)) f
  )
  SELECT jsonb_build_object(
    'as_of', (SELECT as_of FROM params),
    'total', (SELECT count(*) FROM filtered),
    'tab_counts', (
      SELECT coalesce(jsonb_object_agg(g.key, (
               SELECT count(*) FROM ranged r
                WHERE r.order_status IN (SELECT jsonb_array_elements_text(g.value)))), '{}'::jsonb)
             || jsonb_build_object('all', (SELECT count(*) FROM ranged))
        FROM jsonb_each(coalesce(p_tab_groups, '{}'::jsonb)) g
    ),
    'rows', coalesce((
      SELECT jsonb_agg(r ORDER BY r.basis_at DESC, r.id DESC) FROM (
        SELECT o.id, o.order_no, o.store_id, s.store_name,
               o.buyer_user_id,
               public.admin_store_orders_buyer_label(
                 t.display_name, coalesce(p.nickname, t.username), coalesce(p.username, t.username), o.buyer_user_id
               ) AS buyer_label,
               o.fulfillment_type, o.order_status, o.payment_status, o.buyer_payment_method,
               o.total_amount, o.payment_amount, o.discount_amount,
               fa.gift_amount, fa.gift_reversed, fa.money_mismatch,
               o.created_at, pg.basis_at, o.sla_warning_level, o.sla_warning_reason,
               o.admin_locked, o.dispute_status, o.needs_admin_attention,
               d.delivery_status, d.rider_failure_reported_at,
               it.first_title, it.line_count, it.qty_total,
               ev.completed_at,
               fa.cancel_requested_at, fa.cancelled_at, fa.refund_requested_at, fa.refunded_at,
               cr.requested_role AS cancel_requested_role, cr.reason AS cancel_reason, cr.status AS cancel_request_status,
               cr.decided_at AS cancel_decided_at, cr.rejected_reason AS cancel_rejected_reason,
               rr.actor_role AS refund_requested_role, rr.message AS refund_reason,
               dec.actor_role AS decided_role,
               ob.id AS commission_obligation_id,
               CASE WHEN ob.id IS NULL THEN NULL
                    ELSE public.store_commission_row_state(ob.adjustment_status, ob.fee_outstanding_minor, ob.status)
               END AS commission_state
          FROM page pg
          JOIN public.store_orders o ON o.id = pg.id
          JOIN facts fa ON fa.order_id = o.id
          LEFT JOIN public.stores s ON s.id = o.store_id
          LEFT JOIN public.profiles p ON p.id = o.buyer_user_id
          LEFT JOIN public.test_users t ON t.id = o.buyer_user_id
          LEFT JOIN public.store_order_deliveries d ON d.order_id = o.id
          LEFT JOIN public.store_sale_fee_obligations ob ON ob.order_id = o.id
          LEFT JOIN LATERAL (
            SELECT (array_agg(i.product_title_snapshot ORDER BY i.subtotal DESC, i.product_title_snapshot))[1] AS first_title,
                   count(*) AS line_count,
                   coalesce(sum(i.qty), 0) AS qty_total
              FROM public.store_order_items i
             WHERE i.order_id = o.id
          ) it ON true
          LEFT JOIN LATERAL (
            SELECT max(e.created_at) AS completed_at
              FROM public.store_order_events e
             WHERE e.order_id = o.id AND e.event_type = 'order_completed'
          ) ev ON true
          LEFT JOIN LATERAL (
            SELECT c.requested_role, c.reason, c.status,
                   coalesce(c.approved_at, c.rejected_at) AS decided_at, c.rejected_reason
              FROM public.store_order_cancel_requests c
             WHERE c.order_id = o.id
             ORDER BY c.created_at DESC
             LIMIT 1
          ) cr ON true
          LEFT JOIN LATERAL (
            SELECT e.actor_role, e.message
              FROM public.store_order_events e
             WHERE e.order_id = o.id AND e.to_status = 'refund_requested'
             ORDER BY e.created_at DESC
             LIMIT 1
          ) rr ON true
          LEFT JOIN LATERAL (
            -- Who closed the request (order moved out of cancel_requested / refund_requested).
            SELECT e.actor_role
              FROM public.store_order_events e
             WHERE e.order_id = o.id AND e.from_status IN ('cancel_requested', 'refund_requested')
             ORDER BY e.created_at DESC
             LIMIT 1
          ) dec ON true
      ) r
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.admin_store_order_ops_page(timestamptz, timestamptz, timestamptz, text, text[], jsonb, text, text, uuid, uuid, uuid, text, text, text, text, boolean, text[], integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_store_order_ops_page(timestamptz, timestamptz, timestamptz, text, text[], jsonb, text, text, uuid, uuid, uuid, text, text, text, text, boolean, text[], integer, integer) TO service_role;


CREATE OR REPLACE FUNCTION public.admin_store_order_ops_summary(
  p_scope text,
  p_from timestamptz,
  p_to timestamptz,
  p_store_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_out jsonb;
BEGIN
  IF coalesce(p_scope, 'orders') NOT IN ('cancel', 'refund') THEN
    -- 주문 목록 현황: 기간(주문 생성)을 먼저 걸고, 그 주문만 계산한다 (최종 감사 C-5).
    WITH in_created AS (
      SELECT o.*
        FROM public.store_orders o
       WHERE (p_store_id IS NULL OR o.store_id = p_store_id)
         AND (p_from IS NULL OR o.created_at >= p_from)
         AND (p_to IS NULL OR o.created_at < p_to)
    ),
    mm AS (
      SELECT count(*) FILTER (WHERE fa.money_mismatch) AS n
        FROM public.admin_store_order_ops_facts(ARRAY(SELECT id FROM in_created)) fa
    ),
    fee AS (
      SELECT count(*) AS n,
             coalesce(sum(ob.confirmed_revenue_php), 0) AS base_php,
             coalesce(sum(coalesce(ob.original_fee_due_minor, ob.fee_due_minor + coalesce(a.approved_minor, 0))), 0) AS fee_minor,
             count(*) FILTER (WHERE ob.adjustment_status = 'review_required') AS review_n
        FROM in_created ic
        JOIN public.store_sale_fee_obligations ob ON ob.order_id = ic.id
        LEFT JOIN public.store_commission_adjustments a ON a.obligation_id = ob.id
    )
    SELECT jsonb_build_object(
      'scope', 'orders',
      'basis', 'created',
      'all', (SELECT jsonb_build_object('count', count(*), 'order_amount', coalesce(sum(total_amount), 0), 'paid', coalesce(sum(payment_amount), 0)) FROM in_created),
      'in_progress', (SELECT jsonb_build_object('count', count(*), 'order_amount', coalesce(sum(total_amount), 0))
                        FROM in_created WHERE order_status IN ('pending', 'accepted', 'preparing', 'ready_for_pickup', 'delivering', 'arrived')),
      'completed', (SELECT jsonb_build_object('count', count(*), 'order_amount', coalesce(sum(total_amount), 0), 'paid', coalesce(sum(payment_amount), 0))
                      FROM in_created WHERE order_status = 'completed'),
      'cancelled', (SELECT jsonb_build_object('count', count(*), 'paid', coalesce(sum(payment_amount), 0)) FROM in_created WHERE order_status = 'cancelled'),
      'cancel_requested', (SELECT jsonb_build_object('count', count(*), 'paid', coalesce(sum(payment_amount), 0)) FROM in_created WHERE order_status = 'cancel_requested'),
      'refund_requested', (SELECT jsonb_build_object('count', count(*), 'paid', coalesce(sum(payment_amount), 0)) FROM in_created WHERE order_status = 'refund_requested'),
      'refunded', (SELECT jsonb_build_object('count', count(*), 'paid', coalesce(sum(payment_amount), 0)) FROM in_created WHERE order_status = 'refunded'),
      'commission', (SELECT jsonb_build_object('count', n, 'base_php', base_php, 'fee_minor', fee_minor, 'review_count', review_n) FROM fee),
      'mismatch', (SELECT n FROM mm))
      INTO v_out;
    RETURN v_out;
  END IF;

  IF p_scope = 'cancel' THEN
    -- 취소 요약: 취소 요청·취소 주문만 계산한다 (기준 시각이 요청·처리 시각이라 기간은 계산 뒤에 건다).
    WITH f AS (
      SELECT o.id, o.order_status, o.created_at, o.payment_amount, fa.cancel_requested_at, fa.cancelled_at
        FROM public.store_orders o
        JOIN LATERAL (
          SELECT (SELECT max(c.created_at) FROM public.store_order_cancel_requests c WHERE c.order_id = o.id) AS cancel_requested_at,
                 (SELECT max(e.created_at) FROM public.store_order_events e WHERE e.order_id = o.id AND e.to_status = 'cancelled') AS cancelled_at
        ) fa ON true
       WHERE (p_store_id IS NULL OR o.store_id = p_store_id)
         AND o.order_status IN ('cancel_requested', 'cancelled')
    )
    SELECT jsonb_build_object(
      'scope', 'cancel',
      'pending', (SELECT jsonb_build_object('basis', 'cancel_requested', 'count', count(*), 'paid', coalesce(sum(payment_amount), 0),
                                            'oldest_at', min(coalesce(cancel_requested_at, created_at)))
                    FROM f WHERE order_status = 'cancel_requested'
                     AND (p_from IS NULL OR coalesce(cancel_requested_at, created_at) >= p_from)
                     AND (p_to IS NULL OR coalesce(cancel_requested_at, created_at) < p_to)),
      'done', (SELECT jsonb_build_object('basis', 'cancelled', 'count', count(*), 'paid', coalesce(sum(payment_amount), 0))
                 FROM f WHERE order_status = 'cancelled'
                  AND (p_from IS NULL OR coalesce(cancelled_at, created_at) >= p_from)
                  AND (p_to IS NULL OR coalesce(cancelled_at, created_at) < p_to)))
      INTO v_out;
    RETURN v_out;
  END IF;

  -- 환불 요약: 환불 요청·환불 주문만 계산한다.
  WITH so AS (
    SELECT o.id, o.order_status, o.created_at, o.payment_amount
      FROM public.store_orders o
     WHERE (p_store_id IS NULL OR o.store_id = p_store_id)
       AND o.order_status IN ('refund_requested', 'refunded')
  ),
  f AS (
    SELECT so.*, fa.gift_reversed, fa.refund_requested_at, fa.refunded_at AS refunded_basis_at
      FROM so
      JOIN public.admin_store_order_ops_facts(ARRAY(SELECT id FROM so)) fa ON fa.order_id = so.id
  )
  SELECT jsonb_build_object(
    'scope', 'refund',
    'pending', (SELECT jsonb_build_object('basis', 'refund_requested', 'count', count(*), 'paid', coalesce(sum(payment_amount), 0),
                                          'oldest_at', min(coalesce(refund_requested_at, created_at)))
                  FROM f WHERE order_status = 'refund_requested'
                   AND (p_from IS NULL OR coalesce(refund_requested_at, created_at) >= p_from)
                   AND (p_to IS NULL OR coalesce(refund_requested_at, created_at) < p_to)),
    'done', (SELECT jsonb_build_object('basis', 'refunded', 'count', count(*), 'paid', coalesce(sum(payment_amount), 0),
                                       'gift_reversed', count(*) FILTER (WHERE gift_reversed))
               FROM f WHERE order_status = 'refunded'
                AND (p_from IS NULL OR coalesce(refunded_basis_at, created_at) >= p_from)
                AND (p_to IS NULL OR coalesce(refunded_basis_at, created_at) < p_to)),
    'commission_review', (SELECT count(*) FROM f JOIN public.store_sale_fee_obligations ob ON ob.order_id = f.id
                           WHERE ob.adjustment_status = 'review_required'))
    INTO v_out;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_store_order_ops_summary(text, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_store_order_ops_summary(text, timestamptz, timestamptz, uuid) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 주문 목록 화면 요약 3종(주문·취소·환불)을 요청 1번으로. 결과 = { orders, cancel, refund } (각 값은 위 함수와 같은 모양).
-- ═══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.admin_store_order_ops_summary_all(
  p_from timestamptz,
  p_to timestamptz,
  p_store_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'orders', public.admin_store_order_ops_summary('orders', p_from, p_to, p_store_id),
    'cancel', public.admin_store_order_ops_summary('cancel', p_from, p_to, p_store_id),
    'refund', public.admin_store_order_ops_summary('refund', p_from, p_to, p_store_id)
  );
$$;

REVOKE ALL ON FUNCTION public.admin_store_order_ops_summary_all(timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_store_order_ops_summary_all(timestamptz, timestamptz, uuid) TO service_role;
