/**
 * 주문 고객 (`/admin/stores/orders/buyers`) — DIPICK 어드민 감사 v2 주문-4 (Owner 「남은 결함 진행」 2026-12-02).
 * 주문한 고객 목록 = one read-only RPC (`admin_store_order_buyers_page`,
 * supabase/migrations/20271202230000_admin_store_order_buyers_page.sql). Client-safe pure module.
 *
 * - 기간 = 주문 목록과 같은 마닐라 날짜 기간(`resolveAdminOrderOpsPeriod`).
 * - 주문 수·결제 금액·취소·환불·리뷰 = 그 기간 주문 기준. 첫 주문·최근 주문 = 고객의 전체 주문 기준.
 * - 결제 금액 = 고객 결제(`payment_amount`) 합계, 현재 취소·환불 상태 주문 제외. 숫자는 SQL 이 만든다(TS 계산 없음).
 */
import {
  ADMIN_ORDER_OPS_PERIODS,
  resolveAdminOrderOpsPeriod,
  type AdminOrderOpsPeriod,
} from "@/lib/admin/store-orders/admin-store-order-ops-contract";

export const ADMIN_ORDER_BUYERS_PATH = "/admin/stores/orders/buyers" as const;
export const ADMIN_ORDER_BUYERS_PAGE_RPC = "admin_store_order_buyers_page" as const;

export const ADMIN_ORDER_BUYERS_TABS = ["all", "recent_7d", "cancel_refund"] as const;
export type AdminOrderBuyersTab = (typeof ADMIN_ORDER_BUYERS_TABS)[number];

/** 화면 표준 페이지 크기 (20/50/100) — SQL 상한 100. */
export const ADMIN_ORDER_BUYERS_PAGE_SIZES = [20, 50, 100] as const;
export const ADMIN_ORDER_BUYERS_PAGE_SIZE = 50;
/** 시안 시트 7 기본값 「기간 30일」. */
export const ADMIN_ORDER_BUYERS_DEFAULT_PERIOD: AdminOrderOpsPeriod = "last_30_days";

export type AdminOrderBuyersQuery = {
  tab: AdminOrderBuyersTab;
  q: string;
  period: AdminOrderOpsPeriod;
  fromDay: string | null;
  toDay: string | null;
  page: number;
  pageSize: number;
  /** 첫 조회 시각 — 페이지를 넘겨도 같은 시점 기준 (주문 목록과 같은 방식). */
  asOf: string | null;
};

export type AdminOrderBuyerRow = {
  buyer_user_id: string;
  buyer_label: string;
  username: string | null;
  first_order_at: string | null;
  last_order_at: string | null;
  order_count: number;
  paid_amount: number;
  cancelled_count: number;
  refunded_count: number;
  review_count: number;
};

export type AdminOrderBuyersPageResult = {
  asOf: string;
  total: number;
  page: number;
  pageSize: number;
  tabCounts: Record<AdminOrderBuyersTab, number>;
  rows: AdminOrderBuyerRow[];
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAdminBuyerUserId(v: string): boolean {
  return UUID_RE.test(v.trim());
}

function oneOf<T extends string>(v: string | null, xs: readonly T[]): T | null {
  return v && (xs as readonly string[]).includes(v) ? (v as T) : null;
}

export function parseAdminOrderBuyersQuery(sp: URLSearchParams): AdminOrderBuyersQuery {
  const day = (v: string | null) => (v && DAY_RE.test(v) ? v : null);
  const size = Number(sp.get("page_size"));
  const asOfRaw = sp.get("as_of");
  return {
    tab: oneOf(sp.get("tab"), ADMIN_ORDER_BUYERS_TABS) ?? "all",
    q: String(sp.get("q") ?? "").trim().slice(0, 80),
    period: oneOf(sp.get("period"), ADMIN_ORDER_OPS_PERIODS) ?? ADMIN_ORDER_BUYERS_DEFAULT_PERIOD,
    fromDay: day(sp.get("from")),
    toDay: day(sp.get("to")),
    page: Math.max(1, Math.floor(Number(sp.get("page")) || 1)),
    pageSize: (ADMIN_ORDER_BUYERS_PAGE_SIZES as readonly number[]).includes(size) ? size : ADMIN_ORDER_BUYERS_PAGE_SIZE,
    asOf: asOfRaw && Number.isFinite(Date.parse(asOfRaw)) ? asOfRaw : null,
  };
}

/** Screen URL state (as_of stays out of the address bar; the API keeps it per session). */
export function adminOrderBuyersQueryToParams(q: AdminOrderBuyersQuery, opts?: { withAsOf?: boolean }): URLSearchParams {
  const p = new URLSearchParams();
  if (q.tab !== "all") p.set("tab", q.tab);
  if (q.q) p.set("q", q.q);
  if (q.period !== ADMIN_ORDER_BUYERS_DEFAULT_PERIOD) p.set("period", q.period);
  if (q.period === "custom") {
    if (q.fromDay) p.set("from", q.fromDay);
    if (q.toDay) p.set("to", q.toDay);
  }
  if (q.page > 1) p.set("page", String(q.page));
  if (q.pageSize !== ADMIN_ORDER_BUYERS_PAGE_SIZE) p.set("page_size", String(q.pageSize));
  if (opts?.withAsOf && q.asOf) p.set("as_of", q.asOf);
  return p;
}

export function adminOrderBuyersRpcArgs(q: AdminOrderBuyersQuery, now: Date = new Date()) {
  const range = resolveAdminOrderOpsPeriod(q.period, q.fromDay, q.toDay, now);
  return {
    p_as_of: q.asOf,
    p_from: range.fromIso,
    p_to: range.toIso,
    p_q: q.q || null,
    p_tab: q.tab,
    p_limit: q.pageSize,
    p_offset: (q.page - 1) * q.pageSize,
  };
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

export function mapAdminOrderBuyerRow(raw: Record<string, unknown>): AdminOrderBuyerRow {
  return {
    buyer_user_id: str(raw.buyer_user_id),
    buyer_label: str(raw.buyer_label),
    username: strOrNull(raw.username),
    first_order_at: strOrNull(raw.first_order_at),
    last_order_at: strOrNull(raw.last_order_at),
    order_count: num(raw.order_count),
    paid_amount: num(raw.paid_amount),
    cancelled_count: num(raw.cancelled_count),
    refunded_count: num(raw.refunded_count),
    review_count: num(raw.review_count),
  };
}

/** 회원 상세. 고객별 주문 주소는 `memberOrdersByBuyerHref` (lib/admin-users/member-deep-links.ts) 하나만 쓴다. */
export function adminBuyerMemberHref(buyerUserId: string): string {
  return `/admin/users/${encodeURIComponent(buyerUserId.trim())}`;
}
