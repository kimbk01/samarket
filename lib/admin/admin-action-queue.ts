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
import { projectFeedAdOpsProductStatus } from "@/lib/ads/feed-ad-ops-presentation";
import {
  applyStoreApprovalStatusFilter,
  applySupportCaseTabFilter,
} from "@/lib/admin/metrics/admin-metric-filters";
import {
  ADMIN_ACTIONABLE_STORE_APPROVAL,
  COMMUNITY_REPORT_ADMIN_ACTIONABLE,
  STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES,
  TRADE_REPORT_ADMIN_ACTIONABLE,
} from "@/lib/admin/admin-ops-actionable-status";
import { ADMIN_SUPPORT_TAB_STATUSES } from "@/lib/support/support-case-types";
import {
  ADMIN_ACTION_QUEUE_REGISTRY,
  isAdminActionQueueTotalCategory,
  type AdminActionQueueCategory,
  type AdminActionQueueCategoryResult,
} from "@/lib/admin/admin-action-queue-registry";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import { resolveAdminOrderOpsPeriod } from "@/lib/admin/store-orders/admin-store-order-ops-contract";
import { DELIVERY_BANNER_CREATIVE_READINESS } from "@/lib/stores/advertising/delivery-ad-banner-creative-readiness";
import { OWNER_EVENT_PROMO_PENDING_STATUSES } from "@/lib/platform-event-owner-requests/types";
import { TRADE_REPORT_SCOPE_TARGET_TYPES } from "@/lib/admin/trade-admin/trade-report-scope";

export {
  ADMIN_ACTION_QUEUE_META,
  type AdminActionQueueCategory,
  type AdminActionQueuePriority,
  type AdminActionQueueRtPolicy,
} from "@/lib/admin/admin-action-queue-registry";

/** Member Point charge rows that still need Admin action. */
export const USER_CHARGE_ACTIONABLE_STATUSES = [
  "pending",
  "waiting_confirm",
  "on_hold",
] as const;

/**
 * Archived store-credit charge rows that still need Admin action.
 * Must stay aligned with PENDING_CHARGE_STATUSES (owner deposit UI).
 */
export const STORE_CHARGE_ACTIONABLE_STATUSES = [
  "pending",
  "waiting_confirm",
  "on_hold",
] as const;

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

/** feed_ad_requests are projected in JS; cap guards the scan and is surfaced when hit. */
const FEED_AD_SCAN_LIMIT = 2000;

/**
 * 배달 운영 알림 「미처리」 = 목록 기본 탭과 같은 상태 (open·acknowledged·muted — muted 는 소리만 끈 미종결 건).
 * 감사 2026-11-24: 숫자는 muted 를 빼고 목록은 넣어 어긋났다.
 */
export const DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES = ["open", "acknowledged", "muted"] as const;

/**
 * 배달 광고 운영 · 팝업 승인 대기 = 승인 대기 화면과 같은 원장(admin_ads_ledger_rows)·같은 거름
 * (status_tab pending · 삭제 제외). DB 20271202170000 · 감사 v3 6-1 · Owner 승인 2026-12-02.
 */
export const ADMIN_QUEUE_LEDGER_DELIVERY_KINDS = ["delivery_banner", "delivery_sponsored"] as const;
export const ADMIN_QUEUE_LEDGER_POPUP_KIND = "popup_owner" as const;
/** 사장님 이벤트 신청 처리 대기 = 목록 `?status=pending` 이 쓰는 같은 상수 (admin-review listAdmin…). */
export const EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES = OWNER_EVENT_PROMO_PENDING_STATUSES;

/** 커뮤니티 신고 목록이 다루는 대상 종류 (admin_community_report_groups_page 기본). */
export const COMMUNITY_REPORT_LISTED_TARGET_TYPES = ["post", "comment", "user"] as const;
const COMMUNITY_REPORT_SCAN_LIMIT = 2000;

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
   * 거래글 신고 (`reports` 중 product·post) = 거래 신고 화면 「거래글」 탭(scope 없음 기본). 회원 신고는 `trade_user_reports`,
   * 채팅 대상(chat_room·chat_message)은 채팅 신고 큐, feed_ad·comment 는 전체 신고함 (관리자 감사 3단계 · DB 20271203150000).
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
  /** community_messenger_reports received|reviewing (trade chat_room reports are owned by `reports`). */
  messenger_actionable: number;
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
  required: AdminPermissionKey | null,
  scope: AdminActionQueuePermissionScope | undefined
): boolean {
  if (!required || !scope || scope.isSuperAdmin) return true;
  return adminPermissionKeyAllowed(scope.permissions, required);
}

type QueueRows = [
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  FeedRowsRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
  CountRes,
];

type FeedRowsRes = { data: unknown[] | null; error: QueryError };

/**
 * 표별 예비 경로(RPC 실패 때만)의 배달 광고 운영 · 팝업 승인 대기 — 승인 대기 화면과 같은 원장 함수를 1회 불러
 * 두 숫자를 함께 센다 (RPC 블록과 같은 거름). 행이 배열이 아니면 둘 다 확인 불가.
 */
async function countLedgerPendingLegacy(sb: SupabaseClient<any>): Promise<[CountRes, CountRes]> {
  const fail = (error: QueryError): [CountRes, CountRes] => [
    { count: null, error },
    { count: null, error },
  ];
  if (typeof (sb as { rpc?: unknown }).rpc !== "function") return [NOT_CONFIGURED, NOT_CONFIGURED];
  try {
    const rpc = (sb as unknown as {
      rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data?: unknown; error?: QueryError }>;
    }).rpc.bind(sb);
    const res = await rpc("admin_ads_ledger_rows", {
      p_popup_winner_ids: [] as string[],
      p_pending_asset: DELIVERY_BANNER_CREATIVE_READINESS.pendingAssetPath,
      p_now: new Date().toISOString(),
      p_include_deleted: true,
    });
    if (res.error) return fail(res.error);
    if (!Array.isArray(res.data)) return fail({ message: "ads_ledger_unavailable" });
    const deliveryKinds: readonly string[] = ADMIN_QUEUE_LEDGER_DELIVERY_KINDS;
    let delivery = 0;
    let popup = 0;
    for (const row of res.data) {
      const r = row as { kind?: unknown; status_tab?: unknown; deleted?: unknown };
      if (r.status_tab !== "pending" || r.deleted === true) continue;
      const kind = String(r.kind ?? "");
      if (deliveryKinds.includes(kind)) delivery += 1;
      else if (kind === ADMIN_QUEUE_LEDGER_POPUP_KIND) popup += 1;
    }
    return [
      { count: delivery, error: null },
      { count: popup, error: null },
    ];
  } catch {
    return fail({ message: "ads_ledger_unavailable" });
  }
}

/**
 * 광고 원장 「승인 대기」 판정(`admin_ads_map_raw_ops(order_status) = 'pending'`, DB 20270601100300)을 PostgREST 거름으로 —
 * 표별 예비 경로 전용. 원장 판정 순서: 빈 값 → 종료 · archiv/deleted/삭제 → 보관 · draft/임시 → 초안 ·
 * pending/review/submitted(·한국어 대기/검토) 포함 또는 held → 승인 대기. (아래 `.or` = 승인 대기 조건, `.not(... ilike)` = 앞 단계 제외)
 * 상위노출 주문 상태는 영어 값만 쓴다(`PointPromotionOrderStatus`) — 원장 판정의 한국어 패턴은 이 표에 해당 값이 없어 생략.
 */
const ADS_RAW_OPS_PENDING_OR_FILTER =
  "order_status.ilike.*pending*,order_status.ilike.*review*,order_status.ilike.*submitted*,order_status.ilike.held";

function tradeReportsHead(sb: SupabaseClient<any>, targetTypes: readonly string[]): PromiseLike<CountRes> {
  return sb
    .from("reports")
    .select("id", { count: "exact", head: true })
    .in("status", [...TRADE_REPORT_ADMIN_ACTIONABLE])
    .in("target_type", [...targetTypes]) as unknown as PromiseLike<CountRes>;
}
/** 거래글 신고 (거래 신고 화면 「거래글」 탭) — 표별 조회 */
function countTradePostReportsLegacy(sb: SupabaseClient<any>): PromiseLike<CountRes> {
  return tradeReportsHead(sb, TRADE_REPORT_SCOPE_TARGET_TYPES.post);
}
/** 거래 회원 신고 (거래 신고 화면 「회원」 탭) — 표별 조회 */
function countTradeUserReportsLegacy(sb: SupabaseClient<any>): PromiseLike<CountRes> {
  return tradeReportsHead(sb, TRADE_REPORT_SCOPE_TARGET_TYPES.user);
}

/** 기존 표별 조회 — RPC 실패 시 같은 결과를 이 경로로 만든다. */
async function loadAdminActionQueueRowsLegacy(
  storesSb: SupabaseClient<any> | null,
  notesSb: SupabaseClient<any> | null
): Promise<QueueRows> {
  const head = { count: "exact" as const, head: true };
  const ledgerPending = storesSb ? countLedgerPendingLegacy(storesSb) : null;
  return (await Promise.all([
    storesSb
      ? storesSb
          .from("store_point_charge_requests")
          .select("id", head)
          .in("request_status", [...STORE_CHARGE_ACTIONABLE_STATUSES])
      : NOT_CONFIGURED,
    storesSb
      ? storesSb.from("business_cash_charge_requests").select("id", head).eq("status", "PENDING")
      : NOT_CONFIGURED,
    storesSb
      ? storesSb
          .from("point_charge_requests")
          .select("id", head)
          .in("request_status", [...USER_CHARGE_ACTIONABLE_STATUSES])
      : NOT_CONFIGURED,
    storesSb ? countTradePostReportsLegacy(storesSb) : NOT_CONFIGURED,
    storesSb ? storesSb.from("store_reports").select("id", head).eq("status", "open") : NOT_CONFIGURED,
    storesSb
      ? storesSb
          .from("delivery_operation_alert_events")
          .select("id", head)
          .in("event_status", [...DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES])
      : NOT_CONFIGURED,
    storesSb
      ? storesSb
          .from("feed_ad_requests")
          .select("id, status, start_at, end_at")
          .eq("status", "pending_review")
          // 삭제된 신청 제외 (RPC 는 삭제된 연결 캠페인도 뺀다 — 표별 조회는 예비 경로라 신청 행만)
          .is("deleted_at", null)
          .limit(FEED_AD_SCAN_LIMIT)
      : Promise.resolve({ data: null as unknown[] | null, error: NOT_CONFIGURED.error }),
    storesSb
      ? storesSb
          .from("point_promotion_orders")
          .select("id", head)
          .eq("domain", "trade")
          .or(ADS_RAW_OPS_PENDING_OR_FILTER)
          .not("order_status", "ilike", "*archiv*")
          .not("order_status", "ilike", "*deleted*")
          .not("order_status", "ilike", "*draft*")
          .is("deleted_at", null)
      : NOT_CONFIGURED,
    storesSb ? storesSb.from("store_inquiries").select("id", head).eq("status", "open") : NOT_CONFIGURED,
    notesSb
      ? applySupportCaseTabFilter(notesSb.from("support_cases").select("id", head), "ACTIONABLE")
      : NOT_CONFIGURED,
    notesSb
      ? notesSb
          .from("community_reports")
          .select("target_type, target_id")
          .in("status", [...COMMUNITY_REPORT_ADMIN_ACTIONABLE])
          .in("target_type", [...COMMUNITY_REPORT_LISTED_TARGET_TYPES])
          .limit(COMMUNITY_REPORT_SCAN_LIMIT)
      : NOT_CONFIGURED,
    storesSb
      ? applyStoreApprovalStatusFilter(storesSb.from("stores").select("id", head), "actionable").neq(
          "store_kind",
          "sample"
        )
      : NOT_CONFIGURED,
    ledgerPending ? ledgerPending.then(([delivery]) => delivery) : NOT_CONFIGURED,
    storesSb
      ? storesSb
          .from("store_orders")
          .select("id", head)
          .or(STORE_ORDER_ADMIN_QUEUE_OR_FILTER)
          .gte("created_at", storeOrderAdminQueueActiveFromIso())
      : NOT_CONFIGURED,
    storesSb
      ? storesSb
          .from("store_sale_fee_obligations")
          .select("id", head)
          .eq("adjustment_status", "review_required")
      : NOT_CONFIGURED,
    storesSb
      ? storesSb.from("coin_withdrawal_requests").select("id", head).eq("status", "REQUESTED")
      : NOT_CONFIGURED,
    ledgerPending ? ledgerPending.then(([, popup]) => popup) : NOT_CONFIGURED,
    storesSb
      ? storesSb
          .from("delivery_ad_partner_memberships")
          .select("id", head)
          .eq("status", "PENDING_REVIEW")
      : NOT_CONFIGURED,
    notesSb
      ? notesSb
          .from("community_messenger_reports")
          .select("id", head)
          .in("status", ["received", "reviewing"])
      : NOT_CONFIGURED,
    storesSb
      ? storesSb
          .from("platform_event_owner_requests")
          .select("id", head)
          .in("request_status", [...EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES])
      : NOT_CONFIGURED,
    storesSb ? countTradeUserReportsLegacy(storesSb) : NOT_CONFIGURED,
  ])) as unknown as QueueRows;
}

/** RPC 결과 키 순서 = QueueRows 순서 (위 destructuring 과 같은 순서). */
const RPC_COUNT_KEYS = [
  "store_charges",
  "cash_charges",
  "user_charges",
  "reports",
  "store_reports",
  "delivery_alerts",
  "feed_ad_rows",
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
  "partner_pending",
  "messenger_actionable",
  "event_owner_requests",
  "trade_user_reports",
] as const;

export function buildAdminActionQueueCountsRpcParams(now: Date = new Date()): Record<string, unknown> {
  return {
    store_charge_statuses: [...STORE_CHARGE_ACTIONABLE_STATUSES],
    cash_charge_status: "PENDING",
    user_charge_statuses: [...USER_CHARGE_ACTIONABLE_STATUSES],
    trade_report_statuses: [...TRADE_REPORT_ADMIN_ACTIONABLE],
    /** 거래 신고 화면 「거래글」 탭과 같은 대상 종류 (DB 20271203150000 — 키가 없으면 함수 안 기본값 product·post) */
    trade_report_target_types: [...TRADE_REPORT_SCOPE_TARGET_TYPES.post],
    /** 거래 회원 신고 = 「회원」 탭 대상 (DB 20271203150000 · 키가 없으면 함수 안 기본값 user) */
    trade_user_report_target_types: [...TRADE_REPORT_SCOPE_TARGET_TYPES.user],
    store_report_status: "open",
    delivery_alert_statuses: [...DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES],
    feed_ad_status: "pending_review",
    feed_ad_scan_limit: FEED_AD_SCAN_LIMIT,
    trade_promo_domain: "trade",
    /** 예전 함수(20271202170000)만 읽는다 — 새 함수는 원장 판정 admin_ads_map_raw_ops(order_status) = 'pending' 으로 센다 */
    trade_promo_status: "pending_review",
    store_inquiry_status: "open",
    support_statuses: ADMIN_SUPPORT_TAB_STATUSES.ACTIONABLE ? [...ADMIN_SUPPORT_TAB_STATUSES.ACTIONABLE] : null,
    community_report_statuses: [...COMMUNITY_REPORT_ADMIN_ACTIONABLE],
    store_approval_statuses: [...ADMIN_ACTIONABLE_STORE_APPROVAL],
    delivery_ad_ops_status: "WAITING_ADMIN",
    /** 원장 admin_ads_ledger_rows 의 배너 준비 기준 경로 (함수 안 기본값과 같은 값). */
    delivery_ad_pending_asset: DELIVERY_BANNER_CREATIVE_READINESS.pendingAssetPath,
    order_excluded_statuses: [...STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES],
    order_active_from: storeOrderAdminQueueActiveFromIso(now),
    settlement_status: "review_required",
    coin_withdrawal_status: "REQUESTED",
    popup_statuses: ["submitted", "under_review"],
    partner_status: "PENDING_REVIEW",
    messenger_report_statuses: ["received", "reviewing"],
    event_owner_request_statuses: [...EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES],
  };
}

/** null = RPC 실패 → 호출자가 기존 표별 조회. 칸별 null = 그 표만 확인 불가(기존 오류 처리와 같음). */
async function loadAdminActionQueueRowsViaRpc(sb: SupabaseClient<any>): Promise<QueueRows | null> {
  if (typeof (sb as { rpc?: unknown }).rpc !== "function") return null;
  let data: unknown;
  try {
    const res = await (sb as any).rpc("admin_action_queue_counts", { p: buildAdminActionQueueCountsRpcParams() });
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
   * 예전 DB 함수(20271203150000 적용 전)는 `trade_user_reports` 키가 없고 `reports` 에 회원 신고가 섞여 있다 →
   * 이 두 칸만 표별 조회로 다시 센다(목록과 같은 값). 새 함수가 적용되면 이 분기는 타지 않는다.
   */
  const legacyTradeReports = !("trade_user_reports" in row);
  // 다시 세기가 예외를 던져도 종 전체가 아니라 그 칸만 「확인 불가」가 되게 칸별로 감싼다
  const recount = <T,>(p: PromiseLike<T>) => Promise.resolve(p).catch(() => ({ count: null, error: unavailable }));
  const [tradePostRes, tradeUserRes] = legacyTradeReports
    ? await Promise.all([recount(countTradePostReportsLegacy(sb)), recount(countTradeUserReportsLegacy(sb))])
    : [null, null];
  return RPC_COUNT_KEYS.map((key) => {
    if (legacyTradeReports && key === "reports") return tradePostRes;
    if (legacyTradeReports && key === "trade_user_reports") return tradeUserRes;
    const v = row[key];
    if (key === "feed_ad_rows") {
      return Array.isArray(v) ? { data: v, error: null } : { data: null, error: unavailable };
    }
    return typeof v === "number" ? { count: v, error: null } : { count: null, error: unavailable };
  }) as unknown as QueueRows;
}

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
   * 표별 count(원장 2칸·사장님 이벤트 신청 포함) + 피드 광고 행을 `admin_action_queue_counts` 1회로. 조건값은 아래 TS 상수 그대로 넘긴다.
   * RPC 자체가 실패하면 기존 표별 조회(`loadAdminActionQueueRowsLegacy`).
   */
  const viaRpc = storesSb && notesSb ? await loadAdminActionQueueRowsViaRpc(storesSb) : null;
  const [
    storeChargesRes,
    cashChargesRes,
    userChargesRes,
    reportsRes,
    storeReportsRes,
    alertsRes,
    feedAdRes,
    tradePromoRes,
    storeInquiryRes,
    supportActionableRes,
    communityReportsRes,
    storeApplicationsRes,
    deliveryAdOpsRes,
    ordersAttentionRes,
    settlementsRes,
    coinWithdrawRes,
    popupPendingRes,
    partnerPendingRes,
    cmMessengerReportsRes,
    eventOwnerRequestsRes,
    tradeUserReportsRes,
  ] = viaRpc ?? (await loadAdminActionQueueRowsLegacy(storesSb, notesSb));

  const feedOutcome = ((): Outcome => {
    if (feedAdRes.error) {
      return isMissingRelationError(feedAdRes.error, "feed_ad_requests")
        ? { status: "ok", count: 0 }
        : { status: "unavailable" };
    }
    const rows = Array.isArray(feedAdRes.data) ? feedAdRes.data : [];
    // A full page means rows were cut off — the count would be a floor, not the truth.
    if (rows.length >= FEED_AD_SCAN_LIMIT) return { status: "unavailable" };
    const count = rows.filter((row) => {
      const rec = row as { status?: unknown; start_at?: unknown; end_at?: unknown };
      return (
        projectFeedAdOpsProductStatus({
          requestStatus: String(rec.status ?? ""),
          startAt: typeof rec.start_at === "string" ? rec.start_at : null,
          endAt: typeof rec.end_at === "string" ? rec.end_at : null,
        }) === "pending_review"
      );
    }).length;
    return { status: "ok", count };
  })();

  const LEGACY_ZERO: Outcome = { status: "ok", count: 0 };

  const outcomes: Record<AdminActionQueueCategory, Outcome> = {
    store_charges: countOutcome(storeChargesRes, "store_point_charge_requests"),
    cash_charges: countOutcome(cashChargesRes, "business_cash_charge_requests"),
    user_charges: countOutcome(userChargesRes, "point_charge_requests"),
    feed_ad_requests: feedOutcome,
    delivery_ad_ops: countOutcome(deliveryAdOpsRes, "admin_ads_ledger_rows"),
    trade_promo_pending: countOutcome(tradePromoRes, "point_promotion_orders"),
    reports: countOutcome(reportsRes, "reports"),
    trade_user_reports: countOutcome(tradeUserReportsRes, "reports"),
    store_reports: countOutcome(storeReportsRes, "store_reports"),
    delivery_alerts: countOutcome(alertsRes, "delivery_operation_alert_events"),
    member_inquiry_open: LEGACY_ZERO, // A2-2: legacy Care removed from actionable queue
    support_actionable: countOutcome(supportActionableRes, "support_cases"),
    store_inquiry_open: countOutcome(storeInquiryRes, "store_inquiries"),
    platform_inquiry_open: LEGACY_ZERO, // A2-2: legacy platform inbox archive only
    community_reports: communityReportGroupsOutcome(communityReportsRes),
    store_applications: countOutcome(storeApplicationsRes, "stores"),
    orders_attention: countOutcome(ordersAttentionRes, "store_orders"),
    settlements_actionable: countOutcome(settlementsRes, "store_sale_fee_obligations"),
    coin_withdrawals: countOutcome(coinWithdrawRes, "coin_withdrawal_requests"),
    platform_popup_pending: countOutcome(popupPendingRes, "admin_ads_ledger_rows"),
    event_owner_requests: countOutcome(eventOwnerRequestsRes, "platform_event_owner_requests"),
    partner_pending: countOutcome(partnerPendingRes, "delivery_ad_partner_memberships"),
    messenger_actionable: countOutcome(cmMessengerReportsRes, "community_messenger_reports"),
  };

  const categories: AdminActionQueueCategoryResult[] = ADMIN_ACTION_QUEUE_REGISTRY.map((def) => {
    const inTotal = isAdminActionQueueTotalCategory(def);
    if (!permitted(def.requiredPermission, permissionScope)) {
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
      },
  };
}
