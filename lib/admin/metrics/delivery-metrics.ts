/**
 * 배달 지표 정의 (R1 공통 기준 · 실행 계획 §5) — 지표 id 단일 정의.
 *
 * - 배달 대시보드(`/admin/delivery`)와 전체 관제 Action Center 배달 카드가 **같은 정의**를 읽는다.
 *   표시 중복은 허용, 정의 중복은 금지.
 * - 값을 확인할 수 없으면 `null` → 화면은 「확인 불가」 (0 표시 금지).
 * - 기간 기준 Asia/Manila (`period: "today_manila"`), 권한 범위는 처리 대기 레지스트리의
 *   `forbidden` 상태를 그대로 따른다.
 * - 모든 지표는 실제 처리 화면(`href`, 대상 화면이 읽는 URL 필터 포함)으로 이동한다.
 *
 * 클라이언트 안전 — 서버 전용 모듈 import 금지.
 */

import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import { manilaDateKey } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import {
  getAdminActionQueueCategoryDef,
  type AdminActionQueueCategory,
  type AdminActionQueueCategoryResult,
} from "@/lib/admin/admin-action-queue-registry";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { withCatalogLabels } from "@/lib/admin/metrics/catalog-labels";

/** 언어 SSOT B4 — 불리언 언어 값으로 카탈로그 문구를 고른다(원래 `ko ? "…" : "…"` 와 같은 결과). */
function tx(ko: unknown, key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(ko ? "ko" : "en", key, vars);
}

export type DeliveryMetricId =
  | "delivery.store_applications_pending"
  | "delivery.stores_by_state.total"
  | "delivery.stores_by_state.open"
  | "delivery.stores_by_state.closed"
  | "delivery.stores_by_state.restricted"
  | "delivery.stores_by_state.excluded_sample"
  | "delivery.stores_by_state.excluded_hidden"
  | "delivery.fee_reliefs_active"
  | "delivery.orders_new_today"
  | "delivery.orders_attention"
  | "delivery.orders_attention_recent"
  | "delivery.orders_stale_in_progress"
  | "delivery.orders_stale_attention"
  | "delivery.orders_stale_cancel_requested"
  | "delivery.orders_stale_refund_requested"
  | "delivery.orders_in_progress"
  | "delivery.orders_delivering"
  | "delivery.cancel_refund_requests.cancel"
  | "delivery.cancel_refund_requests.refund"
  | "delivery.alerts_open"
  | "delivery.auto_actions_failed"
  | "delivery.auto_actions_pending_approval"
  | "delivery.commission_review_required"
  | "delivery.cash_charge_pending"
  | "delivery.ads_pending"
  | "delivery.inquiries_open.store"
  | "delivery.inquiries_open.support"
  | "delivery.store_reports_open";

/** 값 출처 — 처리 대기 레지스트리(같은 Bell 페이로드) 또는 서버 로더의 직접 집계. */
export type DeliveryMetricSource =
  | { kind: "queue"; categories: readonly AdminActionQueueCategory[] }
  | { kind: "direct"; description: string };

/** `global` = 전체 관제 Action Center 배달 카드 전용 (배달 대시보드 구역에는 그리지 않는다). */
export type DeliveryMetricSection = "action" | "state" | "health" | "risk" | "global";

export type DeliveryMetricDefinition = {
  id: DeliveryMetricId;
  labelKo: string;
  labelEn: string;
  section: DeliveryMetricSection;
  source: DeliveryMetricSource;
  /**
   * "now" = 현재 상태 스냅샷, "today_manila" = 마닐라 오늘 00:00~,
   * "active_window" = 최근 7일(마닐라, 주문 목록 `period=last_7_days` 와 동일),
   * "stale" = 활성 기간 이전에 생성되어 아직 종결되지 않은 주문 (운영 위험).
   */
  period: "now" | "today_manila" | "active_window" | "stale";
  /** null = 활성 관리자 누구나 (처리 대기 레지스트리 권한과 동일) */
  permission: AdminPermissionKey | null;
  /** 처리 화면 + 그 화면이 실제로 읽는 URL 필터 */
  href: string;
  /** 0 이어도 표시할지 (처리 대기 카드는 0 이면 숨김) */
  showWhenZero: boolean;
};

function queueHref(key: AdminActionQueueCategory): string {
  const href = getAdminActionQueueCategoryDef(key).listHref;
  if (!href) throw new Error(`delivery_metric_queue_without_list_href:${key}`);
  return href;
}

function queuePermission(keys: readonly AdminActionQueueCategory[]): AdminPermissionKey | null {
  for (const k of keys) {
    const p = getAdminActionQueueCategoryDef(k).requiredPermission;
    if (p) return p;
  }
  return null;
}

function queueMetric(
  id: DeliveryMetricId,
  label: MessageKey,
  section: DeliveryMetricSection,
  category: AdminActionQueueCategory
): DeliveryMetricDefinition {
  return {
    id,
    labelKo: translate("ko", label),
    labelEn: translate("en", label),
    section,
    source: { kind: "queue", categories: [category] },
    period: "now",
    permission: queuePermission([category]),
    href: queueHref(category),
    showWhenZero: false,
  };
}

export const DELIVERY_METRIC_DEFINITIONS: readonly DeliveryMetricDefinition[] = [
  // ── 지금 처리할 일 (처리 대기 레지스트리 — Bell 과 같은 값) ─────────────────
  // Bell 처리 대기(전 기간) — Action Center 배달 카드 전용. 대시보드는 아래 최근 7일 값을 쓴다.
  queueMetric("delivery.orders_attention", "admin_delivery_metric_orders_attention", "global", "orders_attention"),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.orders_attention_recent",
    labelKey: "admin_s7sc_dm_delivery_orders_attention_recent",
    section: "action",
    source: { kind: "direct", description: "store_orders.needs_admin_attention, open, created ∈ last 7 days (Manila)" },
    period: "active_window",
    permission: null,
    href: "/admin/store-orders?queue=admin_attention&period=last_7_days",
    showWhenZero: true,
  }),
  queueMetric(
    "delivery.store_applications_pending",
    "admin_delivery_metric_store_applications_pending",
    "action",
    "store_applications"
  ),
  queueMetric("delivery.alerts_open", "admin_delivery_metric_alerts_open", "action", "delivery_alerts"),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.auto_actions_failed",
    labelKey: "admin_s7sc_dm_delivery_auto_actions_failed",
    section: "action",
    source: { kind: "direct", description: "delivery_operation_alert_actions.action_status=failed" },
    period: "now",
    permission: "business",
    href: "/admin/delivery-auto-actions?status=failed",
    showWhenZero: false,
  }),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.auto_actions_pending_approval",
    labelKey: "admin_s7sc_dm_delivery_auto_actions_pending_approval",
    section: "action",
    source: { kind: "direct", description: "delivery_operation_alert_actions.action_status=pending_approval" },
    period: "now",
    permission: "business",
    href: "/admin/delivery-auto-actions?status=pending_approval",
    showWhenZero: false,
  }),
  queueMetric(
    "delivery.commission_review_required",
    "admin_delivery_metric_commission_review_required",
    "action",
    "settlements_actionable"
  ),
  queueMetric("delivery.cash_charge_pending", "admin_delivery_metric_cash_charge_pending", "action", "cash_charges"),
  queueMetric("delivery.ads_pending", "admin_delivery_metric_ads_pending", "action", "delivery_ad_ops"),
  queueMetric("delivery.store_reports_open", "admin_delivery_metric_store_reports_open", "action", "store_reports"),
  queueMetric(
    "delivery.inquiries_open.support",
    "admin_delivery_metric_inquiries_open_support",
    "action",
    "support_actionable"
  ),
  // 매장 문의는 사장님이 답변 — Bell 합계 밖 (관찰용)
  queueMetric("delivery.inquiries_open.store", "admin_delivery_metric_inquiries_open_store", "risk", "store_inquiry_open"),

  // ── 현재 운영 상태 (매장) ────────────────────────────────────────────────
  {
    id: "delivery.stores_by_state.total",
    // DIPICK 어드민 감사 v2 매장-1: 매장 수는 실매장 기준(샘플·숨긴 매장 제외 — `kpi.operational`)
    labelKo: translate("ko", "admin_dipick_v2_metric_stores_live"),
    labelEn: translate("en", "admin_dipick_v2_metric_stores_live"),
    section: "state",
    source: { kind: "direct", description: "business_ops_kpi.operational.totalStores" },
    period: "now",
    permission: null,
    href: "/admin/business?scope=operational",
    showWhenZero: true,
  },
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.stores_by_state.open",
    labelKey: "admin_s7sc_dm_delivery_stores_by_state_open",
    section: "state",
    source: { kind: "direct", description: "business_ops_kpi.operational.openNow" },
    period: "now",
    permission: null,
    href: "/admin/business?scope=operational&open=open",
    showWhenZero: true,
  }),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.stores_by_state.closed",
    labelKey: "admin_s7sc_dm_delivery_stores_by_state_closed",
    section: "state",
    source: { kind: "direct", description: "business_ops_kpi.operational.closedNow" },
    period: "now",
    permission: null,
    href: "/admin/business?scope=operational&open=closed",
    showWhenZero: true,
  }),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.stores_by_state.restricted",
    labelKey: "admin_s7sc_dm_delivery_stores_by_state_restricted",
    section: "state",
    source: { kind: "direct", description: "business_ops_kpi.operational.restricted" },
    period: "now",
    permission: null,
    href: "/admin/business?scope=operational&restriction=yes",
    showWhenZero: true,
  }),
  // 매장-1: 실매장 집계에서 뺀 매장 — 숫자와 여는 목록이 같도록 둘로 나눔 (노출 중 샘플 / 숨긴 매장)
  {
    id: "delivery.stores_by_state.excluded_sample",
    labelKo: translate("ko", "admin_dipick_v2_metric_stores_excluded_sample"),
    labelEn: translate("en", "admin_dipick_v2_metric_stores_excluded_sample"),
    section: "state",
    source: { kind: "direct", description: "business_ops_kpi.excluded.sampleVisible (store_kind=sample, visible)" },
    period: "now",
    permission: null,
    href: "/admin/business?kind=sample&visible=yes",
    showWhenZero: true,
  },
  {
    id: "delivery.stores_by_state.excluded_hidden",
    labelKo: translate("ko", "admin_dipick_v2_metric_stores_excluded_hidden"),
    labelEn: translate("en", "admin_dipick_v2_metric_stores_excluded_hidden"),
    section: "state",
    source: { kind: "direct", description: "business_ops_kpi.excluded.hidden (not visible, any kind)" },
    period: "now",
    permission: null,
    href: "/admin/business?visible=no",
    showWhenZero: true,
  },
  // DIPICK 어드민 감사 v2 §9 감면-5: 지금 적용 중인 수수료 무료·감면 규칙 수 (끝나는 시각은 대시보드 로더가 이름에 붙인다)
  {
    id: "delivery.fee_reliefs_active",
    labelKo: translate("ko", "admin_delivery_metric_fee_reliefs_active"),
    labelEn: translate("en", "admin_delivery_metric_fee_reliefs_active"),
    section: "state",
    source: { kind: "direct", description: "store_fee_reliefs: cancelled_at is null, starts_at <= now < ends_at" },
    period: "now",
    permission: null,
    // 재감사 B-1: 숫자(지금 적용 중)와 같은 범위 — 목록은 `status=active` 로 진행 중만
    href: "/admin/store-fee-reliefs?status=active",
    showWhenZero: true,
  },

  // ── 주문 상태 ────────────────────────────────────────────────────────────
  {
    id: "delivery.orders_new_today",
    // 감사 N-3·N-4 — 주문 숫자는 전 매장(샘플 포함) — 매장 수(실매장)와 범위가 달라 이름에 표기
    labelKo: translate("ko", "admin_dipick_final_c_metric_orders_new_today_all_stores"),
    labelEn: translate("en", "admin_dipick_final_c_metric_orders_new_today_all_stores"),
    section: "health",
    source: { kind: "direct", description: "store_orders.created_at ∈ Manila today" },
    period: "today_manila",
    permission: null,
    href: "/admin/stores/orders?period=today",
    showWhenZero: true,
  },
  {
    id: "delivery.orders_in_progress",
    labelKo: translate("ko", "admin_dipick_final_c_metric_orders_in_progress_scope"),
    labelEn: translate("en", "admin_dipick_final_c_metric_orders_in_progress_scope"),
    section: "health",
    source: { kind: "direct", description: "store_orders.order_status ∈ in_progress" },
    period: "active_window",
    permission: null,
    href: "/admin/stores/orders?tab=in_progress&period=last_7_days",
    showWhenZero: true,
  },
  {
    id: "delivery.orders_delivering",
    labelKo: translate("ko", "admin_dipick_final_c_metric_orders_delivering_all_stores"),
    labelEn: translate("en", "admin_dipick_final_c_metric_orders_delivering_all_stores"),
    section: "health",
    source: { kind: "direct", description: "store_orders.order_status=delivering" },
    period: "active_window",
    permission: null,
    href: "/admin/stores/orders?order_status=delivering&period=last_7_days",
    showWhenZero: true,
  },
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.cancel_refund_requests.cancel",
    labelKey: "admin_s7sc_dm_delivery_cancel_refund_requests_cancel",
    section: "health",
    source: { kind: "direct", description: "store_orders.order_status=cancel_requested" },
    period: "active_window",
    permission: null,
    href: "/admin/stores/orders?order_status=cancel_requested&period=last_7_days",
    showWhenZero: true,
  }),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.cancel_refund_requests.refund",
    labelKey: "admin_s7sc_dm_delivery_cancel_refund_requests_refund",
    section: "health",
    source: { kind: "direct", description: "store_orders.order_status=refund_requested" },
    period: "active_window",
    permission: null,
    href: "/admin/stores/orders?order_status=refund_requested&period=last_7_days",
    showWhenZero: true,
  }),

  // ── 운영 위험: 활성 기간(최근 7일) 이전에 생성되어 아직 종결되지 않은 주문 ─────────
  // 현재 처리 업무로 세지 않는다. 링크(`period=custom&to=`)는 로더가 기준일로 채운다.
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.orders_stale_in_progress",
    labelKey: "admin_s7sc_dm_delivery_orders_stale_in_progress",
    section: "risk",
    source: { kind: "direct", description: "store_orders.order_status ∈ in_progress tab (incl. pending), created before last 7 days" },
    period: "stale",
    permission: null,
    href: "/admin/stores/orders?tab=in_progress",
    showWhenZero: false,
  }),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.orders_stale_attention",
    labelKey: "admin_s7sc_dm_delivery_orders_stale_attention",
    section: "risk",
    source: { kind: "direct", description: "store_orders.needs_admin_attention, open, created before last 7 days" },
    period: "stale",
    permission: null,
    href: "/admin/store-orders?queue=admin_attention",
    showWhenZero: false,
  }),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.orders_stale_cancel_requested",
    labelKey: "admin_s7sc_dm_delivery_orders_stale_cancel_requested",
    section: "risk",
    source: { kind: "direct", description: "store_orders.order_status=cancel_requested, created before last 7 days" },
    period: "stale",
    permission: null,
    href: "/admin/stores/orders?order_status=cancel_requested",
    showWhenZero: false,
  }),
  withCatalogLabels<DeliveryMetricDefinition>({
    id: "delivery.orders_stale_refund_requested",
    labelKey: "admin_s7sc_dm_delivery_orders_stale_refund_requested",
    section: "risk",
    source: { kind: "direct", description: "store_orders.order_status=refund_requested, created before last 7 days" },
    period: "stale",
    permission: null,
    href: "/admin/stores/orders?order_status=refund_requested",
    showWhenZero: false,
  }),
];

export const DELIVERY_METRIC_BY_ID: ReadonlyMap<DeliveryMetricId, DeliveryMetricDefinition> = new Map(
  DELIVERY_METRIC_DEFINITIONS.map((d) => [d.id, d])
);

export function getDeliveryMetricDefinition(id: DeliveryMetricId): DeliveryMetricDefinition {
  const d = DELIVERY_METRIC_BY_ID.get(id);
  if (!d) throw new Error(`unknown_delivery_metric:${id}`);
  return d;
}

/**
 * 전체 관제 Action Center 「배달 운영」 카드 구성 지표 — 대시보드와 같은 id.
 * (주문 예외 + 배달 경고 + 입점 심사 대기; 모두 처리 대기 레지스트리 출처)
 */
export const DELIVERY_ACTION_CENTER_CARD_METRIC_IDS = [
  "delivery.orders_attention",
  "delivery.alerts_open",
  "delivery.store_applications_pending",
] as const satisfies readonly DeliveryMetricId[];

/** 배달 카드 CTA — 배달 대시보드 (X-4: 전체 주문 목록이 아니다). */
export const DELIVERY_DASHBOARD_HREF = "/admin/delivery" as const;

export type DeliveryMetricValue = {
  id: DeliveryMetricId;
  /** null = 확인 불가 (0 아님) */
  value: number | null;
  href: string;
  /** 권한 범위 밖 — 표시하지 않는다 */
  forbidden: boolean;
};

/** 처리 대기 레지스트리 결과 → 지표 값. 하나라도 ok 가 아니면 null (권한 없음은 forbidden). */
export function resolveDeliveryQueueMetric(
  def: DeliveryMetricDefinition,
  categories: readonly AdminActionQueueCategoryResult[] | null | undefined
): DeliveryMetricValue {
  if (def.source.kind !== "queue") {
    return { id: def.id, value: null, href: def.href, forbidden: false };
  }
  const list = categories ?? [];
  let sum = 0;
  let forbidden = false;
  let unavailable = list.length === 0;
  for (const key of def.source.categories) {
    const hit = list.find((c) => c.key === key);
    if (!hit) {
      unavailable = true;
      continue;
    }
    if (hit.status === "forbidden") {
      forbidden = true;
      continue;
    }
    if (hit.status !== "ok" || hit.count == null || !Number.isFinite(hit.count)) {
      unavailable = true;
      continue;
    }
    sum += hit.count;
  }
  return { id: def.id, value: forbidden || unavailable ? null : sum, href: def.href, forbidden };
}

/** 직접 집계 값(서버 로더) → 지표 값. 숫자가 아니면 null. */
export function resolveDeliveryDirectMetric(
  def: DeliveryMetricDefinition,
  raw: number | null | undefined,
  hrefOverride?: string | null
): DeliveryMetricValue {
  const ok = typeof raw === "number" && Number.isFinite(raw) && raw >= 0;
  return { id: def.id, value: ok ? Math.floor(raw as number) : null, href: hrefOverride || def.href, forbidden: false };
}

/**
 * 장기 정체 지표 링크 — 활성 기간 시작(마닐라 자정) 전날까지의 주문만 보이도록 `period=custom&to=` 를 붙인다.
 * 주문 목록의 `custom` 기간은 `to` 일자의 마닐라 하루 끝까지를 포함한다.
 */
export function deliveryStaleMetricHref(baseHref: string, activeWindowFromIso: string): string {
  const startMs = Date.parse(activeWindowFromIso);
  if (!Number.isFinite(startMs)) return baseHref;
  const lastStaleManilaDay = manilaDateKey(new Date(startMs - 1).toISOString());
  const sep = baseHref.includes("?") ? "&" : "?";
  return `${baseHref}${sep}period=custom&to=${lastStaleManilaDay}`;
}

export type DeliveryActionCenterCardValue = {
  href: typeof DELIVERY_DASHBOARD_HREF;
  /** null = 구성 지표 중 하나라도 확인 불가 */
  count: number | null;
  unavailable: boolean;
};

/** Action Center 배달 카드 — 대시보드와 같은 지표 정의로 합산. */
export function resolveDeliveryActionCenterCard(
  categories: readonly AdminActionQueueCategoryResult[] | null | undefined
): DeliveryActionCenterCardValue {
  let sum = 0;
  let unavailable = false;
  for (const id of DELIVERY_ACTION_CENTER_CARD_METRIC_IDS) {
    const v = resolveDeliveryQueueMetric(getDeliveryMetricDefinition(id), categories);
    if (v.forbidden) continue; // 권한 밖 지표는 합계에서 제외 (X-6)
    if (v.value == null) {
      unavailable = true;
      continue;
    }
    sum += v.value;
  }
  return { href: DELIVERY_DASHBOARD_HREF, count: unavailable ? null : sum, unavailable };
}

/** 지표 값 표시 — null 은 「확인 불가」 (0 표시 금지). */
export function formatDeliveryMetricValue(value: number | null | undefined, ko: boolean): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return tx(ko, "admin_metrics_unavailable");
  return formatAdminNumber(Math.round(value));
}
