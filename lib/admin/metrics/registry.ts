/**
 * Admin Metric Registry — 통합 대시보드(설계 v4 §3 · 통합 설계 §2.5) 지표·탭·요약 띠 단일 정의.
 *
 * 원칙 (CUT E: 읽기 조합 + 딥링크, 신규 DB 금지):
 * - **지표 값 = 링크로 이동한 화면이 보여 주는 값.** 지표마다 이동 화면이 쓰는 **같은 함수·같은 필터**로 센다
 *   (회원 목록 필터 연산 · 주문 운영 RPC · 광고 워크스페이스 요약 · 수수료 원장 · 재무 오늘 요약 · 처리 대기 레지스트리).
 *   화면에 개수가 없는 지표는 넣지 않는다.
 * - 도메인 지표는 **같은 id** 를 그대로 쓴다 (`community.*`·`trade.*`) → 전체 vs 도메인 값이 같다.
 * - 값 없음 = null (화면 「불러오기 실패」 + 이전 값, 0 표시 금지).
 * - 기간 = 필리핀 시간(PHT). 「선택 기간」 지표는 대시보드 기간(오늘·어제·7일·30일)을 따르고, 링크에 같은 PHT 날짜를 넘긴다.
 * - 권한: 지표 href 를 접근표(`canAccessAdminRoute`)로 열 수 없거나 처리 대기 카테고리가 forbidden 이면 숨긴다.
 *   탭 `access` 경로를 열 수 없으면 그 탭 본문은 접근 거부 상태(`denied`)로 응답한다 (채팅 탭 = `chats`).
 *
 * 출처·이동 화면 개수가 없어 **넣지 않은 지표** 는 `ADMIN_DASHBOARD_OMITTED_METRICS` 에 사유와 함께 적는다 (임의 집계 금지).
 *
 * 클라이언트 안전 — 서버 전용 모듈 import 금지.
 */
import {
  ADMIN_ACTION_QUEUE_REGISTRY,
  getAdminActionQueueCategoryDef,
  type AdminActionQueueCategory,
  type AdminActionQueuePriority,
} from "@/lib/admin/admin-action-queue-registry";
import {
  getChatMetricDefinition,
  type ChatMetricDefinition,
  type ChatMetricId,
} from "@/lib/admin/metrics/chat-metrics";
import type { AdminDashboardPeriodRange } from "@/lib/admin/metrics/dashboard-period";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import { DIBAY_SERVICE_BRAND as B } from "@/lib/brand/dibay-service-brand";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { withCatalogLabels } from "@/lib/admin/metrics/catalog-labels";

// ── 탭 ──────────────────────────────────────────────────────────────────────

export const ADMIN_DASHBOARD_TAB_IDS = [
  "overview",
  "members",
  "community_trade",
  "chat",
  "delivery",
  "finance",
  "ads_ops",
  "support",
] as const;
export type AdminDashboardTabId = (typeof ADMIN_DASHBOARD_TAB_IDS)[number];

export const ADMIN_DASHBOARD_DEFAULT_TAB: AdminDashboardTabId = "overview";

/** 주소 `?tab=` → 탭 id (모르는 값 = 전체 현황). */
export function parseAdminDashboardTab(raw: string | null | undefined): AdminDashboardTabId {
  const v = String(raw ?? "").trim();
  return (ADMIN_DASHBOARD_TAB_IDS as readonly string[]).includes(v)
    ? (v as AdminDashboardTabId)
    : ADMIN_DASHBOARD_DEFAULT_TAB;
}


// ── 지표 정의 ───────────────────────────────────────────────────────────────

export type AdminMetricDomain =
  | "members"
  | "community"
  | "trade"
  | "delivery"
  | "chat"
  | "finance"
  | "ads"
  | "support"
  | "platform";

/**
 * 값 출처 키 — 서버 로더(`load-admin-dashboard-sources.ts`)가 요청마다 키별 1회만 읽는다.
 * members = 회원 목록 API 와 같은 필터 연산(`admin-member-list-query`) + 탈퇴 요청 COUNT ·
 * queue = 처리 대기 레지스트리 · community/trade = 도메인 지표 로더 ·
 * orders = 주문 목록 RPC `admin_store_order_ops_page`(탭 개수) · stores = 매장 운영 목록 KPI ·
 * community_reports = 커뮤니티 신고 처리함 묶음 수(`listCommunityReportGroupsForAdmin`) ·
 * commission = 수수료 원장(「미납 관리」·기간 요약) · finance_today = 재무 오늘 요약 ·
 * ads = 광고 워크스페이스 요약(`computeAdsWorkspaceSummaryCounts`) ·
 * notifications = 알림 발송 캠페인 목록 건수(`countAdminNotificationCampaigns` — 알림 발송 화면 `listAdminNotificationCampaigns` 와 같은 질의·거르기의 건수만) ·
 * chat = 채팅 지표 로더(`loadChatMetrics`, 채팅 대시보드 /admin/messenger 와 같은 함수·같은 지표 id).
 */
export type AdminMetricSourceKey =
  | "members"
  | "queue"
  | "community"
  | "trade"
  | "orders"
  | "stores"
  | "community_reports"
  | "commission"
  | "finance_today"
  | "ads"
  | "notifications"
  | "chat";

/**
 * 단위 — 화면 숫자 뒤에 붙인다: count = 건 · people = 명 · stores = 곳 · rooms = 개(채팅방) · php_minor = ₱(값 앞).
 * 추세·처리 대기도 같은 단위 표를 쓴다.
 */
export type AdminMetricUnit = "count" | "people" | "stores" | "rooms" | "php_minor";

/**
 * now = 현재 상태 (기간 무관) · selected = 대시보드 선택 기간(오늘·어제·7일·30일) ·
 * today_fixed = 이동 화면이 「오늘」만 보여 주므로 기간과 무관하게 오늘 ·
 * last_24h = 롤링 최근 24시간 · last_7d = 최근 7일(PHT 오늘 포함) — 채팅 지표 정의의 고정 창 (대시보드 기간과 무관).
 */
export type AdminMetricPeriod = "now" | "selected" | "today_fixed" | "last_24h" | "last_7d";

export type AdminMetricHrefParams = {
  /** PHT 오늘 "YYYY-MM-DD" */
  todayPht: string;
  /** 대시보드 선택 기간 */
  range: AdminDashboardPeriodRange;
};

export type AdminMetricDefinition = {
  id: string;
  labelKo: string;
  labelEn: string;
  /** 1024 폭 요약 띠·좁은 칸용 짧은 라벨 */
  shortKo?: string;
  shortEn?: string;
  domain: AdminMetricDomain;
  source: AdminMetricSourceKey;
  /** 출처 설명 (이동 화면과 같은 함수·필터) — 문서·테스트용 */
  sourceDetail: string;
  /** 처리 대기 합산 지표 — 이 카테고리 ok 값의 합 (권한 밖 카테고리는 빼고, 전부 권한 밖이면 숨김) */
  queueCategories?: readonly AdminActionQueueCategory[];
  periodBasis: "pht";
  period: AdminMetricPeriod;
  unit: AdminMetricUnit;
  /** 처리 화면 + 필터. 접근표로 권한을 판정하는 경로이기도 하다. */
  href: string | ((p: AdminMetricHrefParams) => string);
};

export function resolveAdminMetricHref(def: AdminMetricDefinition, params: AdminMetricHrefParams): string {
  return typeof def.href === "function" ? def.href(params) : def.href;
}

function queueMetric(category: AdminActionQueueCategory, label?: MessageKey): AdminMetricDefinition {
  const q = getAdminActionQueueCategoryDef(category);
  return {
    id: `queue.${category}`,
    labelKo: translate("ko", label ?? q.titleKey),
    labelEn: translate("en", label ?? q.titleKey),
    domain: "platform",
    source: "queue",
    sourceDetail: `admin_action_queue.${category} (${q.sources.join(", ")})`,
    queueCategories: [category],
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: q.listHref ?? "/admin",
  };
}

/**
 * 채팅 지표 — `chat-metrics.ts` 정의(라벨·기간·이동 목록)를 그대로 옮긴다 (정의 중복 금지, 같은 id·같은 href).
 * 값: queue 출처 = 처리 대기 레지스트리(권한 범위) · direct 출처 = `loadChatMetrics`(채팅 대시보드와 같은 함수).
 */
const CHAT_PERIOD: Record<ChatMetricDefinition["period"], AdminMetricPeriod | null> = {
  now: "now",
  stale: "now",
  last_24h: "last_24h",
  active_window: "last_7d",
  idle_90d: null,
};

function chatMetric(id: ChatMetricId, short?: { ko: string; en: string }): AdminMetricDefinition {
  const c = getChatMetricDefinition(id);
  const period = CHAT_PERIOD[c.period];
  if (!period) throw new Error(`chat_metric_period_unsupported:${id}`);
  const room = c.section === "state" || c.section === "storage";
  return {
    id: c.id,
    // 7단계 재감사: 읽는 순간 카탈로그에서 꺼낸다(모듈을 읽을 때 복사하면 어드민 묶음 등록 전 빈 글자로 굳는다)
    get labelKo() {
      return c.labelKo;
    },
    get labelEn() {
      return c.labelEn;
    },
    ...(short ? { shortKo: short.ko, shortEn: short.en } : {}),
    domain: "chat",
    ...(c.source.kind === "queue"
      ? {
          source: "queue" as const,
          queueCategories: c.source.categories,
          sourceDetail: `admin_action_queue.${c.source.categories.join("+")} = chat dashboard "${c.labelEn}" (chat-metrics ${c.id})`,
        }
      : {
          source: "chat" as const,
          sourceDetail: `loadChatMetrics → ${c.source.description} = chat dashboard "${c.labelEn}" (chat-metrics ${c.id})`,
        }),
    periodBasis: "pht",
    period,
    unit: room ? "rooms" : "count",
    href: c.href,
  };
}

/** 주문 목록 링크 — 선택 기간을 PHT 날짜(custom)로 넘긴다. 탭 없음 = 전체. */
export function adminDashboardOrdersHref(range: AdminDashboardPeriodRange, tab?: string): string {
  const p = new URLSearchParams();
  if (tab) p.set("tab", tab);
  p.set("period", "custom");
  p.set("from", range.fromDay);
  p.set("to", range.toDay);
  return `/admin/stores/orders?${p.toString()}`;
}

/**
 * 광고 숫자 링크 = 전체 광고 목록을 그 상태로 바로 연다 (어드민 감사 6단계 — 옛 거름 넘김을 거치지 않음).
 * 숫자도 같은 목록 읽기(`loadActiveAdsConsoleRows` + `filterAdsConsoleRows`)로 센다 → 숫자 = 목록 total.
 */
function adsConsoleListHref(status: "live" | "pending" | "scheduled" | "draft"): string {
  return `/admin/advertising/ads?status=${status}`;
}

/** 처리 대기 합계·P0 = 전체 현황 탭 오른쪽 「처리 대기」 목록(관리자 처리 카테고리 전부)의 합. */
export const ADMIN_DASHBOARD_ADMIN_QUEUE_CATEGORIES: readonly AdminActionQueueCategory[] = ADMIN_ACTION_QUEUE_REGISTRY.filter(
  (d) => d.lifecycle === "active" && d.nextActor === "admin"
).map((d) => d.key);

const P0_CATEGORIES = ADMIN_ACTION_QUEUE_REGISTRY.filter(
  (d) => d.priority === "P0_CRITICAL" && d.lifecycle === "active" && d.nextActor === "admin"
).map((d) => d.key);

export const ADMIN_METRIC_DEFINITIONS: readonly AdminMetricDefinition[] = [
  // ── 회원 (/admin/users 목록과 같은 필터 연산) ──
  withCatalogLabels<AdminMetricDefinition>({
    id: "members.total",
    labelKey: "admin_s7sc_m_members_total",
    shortKey: "admin_s7sc_tab_members_short",
    domain: "members",
    source: "members",
    sourceDetail: "profiles COUNT, no filter = /api/admin/users summary.totalRows",
    periodBasis: "pht",
    period: "now",
    unit: "people",
    href: "/admin/users",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "members.active",
    labelKey: "admin_s7sc_m_members_active",
    shortKey: "admin_s7sc_band_activity_short",
    domain: "members",
    source: "members",
    sourceDetail: "profiles + adminMemberStatusFilterOps(\"active\") = member list status=active",
    periodBasis: "pht",
    period: "now",
    unit: "people",
    href: "/admin/users?status=active",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "members.new",
    labelKey: "admin_s7sc_m_members_new",
    shortKey: "admin_s7sc_m_members_new_short",
    domain: "members",
    source: "members",
    sourceDetail: "profiles.created_at ∈ selected period (adminMemberJoinedRangeOps, PHT) = member list joinedFrom·joinedTo",
    periodBasis: "pht",
    period: "selected",
    unit: "people",
    href: (p) => `/admin/users?joinedFrom=${p.range.fromDay}&joinedTo=${p.range.toDay}`,
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "members.suspended",
    labelKey: "admin_s7sc_m_members_suspended",
    domain: "members",
    source: "members",
    sourceDetail: "profiles + adminMemberStatusFilterOps(\"suspended\") = member list status=suspended",
    periodBasis: "pht",
    period: "now",
    unit: "people",
    href: "/admin/users?status=suspended",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "members.blocked",
    labelKey: "admin_s7sc_m_members_blocked",
    domain: "members",
    source: "members",
    sourceDetail: "profiles + adminMemberStatusFilterOps(\"blocked\") = member list status=blocked",
    periodBasis: "pht",
    period: "now",
    unit: "people",
    href: "/admin/users?status=blocked",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "members.deletion_requests",
    labelKey: "admin_s7sc_sc_deletion",
    domain: "members",
    source: "members",
    sourceDetail: "applyAccountDeletionRequestStatusFilter(open) = /api/admin/account-deletion-requests total",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/users/deletion-requests",
  }),

  // ── 처리 대기 (레지스트리) ──
  withCatalogLabels<AdminMetricDefinition>({
    id: "queue.total",
    labelKey: "admin_s7sc_m_queue_total",
    shortKey: "admin_s7sc_band_pending_short",
    domain: "platform",
    source: "queue",
    sourceDetail: "admin_action_queue Σ (active · nextActor=admin, permission scope) = overview \"Action queue\" list total",
    queueCategories: ADMIN_DASHBOARD_ADMIN_QUEUE_CATEGORIES,
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin#action-center",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "queue.p0",
    labelKey: "admin_s7sc_m_queue_p0",
    shortKey: "admin_s7sc_m_queue_p0_short",
    domain: "platform",
    source: "queue",
    sourceDetail: `admin_action_queue priority=P0_CRITICAL (${P0_CATEGORIES.join(", ")})`,
    queueCategories: P0_CATEGORIES,
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin#action-center",
  }),
  // 이동 화면 개수와 같은 것만 (감사 2026-10-20: 입점·수수료 검토·고객지원·주문 운영 예외)
  // 대시보드 처리 대기 숫자 = 종(admin-bell)과 같은 원장 값 (감사 v3 6-1 — 줄별로 바꿔 쓰지 않음).
  {
    ...queueMetric("store_applications", "admin_metric_queue_store_applications"),
    sourceDetail: "applyStoreApprovalStatusFilter(actionable) = /api/admin/stores?status=actionable total",
  },
  {
    ...queueMetric("settlements_actionable", "admin_metric_queue_commission_reviews"),
    sourceDetail: "loadStoreCommissionLedgerPage(state=review_required, all periods).total = commission ledger \"Review required\"",
  },
  {
    ...queueMetric("support_actionable", "admin_metric_queue_open_support"),
    sourceDetail: "applySupportCaseTabFilter(ACTIONABLE) = /api/admin/support/cases?tab=ACTIONABLE total",
  },
  {
    ...queueMetric("orders_attention", "admin_metric_queue_order_exceptions"),
    sourceDetail: "loadAdminOrderOpsPage(exceptions, link period).total = orders needing action screen total",
  },

  // ── 커뮤니티 (community-metrics.ts 같은 id) ──
  withCatalogLabels<AdminMetricDefinition>({
    id: "community.posts_active.member",
    labelKey: "admin_s7sc_m_community_posts_active_member",
    domain: "community",
    source: "community",
    sourceDetail: "applyCommunityPostStatusOriginFilter(active, member) = /api/admin/community/engine/posts total",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/community/posts?tab=active&origin=member",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "community.report_targets_pending",
    labelKey: "admin_s7sc_m_community_report_targets_pending",
    shortKey: "admin_s7sc_m_community_report_targets_pending_short",
    domain: "community",
    source: "community_reports",
    sourceDetail:
      "listCommunityReportGroupsForAdmin(tab=pending).counts.pending = report inbox \"Pending\" — unit: report target group (same target = 1). Action queue \"Community reports\" uses the same value",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/community/reports?status=pending",
  }),

  // ── 거래 (값 = 거래 목록 화면과 같은 함수 · load-admin-dashboard-sources `trade`) ──
  withCatalogLabels<AdminMetricDefinition>({
    id: "trade.posts.selling",
    labelKey: "admin_s7sc_m_trade_posts_selling",
    shortKey: "admin_s7sc_m_trade_posts_selling_short",
    domain: "trade",
    source: "trade",
    sourceDetail: "countTradePosts(selling, parseTradePostsFilter(link)) = /api/admin/trade/posts tabCounts.selling",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/posts-management?tab=selling",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "trade.posts.sold",
    labelKey: "admin_s7sc_m_trade_posts_sold",
    shortKey: "admin_s7sc_m_trade_posts_sold_short",
    domain: "trade",
    source: "trade",
    sourceDetail: "countTradePosts(sold, parseTradePostsFilter(link)) = /api/admin/trade/posts tabCounts.sold",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/posts-management?tab=sold",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "trade.posts.admin_hidden",
    labelKey: "admin_s7sc_m_trade_posts_admin_hidden",
    domain: "trade",
    source: "trade",
    sourceDetail: "countTradePosts(admin_hidden, parseTradePostsFilter(link)) = /api/admin/trade/posts tabCounts.admin_hidden",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/posts-management?tab=admin_hidden",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "trade.reports_open",
    labelKey: "admin_s7sc_m_trade_reports_open",
    domain: "trade",
    source: "trade",
    sourceDetail:
      "applyTradeReportTabFilter(open) + applyTradeReportScopeFilter(resolveTradeReportPageScope(link) = post) = trade report screen opened by the link (Listings tab) total",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/trade/reports?tab=open",
  }),

  // ── 배달·매장 주문 (주문 목록 RPC admin_store_order_ops_page 탭 개수, 선택 기간) ──
  withCatalogLabels<AdminMetricDefinition>({
    id: "orders.all",
    labelKey: "admin_s7sc_series_orders",
    shortKey: "admin_s7sc_series_orders",
    domain: "delivery",
    source: "orders",
    sourceDetail: "admin_store_order_ops_page(list, selected period custom PHT).tab_counts.all = order list \"All\"",
    periodBasis: "pht",
    period: "selected",
    unit: "count",
    href: (p) => adminDashboardOrdersHref(p.range),
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "orders.in_progress",
    labelKey: "admin_s7sc_m_orders_in_progress",
    shortKey: "admin_s7sc_m_orders_in_progress_short",
    domain: "delivery",
    source: "orders",
    sourceDetail: "admin_store_order_ops_page(list, selected period).tab_counts.in_progress = order list \"In progress\"",
    periodBasis: "pht",
    period: "selected",
    unit: "count",
    href: (p) => adminDashboardOrdersHref(p.range, "in_progress"),
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "orders.completed",
    labelKey: "admin_s7sc_m_orders_completed",
    domain: "delivery",
    source: "orders",
    sourceDetail: "admin_store_order_ops_page(list, selected period).tab_counts.completed = order list \"Completed\"",
    periodBasis: "pht",
    period: "selected",
    unit: "count",
    href: (p) => adminDashboardOrdersHref(p.range, "completed"),
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "orders.cancel",
    labelKey: "admin_s7sc_m_orders_cancel",
    domain: "delivery",
    source: "orders",
    sourceDetail: "admin_store_order_ops_page(list, selected period).tab_counts.cancel = order list \"Cancelled\"",
    periodBasis: "pht",
    period: "selected",
    unit: "count",
    href: (p) => adminDashboardOrdersHref(p.range, "cancel"),
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "stores.open_now",
    labelKey: "admin_s7sc_m_stores_open_now",
    domain: "delivery",
    source: "stores",
    sourceDetail: "loadAdminBusinessListOps(parseAdminBusinessListOpsFilters(link)).kpi.openNow = store ops list KPI",
    periodBasis: "pht",
    period: "now",
    unit: "stores",
    href: "/admin/business?open=open",
  }),

  // ── 결제·정산 ──
  // 감사 3단계 DB2: 예전 「입금확인대기」·「대기중」 2칸은 옛 주소가 상태를 버려 충전 승인 「처리 대기」(세 상태 합)로 열렸다 →
  // 목록 기본 거름과 같은 처리 대기 1칸 = 처리 대기 레지스트리 user_charges (pending·waiting_confirm·on_hold · 종과 같은 값)
  {
    ...queueMetric("user_charges", "admin_metric_queue_point_charges_open"),
    domain: "finance",
    sourceDetail:
      "admin_action_queue.user_charges (point_charge_requests pending|waiting_confirm|on_hold) = /api/admin/point-charges?status=open total (charges screen default Pending filter)",
  },
  withCatalogLabels<AdminMetricDefinition>({
    id: "finance.cash_in_today",
    labelKey: "admin_s7sc_m_finance_cash_in_today",
    domain: "finance",
    source: "finance_today",
    sourceDetail: "loadFinanceTodaySummary.cashInMinor = finance overview \"Cash in today\" (screen shows today only)",
    periodBasis: "pht",
    period: "today_fixed",
    unit: "php_minor",
    href: "/admin/finance",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "finance.commission_outstanding",
    labelKey: "admin_s7sc_m_finance_commission_outstanding",
    shortKey: "admin_s7sc_m_finance_commission_outstanding_short",
    domain: "finance",
    source: "commission",
    sourceDetail: "sumStoreCashOutstandingMinor(loadStoreCashOverview(loadAdminStoreCashOverviewIds)) = commission ledger \"Outstanding\"",
    periodBasis: "pht",
    period: "now",
    unit: "php_minor",
    href: "/admin/store-settlements?tab=cash",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "finance.commission_net",
    labelKey: "admin_s7sc_m_finance_commission_net",
    shortKey: "admin_s7sc_m_finance_commission_net_short",
    domain: "finance",
    source: "commission",
    sourceDetail: "store_commission_ledger_page(selected period custom PHT, state=all).summary.netCommissionMinor = ledger \"Net commission\"",
    periodBasis: "pht",
    period: "selected",
    unit: "php_minor",
    href: (p) => `/admin/store-settlements?tab=ledger&period=custom&from=${p.range.fromDay}&to=${p.range.toDay}`,
  }),

  // ── 광고 (광고 워크스페이스 요약 카드 = 상태 탭 개수) ──
  {
    id: "ads.live",
    // D4 (2026-11-30): 광고 상태 이름 = 광고 상태 탭 문구 키(admin_ads_tab_*)와 같은 키 (옛 ads-status-tab-copy.ts 는 마무리 R1 에서 삭제)
    labelKo: catalogPair("admin_dash_ads_live").ko,
    labelEn: catalogPair("admin_dash_ads_live").en,
    shortKo: catalogPair("admin_ads_tab_live").ko,
    shortEn: catalogPair("admin_ads_tab_live").en,
    domain: "ads",
    source: "ads",
    sourceDetail: "ads console rows status=live (loadActiveAdsConsoleRows + filterAdsConsoleRows) = /admin/advertising/ads?status=live total",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: adsConsoleListHref("live"),
  },
  {
    id: "ads.pending",
    labelKo: catalogPair("admin_dash_ads_pending").ko,
    labelEn: catalogPair("admin_dash_ads_pending").en,
    shortKo: catalogPair("admin_ads_tab_pending").ko,
    shortEn: catalogPair("admin_ads_tab_pending").en,
    domain: "ads",
    source: "ads",
    sourceDetail: "ads console rows status=pending (loadActiveAdsConsoleRows + filterAdsConsoleRows) = /admin/advertising/ads?status=pending total",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: adsConsoleListHref("pending"),
  },
  {
    id: "ads.scheduled",
    labelKo: catalogPair("admin_dash_ads_scheduled").ko,
    labelEn: catalogPair("admin_dash_ads_scheduled").en,
    domain: "ads",
    source: "ads",
    sourceDetail: "ads console rows status=scheduled (loadActiveAdsConsoleRows + filterAdsConsoleRows) = /admin/advertising/ads?status=scheduled total",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: adsConsoleListHref("scheduled"),
  },
  {
    id: "ads.incomplete",
    labelKo: catalogPair("admin_dash_ads_incomplete").ko,
    labelEn: catalogPair("admin_dash_ads_incomplete").en,
    domain: "ads",
    source: "ads",
    sourceDetail: "ads console rows status=draft (loadActiveAdsConsoleRows + filterAdsConsoleRows) = /admin/advertising/ads?status=draft total",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: adsConsoleListHref("draft"),
  },
  {
    id: "ads.hero_used",
    labelKo: catalogPair("admin_dash_ads_hero_used").ko,
    labelEn: catalogPair("admin_dash_ads_hero_used").en,
    domain: "ads",
    source: "ads",
    sourceDetail: "computeAdsWorkspaceHeroOccupancy.used = ads ops \"Home banner used/capacity\"",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/advertising",
  },

  // ── 채팅 (chat-metrics.ts 같은 id·같은 href — 채팅 대시보드 /admin/messenger 와 같은 값) ──
  chatMetric("chat.reports_open.messenger", catalogPair("admin_msgr_reports")),
  chatMetric("chat.reports_open.trade_report", catalogPair("admin_trade_chat_rpt")),
  chatMetric("chat.call_failed_24h", catalogPair("admin_call_fails")),
  chatMetric("chat.call_stuck_ringing", catalogPair("admin_stuck_calls")),
  chatMetric("chat.rooms.general_direct.active_7d", catalogPair("admin_active_1_1")),
  chatMetric("chat.rooms.group.active_7d", catalogPair("admin_active_groups")),

  // ── 알림 발송 (알림 발송 화면 = 캠페인 목록, 같은 질의의 total) ──
  withCatalogLabels<AdminMetricDefinition>({
    id: "notifications.campaigns_failed",
    labelKey: "admin_s7sc_m_notifications_campaigns_failed",
    shortKey: "admin_s7sc_m_notifications_campaigns_failed_short",
    domain: "support",
    source: "notifications",
    sourceDetail:
      "countAdminNotificationCampaigns(parseCampaignListQuery(tab=completed&status=failed)).total (same filters as the list screen, count only) = notification sends \"Completed · failed\" (excluding QA/archived)",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/notifications?tab=completed&status=failed",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "notifications.campaigns_partially_failed",
    labelKey: "admin_s7sc_m_notifications_campaigns_partially_failed",
    domain: "support",
    source: "notifications",
    sourceDetail:
      "countAdminNotificationCampaigns(parseCampaignListQuery(tab=completed&status=partially_failed)).total (same filters as the list screen, count only) = notification sends \"Completed · partially failed\"",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/notifications?tab=completed&status=partially_failed",
  }),
  withCatalogLabels<AdminMetricDefinition>({
    id: "notifications.campaigns_in_progress",
    labelKey: "admin_s7sc_m_notifications_campaigns_in_progress",
    domain: "support",
    source: "notifications",
    sourceDetail:
      "countAdminNotificationCampaigns(parseCampaignListQuery(tab=in_progress)).total (same filters as the list screen, count only) = notification sends \"In progress\" (scheduled/sending/recurring/paused)",
    periodBasis: "pht",
    period: "now",
    unit: "count",
    href: "/admin/notifications?tab=in_progress",
  }),
];

export const ADMIN_METRIC_BY_ID: ReadonlyMap<string, AdminMetricDefinition> = new Map(
  ADMIN_METRIC_DEFINITIONS.map((d) => [d.id, d])
);

export function getAdminMetricDefinition(id: string): AdminMetricDefinition {
  const d = ADMIN_METRIC_BY_ID.get(id);
  if (!d) throw new Error(`unknown_admin_metric:${id}`);
  return d;
}

/** 출처가 없거나 이동 화면에 같은 개수가 없어 넣지 않은 지표 — 임의 집계로 채우지 않는다. */
export type AdminDashboardOmittedMetric = { tab: AdminDashboardTabId; labelKo: string; labelEn: string; reason: string };

export const ADMIN_DASHBOARD_OMITTED_METRICS: readonly AdminDashboardOmittedMetric[] = [
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "ads_ops", labelKey: "admin_s7sc_omit_refund_failed", reason: "No status/table stores refund failures (only request response errors)" }),
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "ads_ops", labelKey: "admin_s7sc_omit_events_running", reason: "No source for counting running events" }),
  withCatalogLabels<AdminDashboardOmittedMetric>({
    tab: "ads_ops",
    labelKey: "admin_s7sc_omit_popups_live",
    reason:
      "Destination is ready (popup list ?status=live · countPlatformPopupAdminCampaigns) — the ads/ops tab is fixed at 6 tiles, so adding it means replacing an existing metric (hidden until Owner decides) · popups are included in ads ops \"Live\"",
  }),
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "ads_ops", labelKey: "admin_s7sc_omit_ad_collisions", reason: "No collision list screen to link (delivery ads screen has no collision section) · source is cut at 40 rows" }),
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "support", labelKey: "admin_s7sc_omit_sla_overdue", reason: "support_cases has no SLA due column" }),
  withCatalogLabels<AdminDashboardOmittedMetric>({
    tab: "support",
    labelKey: "admin_s7sc_omit_push_device_failed",
    reason: "No notification_deliveries list screen — campaign-level failures/partial failures show in the notification send failure metric",
  }),
  // 통화 연결 실패·채팅 신고(메신저·거래 채팅방)는 G-04(Owner 승인)로 「채팅」 탭에 넣었다 — 값 = 채팅 대시보드(/admin/messenger)
  // 같은 지표 id(같은 로더), 링크 = 그 지표의 조건 목록. 목록 화면 자체에 총 건수 표시가 없는 점은 채팅 대시보드와 같다.
  withCatalogLabels<AdminDashboardOmittedMetric>({
    tab: "chat",
    labelKey: "admin_s7sc_omit_chat_push_failed",
    reason: "No list reads the same filter (chat-metrics CHAT_PUSH_FAILURE_LIST_PATH empty) — number shown on chat dashboard only",
  }),
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "support", labelKey: "admin_s7sc_omit_store_reports", reason: "List mixes all statuses and shows no count" }),
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "delivery", labelKey: "admin_s7sc_omit_delivery_alerts", reason: "Alerts screen has no total count card (per-assignee cards only) · list includes muted" }),
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "finance", labelKey: "admin_s7sc_omit_finance_totals", reason: "Cash top-up list has no count · Coin withdrawal count is cut at 40 · point screen has no pending total (incl. held)" }),
  withCatalogLabels<AdminDashboardOmittedMetric>({ tab: "ads_ops", labelKey: "admin_s7sc_omit_partner_review", reason: "Partner screen has no count · default list includes non-review statuses" }),
];

// ── 요약 띠 8칸 ─────────────────────────────────────────────────────────────

export type AdminDashboardBandTileDef = {
  id: string;
  labelKo: string;
  labelEn: string;
  shortKo: string;
  shortEn: string;
  primaryMetricId: string;
  secondaryMetricId?: string;
  /** 누르면 이 탭으로 전환 (없으면 primary href 로 이동) */
  tab?: AdminDashboardTabId;
};

export const ADMIN_DASHBOARD_BAND: readonly AdminDashboardBandTileDef[] = [
  withCatalogLabels<AdminDashboardBandTileDef>({ id: "members", labelKey: "admin_s7sc_band_members", shortKey: "admin_s7sc_tab_members_short", primaryMetricId: "members.total", tab: "members" }),
  withCatalogLabels<AdminDashboardBandTileDef>({
    id: "activity",
    labelKey: "admin_s7sc_band_activity",
    shortKey: "admin_s7sc_band_activity_short",
    primaryMetricId: "members.active",
    secondaryMetricId: "members.new",
    tab: "members",
  }),
  withCatalogLabels<AdminDashboardBandTileDef>({
    id: "pending",
    labelKey: "admin_s7sc_band_pending",
    shortKey: "admin_s7sc_band_pending_short",
    primaryMetricId: "queue.total",
    secondaryMetricId: "queue.p0",
    tab: "overview",
  }),
  {
    id: "trade",
    labelKo: B.MARKET,
    labelEn: B.MARKET,
    shortKo: B.MARKET,
    shortEn: B.MARKET,
    primaryMetricId: "trade.posts.selling",
    secondaryMetricId: "trade.posts.sold",
    tab: "community_trade",
  },
  withCatalogLabels<AdminDashboardBandTileDef>({
    id: "delivery",
    labelKey: "admin_s7sc_band_delivery", labelVars: { dipick: B.DIPICK },
    shortKo: B.DIPICK,
    shortEn: B.DIPICK,
    primaryMetricId: "orders.all",
    secondaryMetricId: "orders.in_progress",
    tab: "delivery",}),
  withCatalogLabels<AdminDashboardBandTileDef>({
    id: "finance",
    labelKey: "admin_s7sc_tab_finance",
    shortKey: "admin_s7sc_tab_finance_short",
    primaryMetricId: "finance.commission_outstanding",
    secondaryMetricId: "finance.commission_net",
    tab: "finance",
  }),
  {
    id: "ads",
    // D3 (2026-11-30): 칸 이름 = 주 지표 이름 (「광고」만으로는 노출 중인 수인지 알 수 없었다)
    labelKo: catalogPair("admin_dash_ads_live").ko,
    labelEn: catalogPair("admin_dash_ads_live").en,
    shortKo: catalogPair("admin_dash_ads_live_short").ko,
    shortEn: catalogPair("admin_dash_ads_live_short").en,
    primaryMetricId: "ads.live",
    secondaryMetricId: "ads.pending",
    tab: "ads_ops",
  },
  withCatalogLabels<AdminDashboardBandTileDef>({
    id: "support",
    labelKey: "admin_s7sc_tab_support",
    shortKey: "admin_s7sc_band_support_short",
    primaryMetricId: "queue.support_actionable",
    secondaryMetricId: "notifications.campaigns_failed",
    tab: "support",
  }),
];

// ── 추세 (PHT 일별 · 선택 기간이 끝나는 날까지 N일: 30일 = 30, 그 밖 = 7) ──────────────────

export type AdminDashboardTrendId =
  | "signups_orders_daily"
  | "signups_daily"
  | "members_activity_daily"
  | "reports_daily"
  | "orders_daily"
  | "commission_daily"
  | "ad_spend_daily"
  | "support_cases_daily"
  | "chat_reports_daily";

export type AdminDashboardTrendDef = {
  id: AdminDashboardTrendId;
  labelKo: string;
  labelEn: string;
  unit: AdminMetricUnit;
  series: readonly { key: string; labelKo: string; labelEn: string; sourceDetail: string }[];
  href: string;
  /** 집계 정의 (화면 추세 아래에 그대로 표시) */
  definitionKo?: string;
  definitionEn?: string;
};

/**
 * 7일 활성 회원 정의 (수정 계획 1-1: 「활성 회원」 지표는 회원 목록 status=active 로 옮기고, 7일 활성은 추세로 옮겨 정의를 적는다).
 * profiles.last_login_at 의 PHT 날짜별 회원 수 — 회원마다 마지막 로그인 날 하루에만 센다.
 * 오늘에서 끝나는 7일 막대 합계 = 7일 활성 회원 (last_login_at ≥ PHT 오늘−6일 00:00, 이전 「활성 회원(7일)」과 같은 조건).
 */
export const ADMIN_DASHBOARD_ACTIVE_7D_DEFINITION_KO = translate("ko", "admin_metric_active_7d_definition");
export const ADMIN_DASHBOARD_ACTIVE_7D_DEFINITION_EN = translate("en", "admin_metric_active_7d_definition");

export const ADMIN_DASHBOARD_TRENDS: Readonly<Record<AdminDashboardTrendId, AdminDashboardTrendDef>> = {
  signups_orders_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "signups_orders_daily",
    labelKey: "admin_s7sc_trend_signups_orders_daily",
    unit: "count",
    series: [
      withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "signups", labelKey: "admin_s7sc_series_signups", sourceDetail: "profiles.created_at" }),
      withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "orders", labelKey: "admin_s7sc_series_orders", sourceDetail: "store_orders.created_at" }),
    ],
    href: "/admin/users",
  }),
  signups_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "signups_daily",
    labelKey: "admin_s7sc_trend_signups_daily",
    unit: "people",
    series: [withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "signups", labelKey: "admin_s7sc_series_signups", sourceDetail: "profiles.created_at" })],
    href: "/admin/users",
  }),
  members_activity_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "members_activity_daily",
    labelKey: "admin_s7sc_trend_members_activity_daily",
    unit: "people",
    series: [
      withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "signups", labelKey: "admin_s7sc_series_signups", sourceDetail: "profiles.created_at" }),
      withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "active", labelKey: "admin_s7sc_series_active", sourceDetail: "profiles.last_login_at" }),
    ],
    href: "/admin/users?status=active",
    definitionKo: ADMIN_DASHBOARD_ACTIVE_7D_DEFINITION_KO,
    definitionEn: ADMIN_DASHBOARD_ACTIVE_7D_DEFINITION_EN,
  }),
  reports_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "reports_daily",
    labelKey: "admin_s7sc_trend_reports_daily",
    unit: "count",
    series: [
      { key: "trade", labelKo: B.MARKET, labelEn: B.MARKET, sourceDetail: "reports.created_at" },
      { key: "community", labelKo: B.LOUNGE, labelEn: B.LOUNGE, sourceDetail: "community_reports.created_at" },
    ],
    href: "/admin/reports",
  }),
  orders_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "orders_daily",
    labelKey: "admin_s7sc_trend_orders_daily",
    unit: "count",
    series: [withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "orders", labelKey: "admin_s7sc_series_orders", sourceDetail: "store_orders.created_at" })],
    href: "/admin/stores/orders",
  }),
  commission_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "commission_daily",
    labelKey: "admin_s7sc_trend_commission_daily",
    unit: "php_minor",
    series: [
      withCatalogLabels<AdminDashboardTrendDef["series"][number]>({
        key: "commission",
        labelKey: "admin_s7sc_series_commission",
        sourceDetail: "store_commission_breakdown(day).net_commission_minor",
      }),
    ],
    href: "/admin/store-settlements",
  }),
  ad_spend_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "ad_spend_daily",
    labelKey: "admin_s7sc_trend_ad_spend_daily",
    unit: "php_minor",
    series: [
      withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "spend", labelKey: "admin_s7sc_series_spend", sourceDetail: "business_cash_ledger entry_kind=AD_SPEND" }),
    ],
    href: "/admin/advertising",
  }),
  support_cases_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "support_cases_daily",
    labelKey: "admin_s7sc_trend_support_cases_daily",
    unit: "count",
    series: [withCatalogLabels<AdminDashboardTrendDef["series"][number]>({ key: "cases", labelKey: "admin_s7sc_series_cases", sourceDetail: "support_cases.created_at" })],
    href: "/admin/support",
  }),
  chat_reports_daily: withCatalogLabels<AdminDashboardTrendDef>({
    id: "chat_reports_daily",
    labelKey: "admin_s7sc_trend_chat_reports_daily",
    unit: "count",
    series: [
      {
        key: "messenger",
        labelKo: B.LETARING,
        labelEn: B.LETARING,
        sourceDetail: "community_messenger_reports.created_at",
      },
      withCatalogLabels<AdminDashboardTrendDef["series"][number]>({
        key: "trade",
        labelKey: "admin_s7sc_series_trade",
        sourceDetail: "reports.created_at (target_type ∈ chat_room|chat_message)",
      }),
    ],
    href: "/admin/chats/reported",
  }),
};

// ── 탭 정의 (설계 v4 §3-3: 탭마다 지표 6칸 · 추세 1 · 바로가기 4–6 · 처리 대기) ──────────

export type AdminDashboardShortcut = { id: string; labelKo: string; labelEn: string; href: string };

export type AdminDashboardTabDef = {
  id: AdminDashboardTabId;
  labelKo: string;
  labelEn: string;
  shortKo: string;
  shortEn: string;
  /** 지표 6칸 (3×2) */
  metricIds: readonly string[];
  trend: AdminDashboardTrendId;
  shortcuts: readonly AdminDashboardShortcut[];
  /** 오른쪽 처리 대기 — 카테고리 목록, 또는 관리자 처리 카테고리 전부(합 = 「처리 대기 합계」) */
  pending: { kind: "categories"; categories: readonly AdminActionQueueCategory[] } | { kind: "all_admin" };
  /**
   * 탭 접근 경로 — 접근표로 이 경로를 열 수 없는 관리자에게는 탭 본문(지표·추세·처리 대기·바로가기)을 주지 않고
   * 접근 거부 상태(`denied`)로 응답한다. 없으면 지표·링크별 숨김만 적용 (기존 탭).
   */
  access?: string;
};

/** 탭 지표 칸 수 (3×2). 전체 현황만 채팅 2칸을 더해 8칸 (G-04). */
export const ADMIN_DASHBOARD_METRICS_PER_TAB = 6;
export const ADMIN_DASHBOARD_OVERVIEW_METRIC_COUNT = 8;

export function adminDashboardTabMetricCount(id: AdminDashboardTabId): number {
  return id === "overview" ? ADMIN_DASHBOARD_OVERVIEW_METRIC_COUNT : ADMIN_DASHBOARD_METRICS_PER_TAB;
}

/** 거래 상위노출 승인 대기 목록 = 처리 대기 trade_promo_pending 주소 하나 (감사 3단계 DB6) */
const TRADE_PROMO_PENDING_HREF =
  getAdminActionQueueCategoryDef("trade_promo_pending").listHref ?? "/admin/advertising/ads?group=promotion&domain=trade&status=pending";

export const ADMIN_DASHBOARD_TABS: readonly AdminDashboardTabDef[] = [
  withCatalogLabels<AdminDashboardTabDef>({
    id: "overview",
    labelKey: "admin_s7sc_tab_overview",
    shortKey: "admin_s7sc_tab_overview_short",
    metricIds: [
      "members.new",
      "orders.all",
      "finance.cash_in_today",
      "trade.reports_open",
      "community.report_targets_pending",
      "queue.support_actionable",
      // G-04: 채팅 — 메신저 신고 대기(처리 대기 레지스트리) · 1:1 활성 방(최근 7일). `chats` 없으면 숨김(링크 접근표)
      "chat.reports_open.messenger",
      "chat.rooms.general_direct.active_7d",
    ],
    trend: "signups_orders_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "community", labelKey: "admin_s7sc_sc_community", labelVars: { lounge: B.LOUNGE }, href: "/admin/community" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "trade", labelKey: "admin_s7sc_sc_trade", labelVars: { market: B.MARKET }, href: "/admin/trade" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "delivery", labelKey: "admin_s7sc_sc_delivery", labelVars: { dipick: B.DIPICK }, href: "/admin/delivery" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "messenger", labelKey: "admin_s7sc_sc_messenger_2", labelVars: { letaring: B.LETARING }, href: "/admin/messenger" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "finance", labelKey: "admin_s7sc_sc_finance", href: "/admin/finance#action-required" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "support", labelKey: "admin_s7sc_sc_support", href: "/admin/support?filter=ACTIONABLE#action-required" }),
    ],
    pending: { kind: "all_admin" },
  }),
  withCatalogLabels<AdminDashboardTabDef>({
    id: "members",
    labelKey: "admin_s7sc_tab_members",
    shortKey: "admin_s7sc_tab_members_short",
    metricIds: [
      "members.total",
      "members.active",
      "members.new",
      "members.suspended",
      "members.blocked",
      "members.deletion_requests",
    ],
    trend: "members_activity_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "users", labelKey: "admin_s7sc_sc_users", href: "/admin/users" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "deletion", labelKey: "admin_s7sc_sc_deletion", href: "/admin/users/deletion-requests" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "phone", labelKey: "admin_s7sc_sc_phone", href: "/admin/users/phone-verification" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "suspended", labelKey: "admin_s7sc_sc_suspended", href: "/admin/users?status=suspended" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "support", labelKey: "admin_s7sc_sc_support_2", href: "/admin/support?filter=ACTIONABLE#action-required" }),
    ],
    pending: { kind: "categories", categories: ["support_actionable"] },
  }),
  {
    id: "community_trade",
    labelKo: `${B.LOUNGE}·${B.MARKET}`,
    labelEn: `${B.LOUNGE} · ${B.MARKET}`,
    shortKo: `${B.LOUNGE}·${B.MARKET}`,
    shortEn: `${B.LOUNGE}·${B.MARKET}`,
    metricIds: [
      "community.posts_active.member",
      "trade.posts.selling",
      "trade.posts.sold",
      "trade.posts.admin_hidden",
      "trade.reports_open",
      "community.report_targets_pending",
    ],
    trend: "reports_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "trade_reports", labelKey: "admin_s7sc_sc_trade_reports", href: "/admin/trade/reports?tab=open" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "community_reports", labelKey: "admin_s7sc_sc_community_reports", href: "/admin/community/reports?status=pending" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "posts", labelKey: "admin_s7sc_sc_posts", href: "/admin/posts-management" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "community_posts", labelKey: "admin_s7sc_sc_community_posts", href: "/admin/community/posts" }),
      // 감사 3단계 DB6: 옛 주소가 `tab` 을 버렸다 → 처리 대기 trade_promo_pending 과 같은 목록 주소
      withCatalogLabels<AdminDashboardShortcut>({ id: "promo", labelKey: "admin_s7sc_sc_promo", href: TRADE_PROMO_PENDING_HREF }),
    ],
    pending: {
      kind: "categories",
      categories: ["reports", "trade_user_reports", "community_reports", "trade_promo_pending"],
    },
  },
  {
    id: "chat",
    labelKo: B.LETARING,
    labelEn: B.LETARING,
    shortKo: B.LETARING,
    shortEn: B.LETARING,
    // 채팅 대시보드(/admin/messenger)와 같은 지표 id·같은 로더. 통화·방·신고 목록 = 채팅 관리 권한(`chats`).
    metricIds: [
      "chat.reports_open.messenger",
      "chat.reports_open.trade_report",
      "chat.call_failed_24h",
      "chat.call_stuck_ringing",
      "chat.rooms.general_direct.active_7d",
      "chat.rooms.group.active_7d",
    ],
    trend: "chat_reports_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "messenger", labelKey: "admin_s7sc_sc_messenger", labelVars: { letaring: B.LETARING }, href: "/admin/messenger" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "reported", labelKey: "admin_s7sc_sc_chat_reports", href: "/admin/chats/reported?status=open" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "general", labelKey: "admin_s7sc_sc_general", href: "/admin/chats?type=general_direct" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "group", labelKey: "admin_s7sc_sc_group", href: "/admin/chats?type=group" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "calls", labelKey: "admin_s7sc_sc_calls", href: "/admin/chats/calls" }),
    ],
    pending: { kind: "categories", categories: ["messenger_actionable", "support_actionable"] },
    access: "/admin/chats",
  },
  {
    id: "delivery",
    labelKo: B.DIPICK,
    labelEn: B.DIPICK,
    shortKo: B.DIPICK,
    shortEn: B.DIPICK,
    metricIds: [
      "orders.all",
      "orders.in_progress",
      "orders.completed",
      "orders.cancel",
      "stores.open_now",
      "queue.store_applications",
    ],
    trend: "orders_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "orders", labelKey: "admin_s7sc_sc_orders", href: "/admin/stores/orders?period=today" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "attention", labelKey: "admin_s7sc_sc_attention", href: "/admin/store-orders?queue=admin_attention&period=last_7_days" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "alerts", labelKey: "admin_s7sc_sc_alerts", href: "/admin/delivery-alerts" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "applications", labelKey: "admin_s7sc_sc_applications_2", href: "/admin/stores?status=actionable" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "business", labelKey: "admin_s7sc_sc_business", href: "/admin/business" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "dashboard", labelKey: "admin_s7sc_sc_dashboard", labelVars: { dipick: B.DIPICK }, href: "/admin/delivery" }),
    ],
    pending: {
      kind: "categories",
      categories: ["delivery_alerts", "orders_attention", "store_applications", "store_inquiry_open", "store_reports"],
    },
  },
  withCatalogLabels<AdminDashboardTabDef>({
    id: "finance",
    labelKey: "admin_s7sc_tab_finance",
    shortKey: "admin_s7sc_tab_finance_short",
    metricIds: [
      "queue.user_charges",
      "finance.cash_in_today",
      "finance.commission_outstanding",
      "finance.commission_net",
      "queue.settlements_actionable",
    ],
    trend: "commission_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "point", labelKey: "admin_s7sc_sc_point", href: "/admin/advertising/charges?charge=point" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "cash", labelKey: "admin_s7sc_sc_cash", href: DELIVERY_AD_ADMIN_ROUTES.cashCharges }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "coin", labelKey: "admin_s7sc_sc_coin", href: "/admin/finance#coin-withdrawals" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "commission", labelKey: "admin_s7sc_sc_commission", href: "/admin/store-settlements" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "finance", labelKey: "admin_s7sc_sc_finance", href: "/admin/finance" }),
    ],
    pending: {
      kind: "categories",
      categories: ["user_charges", "cash_charges", "coin_withdrawals", "settlements_actionable"],
    },
  }),
  withCatalogLabels<AdminDashboardTabDef>({
    id: "ads_ops",
    labelKey: "admin_s7sc_tab_ads_ops",
    shortKey: "admin_s7sc_tab_ads_ops_short",
    // 어드민 감사 6단계: 「노출 대기」 지표 삭제 — 광고 화면(전체 광고)은 노출 대기를 노출 중에 합쳐 따로 여는 목록이 없다
    metricIds: ["ads.live", "ads.pending", "ads.scheduled", "ads.incomplete", "ads.hero_used"],
    trend: "ad_spend_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "workspace", labelKey: "admin_s7sc_sc_workspace", href: "/admin/advertising" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "applications", labelKey: "admin_s7sc_sc_applications", href: "/admin/advertising/approvals" }),
      // 어드민 감사 6단계: 옛 배달 광고 화면 `?view=actionable`(처리할 것)은 이동 중 버려졌다 → 배달 광고 범위판 승인 대기를 바로 연다
      withCatalogLabels<AdminDashboardShortcut>({ id: "delivery_ads", labelKey: "admin_s7sc_sc_delivery_ads", labelVars: { dipick: B.DIPICK }, href: "/admin/delivery/ads/approvals" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "popup", labelKey: "admin_s7sc_sc_popup", href: "/admin/advertising/ads?group=popup" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "events", labelKey: "admin_s7sc_sc_events", href: "/admin/platform-events" }),
    ],
    pending: {
      kind: "categories",
      categories: ["delivery_ad_ops", "feed_ad_requests", "platform_popup_pending", "partner_pending"],
    },
  }),
  withCatalogLabels<AdminDashboardTabDef>({
    id: "support",
    labelKey: "admin_s7sc_tab_support",
    shortKey: "admin_s7sc_tab_support_short",
    // 신고(거래·커뮤니티)는 「커뮤니티·거래」 탭, 탈퇴 요청은 「회원·고객」 탭 지표에 있다.
    metricIds: [
      "queue.support_actionable",
      "notifications.campaigns_failed",
      "notifications.campaigns_partially_failed",
      "notifications.campaigns_in_progress",
      "queue.orders_attention",
    ],
    trend: "support_cases_daily",
    shortcuts: [
      withCatalogLabels<AdminDashboardShortcut>({ id: "support", labelKey: "admin_s7sc_sc_support", href: "/admin/support?filter=ACTIONABLE#action-required" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "chat_reports", labelKey: "admin_s7sc_sc_chat_reports", href: "/admin/chats/reported?status=open" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "store_reports", labelKey: "admin_s7sc_sc_store_reports", href: "/admin/store-reports" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "notifications", labelKey: "admin_s7sc_sc_notifications", href: "/admin/notifications?tab=completed" }),
      withCatalogLabels<AdminDashboardShortcut>({ id: "calls", labelKey: "admin_s7sc_sc_calls", href: "/admin/chats/calls" }),
    ],
    pending: {
      kind: "categories",
      categories: ["support_actionable", "messenger_actionable", "store_reports", "store_inquiry_open"],
    },
  }),
];

export function getAdminDashboardTab(id: AdminDashboardTabId): AdminDashboardTabDef {
  const t = ADMIN_DASHBOARD_TABS.find((x) => x.id === id);
  if (!t) throw new Error(`unknown_admin_dashboard_tab:${id}`);
  return t;
}

/** 처리 대기 정렬 순위 (P0 → P3). */
export const ADMIN_QUEUE_PRIORITY_RANK: Readonly<Record<AdminActionQueuePriority, number>> = {
  P0_CRITICAL: 0,
  P1_ACTION_REQUIRED: 1,
  P2_INFORMATIONAL: 2,
  P3_SILENT: 3,
};
