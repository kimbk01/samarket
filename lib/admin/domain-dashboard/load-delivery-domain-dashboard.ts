/**
 * Delivery Domain Dashboard — 지표는 `lib/admin/metrics/delivery-metrics.ts` 단일 정의에서 읽는다 (§5).
 * 전체 관제 Action Center 배달 카드와 같은 지표 id·같은 처리 대기 레지스트리 값을 쓴다.
 * 값 확인 불가 = null (「확인 불가」, 0 표시 금지). 모든 지표는 처리 화면(필터 포함)으로 이동한다.
 * 「최근 활동」 = 관리자 작업 기록 최근 10건(`load-delivery-recent-activity.ts`). 읽기 전용 — 쓰기 없음.
 */
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { loadDeliveryRecentAdminActivity } from "@/lib/admin/domain-dashboard/load-delivery-recent-activity";
import {
  DELIVERY_METRIC_DEFINITIONS,
  type DeliveryMetricDefinition,
  type DeliveryMetricId,
  type DeliveryMetricSection,
  type DeliveryMetricValue,
} from "@/lib/admin/metrics/delivery-metrics";
import { loadDeliveryMetrics } from "@/lib/admin/metrics/load-delivery-metrics";
import { translate } from "@/lib/i18n/messages";
import { formatReliefEndInclusive } from "@/lib/stores/fee-relief/fee-relief-contract";
import { DIBAY_SERVICE_BRAND as B } from "@/lib/brand/dibay-service-brand";
import type {
  AdminDomainActionItem,
  AdminDomainDashboardModel,
  AdminDomainMetric,
} from "@/lib/admin/domain-dashboard/types";

function sectionDefs(section: DeliveryMetricSection): DeliveryMetricDefinition[] {
  return DELIVERY_METRIC_DEFINITIONS.filter((d) => d.section === section);
}

function valueOf(values: ReadonlyMap<DeliveryMetricId, DeliveryMetricValue>, id: DeliveryMetricId): DeliveryMetricValue {
  return values.get(id) ?? { id, value: null, href: "", forbidden: false };
}

function sourceLabel(def: DeliveryMetricDefinition): string {
  return def.source.kind === "queue"
    ? `metric:${def.id}|admin_action_queue.${def.source.categories.join("+")}`
    : `metric:${def.id}|${def.source.description}`;
}

function toActionItems(
  defs: DeliveryMetricDefinition[],
  values: ReadonlyMap<DeliveryMetricId, DeliveryMetricValue>
): AdminDomainActionItem[] {
  return defs
    .map((def) => ({ def, v: valueOf(values, def.id) }))
    .filter(({ v, def }) => !v.forbidden && (v.value === null || v.value > 0 || def.showWhenZero))
    .map(({ def, v }) => ({
      id: def.id,
      labelKo: def.labelKo,
      labelEn: def.labelEn,
      count: v.value,
      href: v.href || def.href,
      source: sourceLabel(def),
      owner: def.source.kind === "queue" ? def.source.categories.join("+") : "delivery_metrics",
    }));
}

function toMetrics(
  defs: DeliveryMetricDefinition[],
  values: ReadonlyMap<DeliveryMetricId, DeliveryMetricValue>
): AdminDomainMetric[] {
  return defs
    .map((def) => ({ def, v: valueOf(values, def.id) }))
    .filter(({ v }) => !v.forbidden)
    .map(({ def, v }) => ({
      id: def.id,
      labelKo: def.labelKo,
      labelEn: def.labelEn,
      value: v.value,
      href: v.href || def.href,
      source: sourceLabel(def),
    }));
}

export async function loadDeliveryDomainDashboard(): Promise<AdminDomainDashboardModel> {
  const sb = getSupabaseServer();
  const [{ values, sectionErrors, feeReliefActiveNearestEndIso }, recentRes] = await Promise.all([
    loadDeliveryMetrics(sb),
    // 감사 v2 매장-2: 관리자 작업 기록 최근 10건 (매장·매장 주문)
    loadDeliveryRecentAdminActivity(sb).catch((e: unknown) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : "error",
    })),
  ]);
  if (!recentRes.ok) sectionErrors.push(`recent_activity:${recentRes.error}`);
  // 감사 v2 §9 감면-5: 진행 중 감면이 있으면 가장 먼저 끝나는 시각(PHT, 그 시각 직전까지)을 이름에 붙인다
  const reliefEnd = feeReliefActiveNearestEndIso ? formatReliefEndInclusive(feeReliefActiveNearestEndIso) : null;
  const currentState = toMetrics(sectionDefs("state"), values).map((m) =>
    m.id === "delivery.fee_reliefs_active" && reliefEnd
      ? {
          ...m,
          labelKo: translate("ko", "admin_delivery_metric_fee_reliefs_active_until", { end: reliefEnd }),
          labelEn: translate("en", "admin_delivery_metric_fee_reliefs_active_until", { end: reliefEnd }),
        }
      : m
  );

  return {
    domain: "delivery",
    titleKo: `${B.DIPICK} 대시보드`,
    titleEn: `${B.DIPICK} dashboard`,
    descriptionKo: translate("ko", "admin_domain_dashboard_delivery_description"),
    descriptionEn: translate("en", "admin_domain_dashboard_delivery_description"),
    currentState,
    actionRequired: toActionItems(sectionDefs("action"), values),
    domainHealth: toMetrics(sectionDefs("health"), values),
    issues: toActionItems(sectionDefs("risk"), values),
    primaryEntries: [
      {
        id: "business",
        labelKo: "매장 운영",
        labelEn: "Store operations",
        href: "/admin/business",
        frequency: "FREQUENT",
      },
      {
        id: "store_applications",
        labelKo: "입점 심사",
        labelEn: "Store applications",
        href: "/admin/stores",
        frequency: "DAILY_CRITICAL",
      },
      {
        id: "orders",
        labelKo: "주문 목록",
        labelEn: "Orders",
        href: "/admin/stores/orders",
        frequency: "DAILY_CRITICAL",
      },
      {
        id: "products",
        labelKo: "메뉴·상품 검수",
        labelEn: "Menu / product review",
        href: "/admin/store-products",
        frequency: "FREQUENT",
      },
      {
        id: "ops_console",
        labelKo: "실시간 상황판",
        labelEn: "Live ops board",
        href: "/admin/ops-console",
        frequency: "FREQUENT",
      },
      {
        id: "delivery_operations_stats",
        labelKo: "배달 통계",
        labelEn: "Delivery statistics",
        href: "/admin/delivery-operations",
        frequency: "OCCASIONAL",
      },
      {
        id: "home_shelves",
        labelKo: "홈 화면 구성",
        labelEn: "Home screen layout",
        href: "/admin/stores-home-shelves",
        frequency: "OCCASIONAL",
      },
      {
        id: "category",
        labelKo: "카테고리 정책",
        labelEn: "Category policy",
        href: "/admin/stores/application-settings?menu=stores&focus=category",
        frequency: "CONFIGURATION",
      },
    ],
    contextEntries: [
      {
        id: "ads",
        labelKo: "배달 광고",
        labelEn: "Delivery ads",
        // 감사 v2 매장-3: 옛 배달 광고 허브(이동 전용) 대신 통합 광고 화면의 배달 범위
        href: "/admin/advertising/ads?domain=delivery",
        frequency: "FREQUENT",
      },
      {
        id: "settlement",
        labelKo: "수수료 내역·검토",
        labelEn: "Commission ledger & review",
        href: "/admin/store-settlements",
        frequency: "DAILY_CRITICAL",
      },
      {
        id: "support",
        labelKo: "고객지원",
        labelEn: "Support",
        href: "/admin/support?filter=ACTIONABLE#action-required",
        frequency: "DAILY_CRITICAL",
      },
      {
        id: "finance",
        labelKo: "재무 현황",
        labelEn: "Finance overview",
        href: "/admin/finance#action-required",
        frequency: "FREQUENT",
      },
      {
        id: "store_financial_statement",
        labelKo: "매장 재무 명세서",
        labelEn: "Store financial statement",
        href: "/admin/finance",
        frequency: "DAILY_CRITICAL",
      },
      {
        id: "action_center",
        labelKo: "전체 처리 대기",
        labelEn: "All pending work",
        href: "/admin#action-center",
        frequency: "DAILY_CRITICAL",
      },
      {
        id: "notifications",
        labelKo: "알림",
        labelEn: "Notifications",
        href: "/admin/notifications",
        frequency: "OCCASIONAL",
      },
    ],
    recent: recentRes.ok ? recentRes.items : [],
    sectionErrors,
  };
}
