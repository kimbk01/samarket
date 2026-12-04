/**
 * ADMIN ACTION QUEUE SSOT — “관리자가 지금 처리해야 하는 것”.
 *
 * Category contract (ownership · next actor · total membership · permission · hrefs)
 * = `lib/admin/admin-action-queue-registry.ts`. This file owns the COUNT predicates only.
 *
 * HARD LOCK (P0-A):
 *   ADMIN_Q = actionable business pending workload SUM (registry total categories)
 *   ADMIN_Q ≠ Member notification_events unread
 *   ADMIN_Q ≠ Admin “notification unread inbox”
 * Opening / viewing a pending row MUST NOT decrement Q (status unchanged).
 * Terminal statuses (approved / rejected / cancelled) leave Q.
 * on_hold remains actionable — Admin still must decide.
 *
 * Failure contract (R9): a category that could not be counted is `status: "unavailable"`
 * with `count: null` and `total_complete: false`. It is NEVER reported as 0.
 * Only an explicitly missing relation (42P01 / PGRST205 naming the source table) is
 * treated as "feature not deployed" → ok/0.
 *
 * DO NOT: invent queues · use /api/me/notifications as Admin ops inbox ·
 *         invent admin_ops_events table inside point CUT · merge A/B/OwnerC/AdminQ.
 */
import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  applyStoreApprovalStatusFilter,
  applySupportCaseTabFilter,
} from "@/lib/admin/metrics/admin-metric-filters";
import {
  ADMIN_ACTIONABLE_STORE_APPROVAL,
  CASH_CHARGE_ADMIN_ACTIONABLE,
  COIN_WITHDRAWAL_ADMIN_ACTIONABLE,
  COMMUNITY_REPORT_ADMIN_ACTIONABLE,
  DELIVERY_ALERT_ADMIN_ACTIONABLE,
  PARTNER_MEMBERSHIP_ADMIN_ACTIONABLE,
  POINT_CHARGE_ADMIN_ACTIONABLE,
  SETTLEMENT_REVIEW_ADMIN_ACTIONABLE,
  STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES,
  STORE_REPORT_ADMIN_ACTIONABLE,
} from "@/lib/admin/admin-ops-actionable-status";
import { REPORT_TABLE_ADMIN_ACTIONABLE, REPORT_TABLE_TARGET_COLUMN, reportTargetTypesFor } from "@/lib/admin/reports/report-target-registry";
import { ADMIN_SUPPORT_TAB_STATUSES } from "@/lib/support/support-case-types";
import {
  ADMIN_ACTION_QUEUE_REGISTRY,
  ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY,
  adminQueueCategoryPermitted,
  isAdminActionQueueTotalCategory,
  type AdminActionQueueCategory,
  type AdminActionQueueCategoryDef,
  type AdminActionQueueCategoryResult,
} from "@/lib/admin/admin-action-queue-registry";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import { resolveAdminOrderOpsPeriod } from "@/lib/admin/store-orders/admin-store-order-ops-contract";
import { DELIVERY_BANNER_CREATIVE_READINESS } from "@/lib/stores/advertising/delivery-ad-banner-creative-readiness";
import { OWNER_EVENT_PROMO_PENDING_STATUSES } from "@/lib/platform-event-owner-requests/types";

export {
  ADMIN_ACTION_QUEUE_META,
  type AdminActionQueueCategory,
  type AdminActionQueuePriority,
  type AdminActionQueueRtPolicy,
} from "@/lib/admin/admin-action-queue-registry";

/** Member Point charge rows that still need Admin action. (= 처리 대기 단일 정의 `POINT_CHARGE_ADMIN_ACTIONABLE`) */
export const USER_CHARGE_ACTIONABLE_STATUSES = POINT_CHARGE_ADMIN_ACTIONABLE;

/**
 * Archived store-credit charge rows that still need Admin action.
 * Must stay aligned with PENDING_CHARGE_STATUSES (owner deposit UI) — 같은 충전 신청 상태 체계라 같은 상수.
 */
export const STORE_CHARGE_ACTIONABLE_STATUSES = POINT_CHARGE_ADMIN_ACTIONABLE;

/**
 * Store orders the ADMIN must act on: operational exceptions only — the attention flag on an order
 * that is neither closed nor waiting on the store owner's decision (cancel/refund requests are the
 * store's work since 3단계). Same predicate as admin_store_orders_page `queue=admin_attention`.
 */
export const STORE_ORDER_ADMIN_QUEUE_OR_FILTER =
  `and(needs_admin_attention.eq.true,order_status.not.in.(${STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES.join(",")}))`;

/**
 * 처리 필요 주문 = 최근 7일(마닐라, 주문 목록 `period=last_7_days` 와 같은 경계) — 배달 대시보드와 같은 기준.
 * 7일 초과 미종결 주문은 배달 대시보드 「운영 위험」에서 따로 센다 (현재 처리 업무로 세지 않음).
 */
export function storeOrderAdminQueueActiveFromIso(now: Date = new Date()): string {
  return String(resolveAdminOrderOpsPeriod("last_7_days", null, null, now).fromIso);
}

/** 배달 운영 알림 「미처리」 = 목록 기본 탭과 같은 상태 (단일 정의 `DELIVERY_ALERT_ADMIN_ACTIONABLE`). */
export const DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES = DELIVERY_ALERT_ADMIN_ACTIONABLE;

/**
 * 승인 대기 화면이 보이는 승인 종류(`isAdsConsoleAwaitingApproval` · action-matrix `approval`) → 그 종류를 세는 처리 대기 칸.
 * DB 함수가 원천 표를 직접 센다(재감사 v2 5-2 · 원장 `admin_ads_ledger_rows` 전체 계산 없음). 판정은 원장과 같은 식이며
 * 운영 데이터 행 단위 대조로 증명했다(마이그레이션 20271204210000 머리말).
 * `admin-action-queue-count-list-parity.test.ts` 가 「승인 종류 전부 = 이 표의 합」을 강제한다.
 */
export const ADMIN_QUEUE_APPROVAL_KINDS = {
  delivery_ad_ops: ["delivery_banner", "delivery_sponsored"],
  feed_ad_requests: ["feed_member"],
  platform_popup_pending: ["popup_owner"],
  operator_popup_pending: ["popup_admin", "ptr"],
} as const satisfies Partial<Record<AdminActionQueueCategory, readonly string[]>>;
export const ADMIN_QUEUE_LEDGER_DELIVERY_KINDS = ADMIN_QUEUE_APPROVAL_KINDS.delivery_ad_ops;
export const ADMIN_QUEUE_LEDGER_POPUP_KIND = ADMIN_QUEUE_APPROVAL_KINDS.platform_popup_pending[0];
/** 사장님 이벤트 신청 처리 대기 = 목록 `?status=pending` 이 쓰는 같은 상수 (admin-review listAdmin…). */
export const EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES = OWNER_EVENT_PROMO_PENDING_STATUSES;

/** 커뮤니티 신고 목록이 다루는 대상 종류 = 신고 대상 등록부 (admin_community_report_groups_page 기본). */
export const COMMUNITY_REPORT_LISTED_TARGET_TYPES: readonly string[] = reportTargetTypesFor("community_reports", "community_reports");
const COMMUNITY_REPORT_SCAN_LIMIT = 2000;
/** 피드 광고 신고 표별 예비 조회 상한 (신고된 광고 목록 `sanction-reads` 와 같은 단위 = 광고 수) */
const FEED_AD_REPORT_SCAN_LIMIT = 2000;

export type AdminActionQueueCounts = {
  /** @deprecated AST-002 archive — not Cash; excluded from Action Center total (CUT E). */
  store_charges: number;
  /** Canonical Cash top-up pending (business_cash_charge_requests). */
  cash_charges: number;
  user_charges: number;
  feed_ad_requests: number;
  delivery_ad_ops: number;
  /** TRADE_PROMO_PENDING semantic */
  trade_promo_pending: number;
  /**
   * 거래글 신고 (`reports` 중 product·post·comment) = 거래 신고 화면 「거래글」 탭(scope 없음 기본). 대상 배치 = 신고 대상 등록부.
   */
  reports: number;
  /** 거래 회원 신고 (`reports` 중 user) = 거래 신고 화면 「회원」 탭 (`/admin/trade/reports?scope=user`) */
  trade_user_reports: number;
  store_reports: number;
  delivery_alerts: number;
  member_inquiry_open: number;
  /** A2-2 support_cases actionable (OPEN|WAITING_ADMIN) */
  support_actionable: number;
  /** Owner workload (monitoring) — not in total. */
  store_inquiry_open: number;
  platform_inquiry_open: number;
  community_reports: number;
  store_applications: number;
  /** ARO-AC-001 extensions */
  orders_attention: number;
  settlements_actionable: number;
  coin_withdrawals: number;
  platform_popup_pending: number;
  /** platform_event_owner_requests submitted|under_review */
  event_owner_requests: number;
  partner_pending: number;
  /** community_messenger_reports received|reviewing. */
  messenger_actionable: number;
  /** 모임 신고 received|reviewing (재감사 v2 1-1) */
  moim_reports: number;
  /** 거래 채팅 신고 = reports(chat_room·chat_message) + 옛 chat_reports (재감사 v2 §3) */
  trade_chat_reports: number;
  /** 처리 대기 신고가 있는 피드 광고 수 */
  feed_ad_reports: number;
  /** 운영자 팝업·당겨서 새로고침 검토 요청 */
  operator_popup_pending: number;
  /** 지급할 상품권 매출이 남은 매장 수 (재무 처리 대기와 같은 정의) */
  gift_payout_pending: number;
  /** 지급할 플랫폼 쿠폰 주문 수 */
  platform_coupon_payable: number;
  /** Σ ok counts of registry total categories visible to the caller. */
  total: number;
  /** false when any total category the caller may see is unavailable. */
  total_complete: boolean;
  /** Registry-ordered per-category results (status-aware). */
  categories: AdminActionQueueCategoryResult[];
  /**
   * Categories that failed to load (real error) — UI must not treat as “0 pending”.
   * Schema-missing optional tables stay quiet (count 0).
   */
  unavailable: string[];
  /** Legacy admin-bell shape (charges = cash+user; reports = reports+store_reports) */
  by_category: {
    charges: number;
    store_charges: number;
    cash_charges: number;
    user_charges: number;
    /** Legacy combined trade(거래글+회원) + store delivery reports */
    reports: number;
    trade_reports: number;
    store_reports: number;
    community_reports: number;
    /** /admin/reports unified queue (trade + community sources) */
    global_reports: number;
    store_applications: number;
    alerts: number;
    feed_ad_requests: number;
    delivery_ad_ops: number;
    trade_promo_pending: number;
    member_inquiry_open: number;
    support_actionable: number;
    store_inquiry_open: number;
    platform_inquiry_open: number;
    orders_attention: number;
    settlements_actionable: number;
    coin_withdrawals: number;
    platform_popup_pending: number;
    event_owner_requests: number;
    partner_pending: number;
    messenger_actionable: number;
    moim_reports: number;
    trade_chat_reports: number;
    feed_ad_reports: number;
    operator_popup_pending: number;
    gift_payout_pending: number;
    platform_coupon_payable: number;
  };
};

/** Caller visibility — mirrors requireAdminPermission (super admin sees everything). */
export type AdminActionQueuePermissionScope = {
  isSuperAdmin: boolean;
  permissions: readonly AdminPermissionKey[];
};

type QueryError = { message?: string; code?: string } | null | undefined;
type CountRes = { count?: number | null; error?: QueryError };

/**
 * True only when PostgREST/Postgres says the SOURCE RELATION itself is missing
 * (feature not deployed). Column errors, permission errors, timeouts → false.
 */
export function isMissingRelationError(error: QueryError, relation: string): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "");
  const namesRelation = new RegExp(`(^|[^a-z_])(public\\.)?${relation}([^a-z_]|$)`, "i").test(msg);
  if (!namesRelation) return false;
  if (code === "42P01" || code === "PGRST205") return true;
  return (
    new RegExp(`relation "(public\\.)?${relation}" does not exist`, "i").test(msg) ||
    new RegExp(`could not find the table '(public\\.)?${relation}'`, "i").test(msg)
  );
}

type Outcome = { status: "ok"; count: number } | { status: "unavailable" };

function countOutcome(res: CountRes, relation: string): Outcome {
  if (res.error) {
    if (isMissingRelationError(res.error, relation)) return { status: "ok", count: 0 };
    return { status: "unavailable" };
  }
  return { status: "ok", count: Math.max(0, Math.floor(Number(res.count) || 0)) };
}

/**
 * 커뮤니티 신고 = 대상 묶음 수 (목록 admin_community_report_groups_page 와 같은 단위).
 * RPC 는 숫자(count distinct)를, 표별 예비 조회는 행(target_type·target_id)을 준다.
 */
function communityReportGroupsOutcome(res: CountRes & { data?: unknown }): Outcome {
  if (res.error) {
    if (isMissingRelationError(res.error, "community_reports")) return { status: "ok", count: 0 };
    return { status: "unavailable" };
  }
  if (Array.isArray(res.data)) {
    if (res.data.length >= COMMUNITY_REPORT_SCAN_LIMIT) return { status: "unavailable" };
    const keys = new Set(
      res.data.map((row) => {
        const r = row as { target_type?: unknown; target_id?: unknown };
        return `${String(r.target_type ?? "")}:${String(r.target_id ?? "")}`;
      })
    );
    return { status: "ok", count: keys.size };
  }
  return { status: "ok", count: Math.max(0, Math.floor(Number(res.count) || 0)) };
}

const NOT_CONFIGURED: CountRes = { count: null, error: { message: "supabase_client_unavailable" } };

function permitted(
  def: AdminActionQueueCategoryDef,
  scope: AdminActionQueuePermissionScope | undefined
): boolean {
  if (!scope || scope.isSuperAdmin) return true;
  return adminQueueCategoryPermitted(def, (key) => adminPermissionKeyAllowed(scope.permissions, key));
}

/**
 * 전체 범위로 센 결과(공유 캐시)를 보는 사람 범위로 거른다 — 종(`permitted`)과 같은 판정.
 * 권한 밖 칸은 `forbidden`(숫자 없음). 배달 대시보드처럼 최고관리자 범위 캐시를 재사용하는 화면이 쓴다 (병합 전 재감사 2026-12-04 결함 4).
 */
export function restrictAdminQueueResultsToScope<T extends AdminActionQueueCategoryResult>(
  categories: readonly T[],
  scope: AdminActionQueuePermissionScope
): T[] {
  if (scope.isSuperAdmin) return [...categories];
  return categories.map((c) => {
    const def = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(c.key);
    if (!def || permitted(def, scope)) return c;
    return { ...c, count: null, status: "forbidden" as const };
  });
}

type QueueRes = CountRes & { data?: unknown };

/**
 * 처리 대기 칸 = DB 함수 `admin_action_queue_counts` 결과 키 (칸 이름과 같다).
 * 회원 문의·플랫폼 문의(옛 칸)는 세지 않는다(A2-2).
 */
const QUEUE_SOURCE_KEYS = [
  "store_charges",
  "cash_charges",
  "user_charges",
  "reports",
  "trade_user_reports",
  "store_reports",
  "delivery_alerts",
  "feed_ad_requests",
  "trade_promo_pending",
  "store_inquiry_open",
  "support_actionable",
  "community_reports",
  "store_applications",
  "delivery_ad_ops",
  "orders_attention",
  "settlements_actionable",
  "coin_withdrawals",
  "platform_popup_pending",
  "operator_popup_pending",
  "partner_pending",
  "messenger_actionable",
  "event_owner_requests",
  "moim_reports",
  "trade_chat_reports",
  "feed_ad_reports",
  "gift_payout_pending",
  "platform_coupon_payable",
] as const satisfies readonly AdminActionQueueCategory[];
type QueueSourceKey = (typeof QUEUE_SOURCE_KEYS)[number];
type QueueRows = Record<QueueSourceKey, QueueRes>;

/**
 * 표별 예비 경로가 셀 수 없는 칸 — 원장과 같은 판정(승인 대기 4칸)·매장별 계산(상품권·쿠폰)은 DB 함수에만 있다.
 * RPC 가 실패하거나 예전 함수가 이 키를 주지 않으면 「확인 불가」(0 아님).
 */
const RPC_ONLY_KEYS: ReadonlySet<QueueSourceKey> = new Set<QueueSourceKey>([
  "feed_ad_requests",
  "delivery_ad_ops",
  "platform_popup_pending",
  "operator_popup_pending",
  "gift_payout_pending",
  "platform_coupon_payable",
]);

const RPC_ONLY_UNAVAILABLE: QueueRes = { count: null, error: { message: "admin_action_queue_counts_rpc_only" } };

/**
 * 광고 원장 「승인 대기」 판정(`admin_ads_map_raw_ops(order_status) = 'pending'`, DB 20270601100300)을 PostgREST 거름으로.
 * 원장 판정 순서: 빈 값 → 종료 · archiv/deleted/삭제 → 보관 · draft/임시 → 초안 ·
 * pending/review/submitted(·한국어 대기/검토) 포함 또는 held → 승인 대기. (아래 `.or` = 승인 대기 조건, `.not(... ilike)` = 앞 단계 제외)
 * 상위노출 주문 상태는 영어 값만 쓴다(`PointPromotionOrderStatus`) — 원장 판정의 한국어 패턴은 이 표에 해당 값이 없어 생략.
 */
const ADS_RAW_OPS_PENDING_OR_FILTER =
  "order_status.ilike.*pending*,order_status.ilike.*review*,order_status.ilike.*submitted*,order_status.ilike.held";

/**
 * 거래 상위노출 「검토 대기」 = 처리 대기 칸 `trade_promo_pending` 과 같은 원장 판정 · 삭제 제외 (재감사 v2 §3 —
 * 거래 대시보드 `trade-metrics` 도 이 함수만 쓴다).
 */
export function countTradePromoPendingHead(sb: SupabaseClient<any>): PromiseLike<CountRes> {
  return sb
    .from("point_promotion_orders")
    .select("id", { count: "exact", head: true })
    .eq("domain", "trade")
    .or(ADS_RAW_OPS_PENDING_OR_FILTER)
    .not("order_status", "ilike", "*archiv*")
    .not("order_status", "ilike", "*deleted*")
    .not("order_status", "ilike", "*draft*")
    .is("deleted_at", null) as unknown as PromiseLike<CountRes>;
}

function reportsHead(sb: SupabaseClient<any>, targetTypes: readonly string[]): PromiseLike<CountRes> {
  return sb
    .from("reports")
    .select("id", { count: "exact", head: true })
    .in("status", [...REPORT_TABLE_ADMIN_ACTIONABLE.reports])
    .in("target_type", [...targetTypes]) as unknown as PromiseLike<CountRes>;
}

/** 거래 채팅 신고 = 통합 `reports`(채팅 대상) + 옛 `chat_reports` — 두 표 합 (하나라도 실패면 확인 불가) */
async function countTradeChatReportsLegacy(sb: SupabaseClient<any>): Promise<CountRes> {
  const [a, b] = await Promise.all([
    reportsHead(sb, reportTargetTypesFor("reports", "trade_chat_reports")),
    sb
      .from("chat_reports")
      .select("id", { count: "exact", head: true })
      .in("status", [...REPORT_TABLE_ADMIN_ACTIONABLE.chat_reports])
      .in(REPORT_TABLE_TARGET_COLUMN.chat_reports ?? "report_type", [...reportTargetTypesFor("chat_reports", "trade_chat_reports")]) as unknown as PromiseLike<CountRes>,
  ]);
  const oa = countOutcome(a, "reports");
  const ob = countOutcome(b, "chat_reports");
  if (oa.status !== "ok" || ob.status !== "ok") return { count: null, error: { message: "trade_chat_reports_unavailable" } };
  return { count: oa.count + ob.count, error: null };
}

/** 피드 광고 신고 = 처리 대기 신고가 있는 광고 수 (신고된 광고 목록과 같은 단위) */
async function countFeedAdReportsLegacy(sb: SupabaseClient<any>): Promise<CountRes> {
  const res = (await sb
    .from("reports")
    .select("target_id")
    .in("status", [...REPORT_TABLE_ADMIN_ACTIONABLE.reports])
    .in("target_type", [...reportTargetTypesFor("reports", "feed_ad_reports")])
    .limit(FEED_AD_REPORT_SCAN_LIMIT)) as { data?: unknown; error?: QueryError };
  if (res.error) return { count: null, error: res.error };
  const rows = Array.isArray(res.data) ? res.data : [];
  if (rows.length >= FEED_AD_REPORT_SCAN_LIMIT) return { count: null, error: { message: "feed_ad_reports_scan_cap" } };
  return { count: new Set(rows.map((r) => String((r as { target_id?: unknown }).target_id ?? ""))).size, error: null };
}

const HEAD = { count: "exact" as const, head: true };

type LegacyCounter = (stores: SupabaseClient<any>, notes: SupabaseClient<any>) => PromiseLike<QueueRes>;

/** 표별 예비 조회 — RPC 실패(또는 예전 함수에 없는 키) 때 그 칸만 이 경로로 센다. 인자는 RPC 와 같은 상수. */
const LEGACY_COUNTERS: Partial<Record<QueueSourceKey, LegacyCounter>> = {
  store_charges: (s) =>
    s.from("store_point_charge_requests").select("id", HEAD).in("request_status", [...STORE_CHARGE_ACTIONABLE_STATUSES]),
  cash_charges: (s) =>
    s.from("business_cash_charge_requests").select("id", HEAD).in("status", [...CASH_CHARGE_ADMIN_ACTIONABLE]),
  user_charges: (s) =>
    s.from("point_charge_requests").select("id", HEAD).in("request_status", [...USER_CHARGE_ACTIONABLE_STATUSES]),
  reports: (s) => reportsHead(s, reportTargetTypesFor("reports", "reports")),
  trade_user_reports: (s) => reportsHead(s, reportTargetTypesFor("reports", "trade_user_reports")),
  store_reports: (s) =>
    s
      .from("store_reports")
      .select("id", HEAD)
      .in("status", [...STORE_REPORT_ADMIN_ACTIONABLE])
      .in("target_type", [...reportTargetTypesFor("store_reports", "store_reports")]),
  delivery_alerts: (s) =>
    s
      .from("delivery_operation_alert_events")
      .select("id", HEAD)
      .in("event_status", [...DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES]),
  trade_promo_pending: (s) => countTradePromoPendingHead(s),
  store_inquiry_open: (s) => s.from("store_inquiries").select("id", HEAD).eq("status", "open"),
  support_actionable: (_s, n) => applySupportCaseTabFilter(n.from("support_cases").select("id", HEAD), "ACTIONABLE"),
  community_reports: (_s, n) =>
    n
      .from("community_reports")
      .select("target_type, target_id")
      .in("status", [...COMMUNITY_REPORT_ADMIN_ACTIONABLE])
      .in("target_type", [...COMMUNITY_REPORT_LISTED_TARGET_TYPES])
      .limit(COMMUNITY_REPORT_SCAN_LIMIT),
  store_applications: (s) =>
    applyStoreApprovalStatusFilter(s.from("stores").select("id", HEAD), "actionable").neq("store_kind", "sample"),
  orders_attention: (s) =>
    s
      .from("store_orders")
      .select("id", HEAD)
      .or(STORE_ORDER_ADMIN_QUEUE_OR_FILTER)
      .gte("created_at", storeOrderAdminQueueActiveFromIso()),
  settlements_actionable: (s) =>
    s
      .from("store_sale_fee_obligations")
      .select("id", HEAD)
      .in("adjustment_status", [...SETTLEMENT_REVIEW_ADMIN_ACTIONABLE]),
  coin_withdrawals: (s) =>
    s.from("coin_withdrawal_requests").select("id", HEAD).in("status", [...COIN_WITHDRAWAL_ADMIN_ACTIONABLE]),
  partner_pending: (s) =>
    s.from("delivery_ad_partner_memberships").select("id", HEAD).in("status", [...PARTNER_MEMBERSHIP_ADMIN_ACTIONABLE]),
  messenger_actionable: (_s, n) =>
    n
      .from("community_messenger_reports")
      .select("id", HEAD)
      .in("status", [...REPORT_TABLE_ADMIN_ACTIONABLE.community_messenger_reports]),
  event_owner_requests: (s) =>
    s
      .from("platform_event_owner_requests")
      .select("id", HEAD)
      .in("request_status", [...EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES]),
  moim_reports: (_s, n) =>
    n.from("moim_reports").select("id", HEAD).in("status", [...REPORT_TABLE_ADMIN_ACTIONABLE.moim_reports]),
  trade_chat_reports: (s) => countTradeChatReportsLegacy(s),
  feed_ad_reports: (s) => countFeedAdReportsLegacy(s),
};

function legacyCount(
  key: QueueSourceKey,
  storesSb: SupabaseClient<any> | null,
  notesSb: SupabaseClient<any> | null
): Promise<QueueRes> {
  const counter = LEGACY_COUNTERS[key];
  if (!counter) return Promise.resolve(RPC_ONLY_KEYS.has(key) ? RPC_ONLY_UNAVAILABLE : NOT_CONFIGURED);
  if (!storesSb || !notesSb) return Promise.resolve(NOT_CONFIGURED);
  // 한 칸이 예외를 던져도 종 전체가 아니라 그 칸만 확인 불가
  return Promise.resolve(counter(storesSb, notesSb)).catch(() => ({
    count: null,
    error: { message: "admin_action_queue_legacy_count_failed" },
  }));
}

async function loadAdminActionQueueRowsLegacy(
  storesSb: SupabaseClient<any> | null,
  notesSb: SupabaseClient<any> | null,
  keys: readonly QueueSourceKey[] = QUEUE_SOURCE_KEYS
): Promise<Partial<QueueRows>> {
  const results = await Promise.all(keys.map((k) => legacyCount(k, storesSb, notesSb)));
  return Object.fromEntries(keys.map((k, i) => [k, results[i]])) as Partial<QueueRows>;
}

/**
 * RPC 인자 — 모든 상태·대상 종류는 단일 정의(처리 대기 상태 상수 · 신고 대상 등록부)에서만 만든다.
 * 목록 화면 기본 거름도 같은 상수를 쓴다(`dashboard-link-filter-contract.test.ts`).
 */
export function buildAdminActionQueueCountsRpcParams(now: Date = new Date()): Record<string, unknown> {
  return {
    store_charge_statuses: [...STORE_CHARGE_ACTIONABLE_STATUSES],
    cash_charge_status: CASH_CHARGE_ADMIN_ACTIONABLE[0],
    user_charge_statuses: [...USER_CHARGE_ACTIONABLE_STATUSES],
    trade_report_statuses: [...REPORT_TABLE_ADMIN_ACTIONABLE.reports],
    trade_report_target_types: reportTargetTypesFor("reports", "reports"),
    trade_user_report_target_types: reportTargetTypesFor("reports", "trade_user_reports"),
    trade_chat_report_target_types: reportTargetTypesFor("reports", "trade_chat_reports"),
    chat_report_statuses: [...REPORT_TABLE_ADMIN_ACTIONABLE.chat_reports],
    chat_report_target_types: reportTargetTypesFor("chat_reports", "trade_chat_reports"),
    feed_ad_report_target_types: reportTargetTypesFor("reports", "feed_ad_reports"),
    store_report_status: STORE_REPORT_ADMIN_ACTIONABLE[0],
    store_report_target_types: reportTargetTypesFor("store_reports", "store_reports"),
    delivery_alert_statuses: [...DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES],
    trade_promo_domain: "trade",
    store_inquiry_status: "open",
    support_statuses: ADMIN_SUPPORT_TAB_STATUSES.ACTIONABLE ? [...ADMIN_SUPPORT_TAB_STATUSES.ACTIONABLE] : null,
    community_report_statuses: [...REPORT_TABLE_ADMIN_ACTIONABLE.community_reports],
    community_report_target_types: [...COMMUNITY_REPORT_LISTED_TARGET_TYPES],
    moim_report_statuses: [...REPORT_TABLE_ADMIN_ACTIONABLE.moim_reports],
    store_approval_statuses: [...ADMIN_ACTIONABLE_STORE_APPROVAL],
    /** 원장 admin_ads_ledger_rows 의 배너 준비 기준 경로 (함수 안 기본값과 같은 값). */
    delivery_ad_pending_asset: DELIVERY_BANNER_CREATIVE_READINESS.pendingAssetPath,
    order_excluded_statuses: [...STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES],
    order_active_from: storeOrderAdminQueueActiveFromIso(now),
    settlement_status: SETTLEMENT_REVIEW_ADMIN_ACTIONABLE[0],
    coin_withdrawal_status: COIN_WITHDRAWAL_ADMIN_ACTIONABLE[0],
    partner_status: PARTNER_MEMBERSHIP_ADMIN_ACTIONABLE[0],
    messenger_report_statuses: [...REPORT_TABLE_ADMIN_ACTIONABLE.community_messenger_reports],
    event_owner_request_statuses: [...EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES],
    /** 상품권 지급·플랫폼 쿠폰 = 재무 처리 대기(`admin_finance_queue_counts`)와 같은 매장 범위 — 시험 매장 제외 */
    gift_include_test: false,
  };
}

/**
 * null = RPC 자체 실패 → 호출자가 표별 조회. 키가 없는 칸(예전 함수)은 그 칸만 표별 조회(원장·매장별 칸은 확인 불가).
 * 숫자가 아닌 값(DB 함수가 그 블록에서 오류 → null) = 그 칸만 확인 불가.
 */
async function loadAdminActionQueueRowsViaRpc(
  storesSb: SupabaseClient<any>,
  notesSb: SupabaseClient<any> | null
): Promise<QueueRows | null> {
  if (typeof (storesSb as { rpc?: unknown }).rpc !== "function") return null;
  let data: unknown;
  try {
    const res = await (storesSb as any).rpc("admin_action_queue_counts", { p: buildAdminActionQueueCountsRpcParams() });
    if (res.error) return null;
    data = res.data;
  } catch {
    /** 호출 자체가 던져도(네트워크 등) 관리자 종 전체 실패가 아니라 기존 표별 조회로 */
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const unavailable = { message: "admin_action_queue_counts_category_unavailable" };
  /**
   * 예전 DB 함수는 `reports` 를 product·post 만 세고 새 칸 키가 없다 → 새 칸이 하나라도 없으면(= 예전 함수)
   * 키 없는 칸과 `reports` 를 표별 조회로 다시 센다(목록과 같은 값). 새 함수(20271204210000)가 적용되면 이 분기는 타지 않는다.
   */
  const missing = QUEUE_SOURCE_KEYS.filter((k) => !(k in row));
  const recountKeys: QueueSourceKey[] = missing.length > 0 && !missing.includes("reports") ? [...missing, "reports"] : missing;
  const recounted = recountKeys.length > 0 ? await loadAdminActionQueueRowsLegacy(storesSb, notesSb, recountKeys) : {};
  return Object.fromEntries(
    QUEUE_SOURCE_KEYS.map((key) => {
      const re = (recounted as Partial<QueueRows>)[key];
      if (re) return [key, re];
      const v = row[key];
      return [key, typeof v === "number" ? { count: v, error: null } : { count: null, error: unavailable }];
    })
  ) as QueueRows;
}

/** 칸 → 없는 표 판정에 쓰는 원천 표 이름 (feature not deployed = 0) */
const QUEUE_SOURCE_RELATION: Record<QueueSourceKey, string> = {
  store_charges: "store_point_charge_requests",
  cash_charges: "business_cash_charge_requests",
  user_charges: "point_charge_requests",
  reports: "reports",
  trade_user_reports: "reports",
  store_reports: "store_reports",
  delivery_alerts: "delivery_operation_alert_events",
  feed_ad_requests: "feed_ad_requests",
  trade_promo_pending: "point_promotion_orders",
  store_inquiry_open: "store_inquiries",
  support_actionable: "support_cases",
  community_reports: "community_reports",
  store_applications: "stores",
  delivery_ad_ops: "store_paid_ad_campaigns",
  orders_attention: "store_orders",
  settlements_actionable: "store_sale_fee_obligations",
  coin_withdrawals: "coin_withdrawal_requests",
  platform_popup_pending: "platform_popup_campaigns",
  operator_popup_pending: "platform_popup_campaigns",
  partner_pending: "delivery_ad_partner_memberships",
  messenger_actionable: "community_messenger_reports",
  event_owner_requests: "platform_event_owner_requests",
  moim_reports: "moim_reports",
  trade_chat_reports: "chat_reports",
  feed_ad_reports: "reports",
  gift_payout_pending: "gift_certificate_issuances",
  platform_coupon_payable: "store_orders",
};

/**
 * Durable ADMIN ACTION QUEUE counts — shared by /api/admin/admin-bell, CP overview,
 * and domain dashboards. Pass `permissionScope` for caller-scoped surfaces (Bell/CP).
 */
export async function loadAdminActionQueueCounts(input: {
  storesSb: SupabaseClient<any> | null;
  notesSb: SupabaseClient<any> | null;
  permissionScope?: AdminActionQueuePermissionScope;
}): Promise<AdminActionQueueCounts> {
  const { storesSb, notesSb, permissionScope } = input;
  /**
   * 관리자 종 1회 조회 (docs/audit/supabase-request-fanout-full-root-cause-2026-11-01.md 순서 1):
   * 모든 칸을 `admin_action_queue_counts` 1회로. 조건값은 위 단일 정의 상수·신고 대상 등록부 그대로 넘긴다.
   * RPC 자체가 실패하면 표별 조회(`loadAdminActionQueueRowsLegacy`) — 원장·매장별 칸은 확인 불가.
   */
  const viaRpc = storesSb && notesSb ? await loadAdminActionQueueRowsViaRpc(storesSb, notesSb) : null;
  const rows = (viaRpc ?? (await loadAdminActionQueueRowsLegacy(storesSb, notesSb))) as QueueRows;

  const LEGACY_ZERO: Outcome = { status: "ok", count: 0 };
  const sourced = Object.fromEntries(
    QUEUE_SOURCE_KEYS.map((key) => {
      const res = rows[key] ?? NOT_CONFIGURED;
      if (res === RPC_ONLY_UNAVAILABLE) return [key, { status: "unavailable" } as Outcome];
      return [
        key,
        key === "community_reports" ? communityReportGroupsOutcome(res) : countOutcome(res, QUEUE_SOURCE_RELATION[key]),
      ];
    })
  ) as Record<QueueSourceKey, Outcome>;

  const outcomes: Record<AdminActionQueueCategory, Outcome> = {
    ...sourced,
    member_inquiry_open: LEGACY_ZERO, // A2-2: legacy Care removed from actionable queue
    platform_inquiry_open: LEGACY_ZERO, // A2-2: legacy platform inbox archive only
  };

  const categories: AdminActionQueueCategoryResult[] = ADMIN_ACTION_QUEUE_REGISTRY.map((def) => {
    const inTotal = isAdminActionQueueTotalCategory(def);
    if (!permitted(def, permissionScope)) {
      return {
        key: def.key,
        count: null,
        status: "forbidden",
        inTotal,
        nextActor: def.nextActor,
        listHref: def.listHref,
      };
    }
    const o = outcomes[def.key];
    return {
      key: def.key,
      count: o.status === "ok" ? o.count : null,
      status: o.status,
      inTotal,
      nextActor: def.nextActor,
      listHref: def.listHref,
    };
  });

  let total = 0;
  let totalComplete = true;
  for (const c of categories) {
    if (!c.inTotal || c.status === "forbidden") continue;
    if (c.status === "unavailable") {
      totalComplete = false;
      continue;
    }
    total += c.count ?? 0;
  }

  /** Flat legacy fields: visible ok count, else 0 (status lives in `categories`). */
  const n = (key: AdminActionQueueCategory): number => {
    const c = categories.find((x) => x.key === key);
    return c && c.status === "ok" ? c.count ?? 0 : 0;
  };

  const unavailable = categories.filter((c) => c.status === "unavailable").map((c) => c.key);

  const cash_charges = n("cash_charges");
  const user_charges = n("user_charges");
  const reports = n("reports");
  const trade_user_reports = n("trade_user_reports");
  const store_reports = n("store_reports");
  const community_reports = n("community_reports");

  return {
    store_charges: n("store_charges"),
    cash_charges,
    user_charges,
    feed_ad_requests: n("feed_ad_requests"),
    delivery_ad_ops: n("delivery_ad_ops"),
    trade_promo_pending: n("trade_promo_pending"),
    reports,
    trade_user_reports,
    store_reports,
    delivery_alerts: n("delivery_alerts"),
    member_inquiry_open: n("member_inquiry_open"),
    support_actionable: n("support_actionable"),
    store_inquiry_open: n("store_inquiry_open"),
    platform_inquiry_open: n("platform_inquiry_open"),
    community_reports,
    store_applications: n("store_applications"),
    orders_attention: n("orders_attention"),
    settlements_actionable: n("settlements_actionable"),
    coin_withdrawals: n("coin_withdrawals"),
    platform_popup_pending: n("platform_popup_pending"),
    event_owner_requests: n("event_owner_requests"),
    partner_pending: n("partner_pending"),
    messenger_actionable: n("messenger_actionable"),
    moim_reports: n("moim_reports"),
    trade_chat_reports: n("trade_chat_reports"),
    feed_ad_reports: n("feed_ad_reports"),
    operator_popup_pending: n("operator_popup_pending"),
    gift_payout_pending: n("gift_payout_pending"),
    platform_coupon_payable: n("platform_coupon_payable"),
    total,
    total_complete: totalComplete,
    categories,
    unavailable,
    by_category: {
      charges: cash_charges + user_charges,
      store_charges: n("store_charges"),
      cash_charges,
      user_charges,
      // 옛 종 형태 — 거래 신고 = 거래글 + 회원 (둘로 나눠도 합계가 줄지 않게)
      reports: reports + trade_user_reports + store_reports,
      trade_reports: reports + trade_user_reports,
      store_reports,
      community_reports,
      global_reports: reports + trade_user_reports + community_reports,
      store_applications: n("store_applications"),
      alerts: n("delivery_alerts"),
      feed_ad_requests: n("feed_ad_requests"),
      delivery_ad_ops: n("delivery_ad_ops"),
      trade_promo_pending: n("trade_promo_pending"),
      member_inquiry_open: n("member_inquiry_open"),
      support_actionable: n("support_actionable"),
      store_inquiry_open: n("store_inquiry_open"),
      platform_inquiry_open: n("platform_inquiry_open"),
      orders_attention: n("orders_attention"),
      settlements_actionable: n("settlements_actionable"),
      coin_withdrawals: n("coin_withdrawals"),
      platform_popup_pending: n("platform_popup_pending"),
      event_owner_requests: n("event_owner_requests"),
      partner_pending: n("partner_pending"),
      messenger_actionable: n("messenger_actionable"),
      moim_reports: n("moim_reports"),
      trade_chat_reports: n("trade_chat_reports"),
      feed_ad_reports: n("feed_ad_reports"),
      operator_popup_pending: n("operator_popup_pending"),
      gift_payout_pending: n("gift_payout_pending"),
      platform_coupon_payable: n("platform_coupon_payable"),
    },
  };
}
