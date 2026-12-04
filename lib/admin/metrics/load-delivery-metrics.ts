/**
 * 배달 지표 값 로더 (서버 전용) — `delivery-metrics.ts` 정의를 실제 값으로 채운다.
 * 관리자 읽기 전용 집계만 수행한다 (고객 hot-path 쿼리 없음). 실패 = null (「확인 불가」).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAdminActionQueueCounts, restrictAdminQueueResultsToScope, type AdminActionQueuePermissionScope } from "@/lib/admin/admin-action-queue";
import { readThroughAdminBellCountCache } from "@/lib/admin/admin-bell-count-cache";
import { isMissingRpcError } from "@/lib/admin/is-missing-rpc-error";
import { loadAdminBusinessListOps } from "@/lib/admin-business/load-admin-business-list";
import { adminDomainCountExact } from "@/lib/admin/domain-dashboard/count-exact";
import { manilaTodayRangeUtc } from "@/lib/admin/metrics/manila-period";
import { ADMIN_STORE_ORDERS_TAB_STATUSES } from "@/lib/admin/store-orders/admin-store-orders-contract";
import { resolveAdminOrderOpsPeriod } from "@/lib/admin/store-orders/admin-store-order-ops-contract";
import { STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES } from "@/lib/admin/admin-ops-actionable-status";
import {
  DELIVERY_METRIC_DEFINITIONS,
  deliveryStaleMetricHref,
  resolveDeliveryDirectMetric,
  resolveDeliveryQueueMetric,
  type DeliveryMetricId,
  type DeliveryMetricValue,
} from "@/lib/admin/metrics/delivery-metrics";
import { internalErrorCode } from "@/lib/security/internal-error-code";

export type DeliveryMetricsSnapshot = {
  values: ReadonlyMap<DeliveryMetricId, DeliveryMetricValue>;
  sectionErrors: string[];
  /** 지금 적용 중인 수수료 무료·감면 중 가장 먼저 끝나는 시각 (UTC ISO) — 없으면 null */
  feeReliefActiveNearestEndIso: string | null;
};

/** 권한 거름 없음 = 전체 범주 — 종 숫자 캐시의 최고관리자 칸과 같은 값 (감사 C-7) */
const FULL_QUEUE_SCOPE: AdminActionQueuePermissionScope = { isSuperAdmin: true, permissions: [] };

const DIRECT_COUNT_KEYS = [
  "orders_today",
  "in_progress",
  "delivering",
  "cancel_requested",
  "refund_requested",
  "auto_failed",
  "auto_pending",
  "attention_recent",
  "stale_in_progress",
  "stale_attention",
  "stale_cancel_requested",
  "stale_refund_requested",
] as const;

function rpcCount(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param viewerScope 보는 관리자 범위 — 처리 대기 칸은 공유 캐시(전체 범위)를 이 범위로 걸러 숫자를 만든다
 *   (종·소리와 같은 판정 · 병합 전 재감사 2026-12-04 결함 4). 생략 = 전체(내부 집계용).
 */
export async function loadDeliveryMetrics(
  sb: SupabaseClient,
  now: Date = new Date(),
  viewerScope: AdminActionQueuePermissionScope = FULL_QUEUE_SCOPE
): Promise<DeliveryMetricsSnapshot> {
  const sectionErrors: string[] = [];
  const sbAny = sb as any;
  const today = manilaTodayRangeUtc(now);
  // 활성 기간 = 최근 7일(마닐라) — 주문 목록 `period=last_7_days` 와 같은 경계.
  const activeFrom = String(resolveAdminOrderOpsPeriod("last_7_days", null, null, now).fromIso);
  const IN_PROGRESS = [...ADMIN_STORE_ORDERS_TAB_STATUSES.in_progress];
  const orders = () => sbAny.from("store_orders").select("id", { count: "exact", head: true });
  const count = (f: (q: any) => any) => adminDomainCountExact(() => f(orders()));
  // 처리 필요 주문(운영 예외) — 주문 목록 RPC 와 같은 조건: 관리자 확인 표시 + 종결 상태 제외
  const attentionOpen = (q: any) =>
    q
      .eq("needs_admin_attention", true)
      .not("order_status", "in", `(${STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES.join(",")})`);

  /**
   * 감사 C-7 — 주문·자동 조치 숫자 12개를 DB 함수 1번으로 (`admin_delivery_order_metric_counts`, 같은 조건).
   * 함수가 아직 없으면(42883·PGRST202) 예전 count 12번으로 대체한다. 그 밖의 실패 = 전부 null(「확인 불가」).
   */
  const loadDirectCounts = async (): Promise<(number | null)[]> => {
    const rpc = await sbAny
      .rpc("admin_delivery_order_metric_counts", {
        p_today_start: today.fromIso,
        p_today_end_ex: today.toIso,
        p_active_from: activeFrom,
        p_in_progress: IN_PROGRESS,
        p_attention_excluded: [...STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES],
      })
      .then(
        (r: { data: unknown; error: { message?: string; code?: string } | null }) => r,
        (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : "error" } })
      );
    if (!rpc.error && rpc.data && typeof rpc.data === "object") {
      const d = rpc.data as Record<string, unknown>;
      return DIRECT_COUNT_KEYS.map((k) => rpcCount(d[k]));
    }
    if (rpc.error && !isMissingRpcError(rpc.error)) {
      sectionErrors.push(`order_counts:${internalErrorCode("load_failed", "[delivery-metrics] order_counts", rpc.error)}`);
      return DIRECT_COUNT_KEYS.map(() => null);
    }
    return Promise.all([
      count((q) => q.gte("created_at", today.fromIso).lt("created_at", today.toIso)),
      count((q) => q.in("order_status", IN_PROGRESS).gte("created_at", activeFrom)),
      count((q) => q.eq("order_status", "delivering").gte("created_at", activeFrom)),
      count((q) => q.eq("order_status", "cancel_requested").gte("created_at", activeFrom)),
      count((q) => q.eq("order_status", "refund_requested").gte("created_at", activeFrom)),
      adminDomainCountExact(() =>
        sbAny
          .from("delivery_operation_alert_actions")
          .select("id", { count: "exact", head: true })
          .eq("action_status", "failed")
      ),
      adminDomainCountExact(() =>
        sbAny
          .from("delivery_operation_alert_actions")
          .select("id", { count: "exact", head: true })
          .eq("action_status", "pending_approval")
      ),
      count((q) => attentionOpen(q).gte("created_at", activeFrom)),
      // 운영 위험 — 활성 기간 이전 생성, 아직 종결되지 않음 (현재 처리 업무로 세지 않는다)
      count((q) => q.in("order_status", IN_PROGRESS).lt("created_at", activeFrom)),
      count((q) => attentionOpen(q).lt("created_at", activeFrom)),
      count((q) => q.eq("order_status", "cancel_requested").lt("created_at", activeFrom)),
      count((q) => q.eq("order_status", "refund_requested").lt("created_at", activeFrom)),
    ]);
  };

  const nowIso = now.toISOString();
  const [listRes, queueRes, direct, reliefRes] = await Promise.all([
    loadAdminBusinessListOps(sb, { page: 1, pageSize: 1 }).catch((e: unknown) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : "error",
    })),
    // 감사 C-7 — 종 숫자 캐시(메모리 15초·공유 30초) 재사용, 집계 못 한 칸이 있으면 공유하지 않는다
    readThroughAdminBellCountCache(
      FULL_QUEUE_SCOPE,
      () => loadAdminActionQueueCounts({ storesSb: sbAny, notesSb: sbAny, permissionScope: FULL_QUEUE_SCOPE }),
      { shareable: (c) => c.total_complete && c.unavailable.length === 0 }
    ).catch((e: unknown) => {
      sectionErrors.push(`action_queue:${internalErrorCode("load_failed", "[delivery-metrics] action_queue", e)}`);
      return null;
    }),
    loadDirectCounts(),
    sbAny
      .from("store_fee_reliefs")
      .select("ends_at", { count: "exact" })
      .is("cancelled_at", null)
      .lte("starts_at", nowIso)
      .gt("ends_at", nowIso)
      .order("ends_at", { ascending: true })
      .limit(1)
      .then(
        (r: { data: { ends_at: string }[] | null; count: number | null; error: { message?: string } | null }) => r,
        (e: unknown) => ({ data: null, count: null, error: { message: e instanceof Error ? e.message : "error" } })
      ),
  ]);

  const queueCategories = queueRes?.categories ? restrictAdminQueueResultsToScope(queueRes.categories, viewerScope) : null;
  const kpi = "ok" in listRes && listRes.ok ? listRes.kpi : null;
  if (!kpi) {
    sectionErrors.push(
      `business_ops_kpi:${"error" in listRes ? internalErrorCode("load_failed", "[delivery-metrics] business_ops_kpi", listRes.error) : "unavailable"}`
    );
  }

  const [
    ordersToday,
    inProgress,
    delivering,
    cancelReq,
    refundReq,
    autoFailed,
    autoPending,
    attentionRecent,
    staleInProgress,
    staleAttention,
    staleCancel,
    staleRefund,
  ] = direct;
  if (reliefRes.error) sectionErrors.push(`fee_reliefs:${internalErrorCode("load_failed", "[load-delivery-metrics]", reliefRes.error)}`);
  // 개수 = 정확한 건수(잘림 없음), 가장 먼저 끝나는 1행만 받는다
  const reliefCount = reliefRes.error ? null : (reliefRes.count ?? (reliefRes.data ?? []).length);
  const reliefNearestEnd = reliefRes.error ? null : (reliefRes.data?.[0]?.ends_at ?? null);
  const directValues: Partial<Record<DeliveryMetricId, number | null>> = {
    // DIPICK 어드민 감사 v2 매장-1: 실매장 기준(`operational` = 샘플 아님 + 노출 중). 뺀 매장 수는 따로 한 줄.
    "delivery.stores_by_state.total": kpi?.operational.totalStores ?? null,
    "delivery.stores_by_state.open": kpi?.operational.openNow ?? null,
    "delivery.stores_by_state.closed": kpi?.operational.closedNow ?? null,
    "delivery.stores_by_state.restricted": kpi?.operational.restricted ?? null,
    "delivery.stores_by_state.excluded_sample": kpi?.excluded.sampleVisible ?? null,
    "delivery.stores_by_state.excluded_hidden": kpi?.excluded.hidden ?? null,
    "delivery.fee_reliefs_active": reliefCount,
    "delivery.orders_new_today": ordersToday,
    "delivery.orders_in_progress": inProgress,
    "delivery.orders_delivering": delivering,
    "delivery.cancel_refund_requests.cancel": cancelReq,
    "delivery.cancel_refund_requests.refund": refundReq,
    "delivery.auto_actions_failed": autoFailed,
    "delivery.auto_actions_pending_approval": autoPending,
    "delivery.orders_attention_recent": attentionRecent,
    "delivery.orders_stale_in_progress": staleInProgress,
    "delivery.orders_stale_attention": staleAttention,
    "delivery.orders_stale_cancel_requested": staleCancel,
    "delivery.orders_stale_refund_requested": staleRefund,
  };

  const values = new Map<DeliveryMetricId, DeliveryMetricValue>();
  for (const def of DELIVERY_METRIC_DEFINITIONS) {
    values.set(
      def.id,
      def.source.kind === "queue"
        ? resolveDeliveryQueueMetric(def, queueCategories)
        : resolveDeliveryDirectMetric(
            def,
            directValues[def.id],
            def.period === "stale" ? deliveryStaleMetricHref(def.href, activeFrom) : null
          )
    );
  }
  return { values, sectionErrors, feeReliefActiveNearestEndIso: reliefNearestEnd };
}
