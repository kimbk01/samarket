-- DIPICK 어드민 최종 감사 (2026-12-02) C-9 · C-7 — 요약 숫자를 한 번에 세는 읽기 전용 함수 2개.
-- Design: docs/audit/dipick-admin-final-audit-2026-12-02.md §C-7 · §C-9.
--
-- New functions only. Read-only (no writes). service_role only
-- (same grant pattern as admin_store_order_buyers_page, 20271202230000).
-- TS callers fall back to the previous separate count queries when a function is missing (42883 / PGRST202).

-- 1) 배달 경고 화면 요약 (GET /api/admin/delivery-operation-alerts) — 예전 count 4번 + 평균용 행 조회 1번과 같은 조건.
--    mine_open        = 나에게 배정 · open/acknowledged
--    unassigned_open  = 미배정 · open/acknowledged
--    escalated_active = escalation_count > 0 · open/acknowledged/muted
--    today_resolved_mine = 내가 해결 · resolved · resolved_at >= p_today_start (마닐라 자정)
--    avg_handle_minutes_today_mine = 위 해결 건의 (resolved_at - first_triggered_at) 평균 분(반올림), 없으면 null
CREATE OR REPLACE FUNCTION public.admin_delivery_alert_summary(
  p_admin uuid,
  p_today_start timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'mine_open', count(*) FILTER (
      WHERE e.assigned_admin_id = p_admin AND e.event_status IN ('open', 'acknowledged')),
    'unassigned_open', count(*) FILTER (
      WHERE e.assigned_admin_id IS NULL AND e.event_status IN ('open', 'acknowledged')),
    'escalated_active', count(*) FILTER (
      WHERE e.escalation_count > 0 AND e.event_status IN ('open', 'acknowledged', 'muted')),
    'today_resolved_mine', count(*) FILTER (
      WHERE e.resolved_by = p_admin AND e.event_status = 'resolved' AND e.resolved_at >= p_today_start),
    'avg_handle_minutes_today_mine', round(avg(extract(epoch FROM (e.resolved_at - e.first_triggered_at)) / 60.0) FILTER (
      WHERE e.resolved_by = p_admin AND e.event_status = 'resolved' AND e.resolved_at >= p_today_start
        AND e.first_triggered_at IS NOT NULL AND e.resolved_at >= e.first_triggered_at))
  )
  FROM public.delivery_operation_alert_events e
  WHERE e.event_status IN ('open', 'acknowledged', 'muted')
     OR (e.event_status = 'resolved' AND e.resolved_at >= p_today_start);
$$;

REVOKE ALL ON FUNCTION public.admin_delivery_alert_summary(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delivery_alert_summary(uuid, timestamptz) TO service_role;

-- 2) DIPICK 대시보드 주문·자동 조치 숫자 (lib/admin/metrics/load-delivery-metrics.ts) — 예전 count 12번과 같은 조건.
--    전 매장(실매장 거름 없음) · 활성 기간 = p_active_from 이후 생성 (최근 7일, 마닐라).
CREATE OR REPLACE FUNCTION public.admin_delivery_order_metric_counts(
  p_today_start timestamptz,
  p_today_end_ex timestamptz,
  p_active_from timestamptz,
  p_in_progress text[],
  p_attention_excluded text[]
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH o AS (
    SELECT
      count(*) FILTER (WHERE so.created_at >= p_today_start AND so.created_at < p_today_end_ex) AS orders_today,
      count(*) FILTER (WHERE so.order_status = ANY (p_in_progress) AND so.created_at >= p_active_from) AS in_progress,
      count(*) FILTER (WHERE so.order_status = 'delivering' AND so.created_at >= p_active_from) AS delivering,
      count(*) FILTER (WHERE so.order_status = 'cancel_requested' AND so.created_at >= p_active_from) AS cancel_requested,
      count(*) FILTER (WHERE so.order_status = 'refund_requested' AND so.created_at >= p_active_from) AS refund_requested,
      count(*) FILTER (WHERE so.needs_admin_attention IS TRUE AND NOT (so.order_status = ANY (p_attention_excluded))
                         AND so.created_at >= p_active_from) AS attention_recent,
      count(*) FILTER (WHERE so.order_status = ANY (p_in_progress) AND so.created_at < p_active_from) AS stale_in_progress,
      count(*) FILTER (WHERE so.needs_admin_attention IS TRUE AND NOT (so.order_status = ANY (p_attention_excluded))
                         AND so.created_at < p_active_from) AS stale_attention,
      count(*) FILTER (WHERE so.order_status = 'cancel_requested' AND so.created_at < p_active_from) AS stale_cancel_requested,
      count(*) FILTER (WHERE so.order_status = 'refund_requested' AND so.created_at < p_active_from) AS stale_refund_requested
    FROM public.store_orders so
  ),
  a AS (
    SELECT
      count(*) FILTER (WHERE x.action_status = 'failed') AS auto_failed,
      count(*) FILTER (WHERE x.action_status = 'pending_approval') AS auto_pending
    FROM public.delivery_operation_alert_actions x
    WHERE x.action_status IN ('failed', 'pending_approval')
  )
  SELECT jsonb_build_object(
    'orders_today', o.orders_today,
    'in_progress', o.in_progress,
    'delivering', o.delivering,
    'cancel_requested', o.cancel_requested,
    'refund_requested', o.refund_requested,
    'attention_recent', o.attention_recent,
    'stale_in_progress', o.stale_in_progress,
    'stale_attention', o.stale_attention,
    'stale_cancel_requested', o.stale_cancel_requested,
    'stale_refund_requested', o.stale_refund_requested,
    'auto_failed', a.auto_failed,
    'auto_pending', a.auto_pending
  )
  FROM o, a;
$$;

REVOKE ALL ON FUNCTION public.admin_delivery_order_metric_counts(timestamptz, timestamptz, timestamptz, text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delivery_order_metric_counts(timestamptz, timestamptz, timestamptz, text[], text[]) TO service_role;
