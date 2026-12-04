/**
 * 어드민 결제·정산 한 화면 (/admin/finance) — 순수 계약(클라이언트·서버 공용, 서버 전용 모듈 import 금지).
 * 정산 정의: docs/audit/admin-finance-settlement-audit-2026-12-01.md §2 · docs/store-commission-cash-settlement-ssot.md
 * DB 짝: supabase/migrations/20271202140000_admin_finance_settlement_rpcs.sql
 *
 * 금액 표시 규칙 (Owner 2026-12-01): 단위는 칸·타일 제목에만(「매출 (PHP)」「보유 포인트 (P)」), 숫자에는 ₱ 기호를 붙이지 않는다.
 * 판매 수수료(Cash 성격)는 센타보 minor → PHP 소수 2자리.
 */
import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import type { AdminActionQueueCategory } from "@/lib/admin/admin-action-queue-registry";

export const SETTLEMENT_UNITS = ["day", "week", "month"] as const;
export type SettlementUnit = (typeof SETTLEMENT_UNITS)[number];

export const SETTLEMENT_LEDGER_PAGE_SIZE = 31;
export const SETTLEMENT_LIST_PAGE_SIZE = 20;
export const SETTLEMENT_ORDER_PAGE_SIZE = 50;
export const SETTLEMENT_ACTION_PAGE_SIZE = 50;
export const SETTLEMENT_PAGE_MAX = 200;

export const SETTLEMENT_VIEWS = [
  "summary",
  "member_ledger",
  "member_list",
  "store_ledger",
  "store_list",
  "store_orders",
  "queue",
  "actions",
  "member_points",
  "store_info",
] as const;
export type SettlementView = (typeof SETTLEMENT_VIEWS)[number];

const MANILA_OFFSET_MS = 8 * 3_600_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 기본 묶음 = 월 (시안 S.unit = "m") */
export const SETTLEMENT_DEFAULT_UNIT: SettlementUnit = "month";

export function parseSettlementUnit(raw: string | null | undefined): SettlementUnit {
  const v = String(raw ?? "").trim().toLowerCase();
  return (SETTLEMENT_UNITS as readonly string[]).includes(v) ? (v as SettlementUnit) : SETTLEMENT_DEFAULT_UNIT;
}

/** 「운영 현재 | 삭제 전 보관 기록」 — 주소·API 값 「archive」만 보관 기록 (archive.data_backups 압축본으로 다시 계산) */
export type SettlementSource = "live" | "archive";
export function parseSettlementSource(raw: string | null | undefined): SettlementSource {
  return String(raw ?? "").trim() === "archive" ? "archive" : "live";
}

/** 「실제 | 시험 포함」 — 주소·API 값 「1」만 시험 포함 (시안: 시험 매장·Apple Sandbox 를 「실제」에서 뺀다) */
export function parseSettlementIncludeTest(raw: string | null | undefined): boolean {
  return String(raw ?? "").trim() === "1";
}

/** 시험 매장 = stores.store_kind 'legacy_test' (DB 20271202150000 과 같은 조건) */
export function isTestStoreKind(kind: string | null | undefined): boolean {
  return String(kind ?? "") === "legacy_test";
}

/** 「YYYY-MM-DD」 실제 달력 날짜만 (2026-02-30 거부). */
export function parseSettlementDay(raw: string | null | undefined): string | null {
  const v = String(raw ?? "").trim();
  if (!ISO_DAY.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  return v;
}

export function isSettlementUuid(raw: string | null | undefined): boolean {
  return UUID.test(String(raw ?? "").trim());
}

export function parseSettlementView(raw: string | null | undefined): SettlementView | null {
  const v = String(raw ?? "").trim();
  return (SETTLEMENT_VIEWS as readonly string[]).includes(v) ? (v as SettlementView) : null;
}

export function clampSettlementLimit(raw: string | null | undefined, fallback: number): number {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n) || raw == null || String(raw).trim() === "") return fallback;
  return Math.min(Math.max(n, 1), SETTLEMENT_PAGE_MAX);
}

export function clampSettlementOffset(raw: string | null | undefined): number {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 1_000_000);
}

/** UTC 시각 → 마닐라 달력 날짜 */
export function manilaDay(now: Date): string {
  return new Date(now.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function lastDayOfMonth(y: number, m1: number): string {
  const last = new Date(Date.UTC(y, m1, 0)).getUTCDate();
  return `${y}-${String(m1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

export type SettlementPreset = "this_month" | "last_month" | "all";
export type SettlementRange = { from: string | null; to: string | null };

/** 기간 버튼 — 마닐라 달력. 「전체」 = 기간 없음. */
export function settlementPresetRange(preset: SettlementPreset, now: Date = new Date()): SettlementRange {
  if (preset === "all") return { from: null, to: null };
  const today = manilaDay(now);
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  if (preset === "last_month") {
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return { from: `${y}-${String(m).padStart(2, "0")}-01`, to: lastDayOfMonth(y, m) };
}

export function presetOfRange(range: SettlementRange, now: Date = new Date()): SettlementPreset | null {
  for (const p of ["this_month", "last_month", "all"] as const) {
    const r = settlementPresetRange(p, now);
    if (r.from === range.from && r.to === range.to) return p;
  }
  return null;
}

/** 묶음 시작일 → [시작, 끝] (주 = 월요일 시작 7일, 달 = 그 달 말일). DB `date_trunc` 와 같은 경계. */
export function settlementBucketRange(bucket: string, unit: SettlementUnit): { from: string; to: string } {
  if (unit === "week") return { from: bucket, to: shiftDay(bucket, 6) };
  if (unit === "month") return { from: bucket, to: lastDayOfMonth(Number(bucket.slice(0, 4)), Number(bucket.slice(5, 7))) };
  return { from: bucket, to: bucket };
}

/** 그 날짜가 속한 주의 월요일 (DB `date_trunc('week')` 와 같음) */
export function weekStartMonday(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return shiftDay(day, -back);
}

/**
 * 장부 줄 이름 — 일: 「12-01 (월)」, 주: 「12-01 ~ 12-07」, 월: 「2026-12」.
 * `weekdays` = 일요일부터 7개 (언어 카탈로그에서 받는다).
 */
export function settlementBucketLabel(bucket: string, unit: SettlementUnit, weekdays: readonly string[]): string {
  if (unit === "month") return bucket.slice(0, 7);
  if (unit === "week") return `${bucket.slice(5)} ~ ${shiftDay(bucket, 6).slice(5)}`;
  const wd = weekdays[new Date(`${bucket}T00:00:00Z`).getUTCDay()] ?? "";
  return wd ? `${bucket.slice(5)} (${wd})` : bucket.slice(5);
}

// ---------------------------------------------------------------------------------------------
// 회원 (포인트)
// ---------------------------------------------------------------------------------------------

export const MEMBER_POINT_CATEGORIES = ["charge", "admin", "test", "reward", "reclaim", "ad", "promotion", "gift", "other"] as const;
export type MemberPointCategory = (typeof MEMBER_POINT_CATEGORIES)[number];

/** 「시험 지급」 = 시험 실행 표식이 붙은 포인트 줄. DB `admin_finance_point_category` 의 'test' 와 같은 목록. 「실제」에서 뺀다. */
export const SETTLEMENT_TEST_RELATED_TYPES = ["qa_runtime", "finance_f07_projection_proof", "runtime_promo_probe", "exit_gate"] as const;

/** 「근거 끊김」 대상 = 연결된 신청/주문이 운영 표에 있어야 하는 포인트 줄. DB `admin_finance_point_orphan` 과 같은 목록. */
export const SETTLEMENT_ORPHAN_RELATED_TYPES = ["feed_ad_request", "promotion_order"] as const;

/** 장부 칸 — 「시험 지급」 칸은 「시험 포함」에서만 */
export function memberPointColumns(includeTest: boolean): readonly MemberPointCategory[] {
  return includeTest ? MEMBER_POINT_CATEGORIES : MEMBER_POINT_CATEGORIES.filter((c) => c !== "test");
}

/** 포인트 원장 줄 → 회원 장부 칸. DB `admin_finance_point_category` 와 같은 순서·조건. */
export function pointLedgerSettlementCategory(entryType: string | null | undefined, relatedType: string | null | undefined): MemberPointCategory {
  const et = String(entryType ?? "").trim().toLowerCase();
  const rt = String(relatedType ?? "").trim().toLowerCase();
  if (et === "charge" || rt === "point_charge") return "charge";
  if ((SETTLEMENT_TEST_RELATED_TYPES as readonly string[]).includes(rt)) return "test";
  if (et === "admin_credit" || et === "admin_debit" || et === "admin_adjust" || rt === "admin_manual") return "admin";
  if (rt === "community_reclaim") return "reclaim";
  if (et === "reward" || rt === "community_reward") return "reward";
  if (rt === "gift_certificate_purchase") return "gift";
  if (rt === "promotion_order" || rt === "promoted_item") return "promotion";
  if (rt === "feed_ad_request" || rt === "ad_application" || rt === "trade_post_ad" || et.startsWith("ad_")) return "ad";
  return "other";
}

/** Apple Sandbox 충전 = 실제 결제 아님 → 「충전 받은 금액」에서 뺀다. DB `admin_finance_is_sandbox_charge` 와 같음. */
export function isSandboxPointCharge(paymentMethod: string | null | undefined, idempotencyKey?: string | null): boolean {
  const pm = String(paymentMethod ?? "").toLowerCase();
  const key = String(idempotencyKey ?? "").toLowerCase();
  return pm.includes("sandbox") || key.startsWith("apple-sandbox:");
}

/** 승인된 충전 신청 → 실제 받은 금액(PHP) 합. Sandbox 는 따로. */
export function sumRealPointCharges(
  rows: readonly { payment_amount: number; payment_method: string | null; idempotency_key?: string | null; request_status: string }[]
): { realPhp: number; realCount: number; sandboxPhp: number } {
  let realPhp = 0;
  let realCount = 0;
  let sandboxPhp = 0;
  for (const r of rows) {
    if (r.request_status !== "approved") continue;
    if (isSandboxPointCharge(r.payment_method, r.idempotency_key)) sandboxPhp += r.payment_amount;
    else {
      realPhp += r.payment_amount;
      realCount += 1;
    }
  }
  return { realPhp, realCount, sandboxPhp };
}

export type MemberLedgerAgg = {
  b?: string;
  b_to?: string;
  charge_php: number;
  charge_count: number;
  sandbox_php: number;
  cat_charge: number;
  cat_admin: number;
  cat_test: number;
  cat_reward: number;
  cat_reclaim: number;
  cat_ad: number;
  cat_promotion: number;
  cat_gift: number;
  cat_other: number;
  credit: number;
  debit: number;
  net: number;
  /** 근거 끊김 줄 수 */
  orphan_count?: number;
  members: number;
};

export type MemberLedgerPage = {
  unit: SettlementUnit;
  total_buckets: number;
  totals: MemberLedgerAgg;
  balance: number;
  member: { id: string; name: string | null; dibay_id: string | null } | null;
  rows: MemberLedgerAgg[];
};

export type MemberListRow = Omit<MemberLedgerAgg, "b" | "b_to" | "members"> & {
  user_id: string;
  name: string | null;
  dibay_id: string | null;
  balance: number;
  /** 「시험 지급」 줄 수 (기간 안) */
  test_count?: number;
  /** 「근거 끊김」 줄 수 (기간 안) */
  orphan_count?: number;
};

export type MemberListPage = { total: number; rows: MemberListRow[] };

export function memberCategoryValue(r: Partial<MemberLedgerAgg>, c: MemberPointCategory): number {
  return num((r as Record<string, unknown>)[`cat_${c}`]);
}

// ---------------------------------------------------------------------------------------------
// 매장
// ---------------------------------------------------------------------------------------------

export function minorToPhp(minor: number | string | null | undefined): number {
  return Math.trunc(num(minor)) / 100;
}

/**
 * 매장 최종 (PHP) = 매출 + 상품권 순액 + 플랫폼 쿠폰 − (판매 수수료 부과 − 환급).
 * 매출·상품권·쿠폰은 완료 주문만. 수수료 부과·환급은 센타보.
 * (계약 계산 사례: 610 + 270 + 40 − 66 = 854)
 */
export function storeFinalPhp(input: {
  sales: number;
  giftNet: number;
  platformCoupon: number;
  feeChargedMinor: number;
  feeRefundMinor: number;
}): number {
  const minor =
    Math.round(num(input.sales) * 100) +
    Math.round(num(input.giftNet) * 100) +
    Math.round(num(input.platformCoupon) * 100) -
    (Math.trunc(num(input.feeChargedMinor)) - Math.trunc(num(input.feeRefundMinor)));
  return minor / 100;
}

export type StoreMoneyAgg = {
  done_count: number;
  sales: number;
  store_coupon: number;
  platform_coupon: number;
  gift_used: number;
  gift_fee: number;
  gift_net: number;
  fee_count: number;
  fee_standard_minor: number;
  fee_relief_minor: number;
  fee_charged_minor: number;
  fee_refund_minor: number;
  fee_outstanding_minor: number;
  /** 취소 + 환불 건수 */
  cancel_count: number;
  /** 그중 환불 건수 */
  refund_count: number;
  cancel_amount: number;
  mismatch_count: number;
  coin_withdrawal_count: number;
  coin_withdrawal_paid: number;
};

export function storeAggFinalPhp(r: Partial<StoreMoneyAgg>): number {
  return storeFinalPhp({
    sales: num(r.sales),
    giftNet: num(r.gift_net),
    platformCoupon: num(r.platform_coupon),
    feeChargedMinor: num(r.fee_charged_minor),
    feeRefundMinor: num(r.fee_refund_minor),
  });
}

/** 판매 수수료 순액(부과 − 환급) PHP */
export function storeNetFeePhp(r: Partial<StoreMoneyAgg>): number {
  return (Math.trunc(num(r.fee_charged_minor)) - Math.trunc(num(r.fee_refund_minor))) / 100;
}

export type StoreLedgerRow = StoreMoneyAgg & { b?: string; b_to?: string; stores_with_sales?: number };

export type SettlementStoreRef = { id: string; name: string | null; kind?: string | null };

export type StoreLedgerPage = {
  unit: SettlementUnit;
  total_buckets: number;
  totals: StoreLedgerRow;
  store_count: number;
  gift_payable: number;
  /** 지금 Cash 잔액(센타보) — business_cash_accounts.balance_minor 합 */
  cash_minor: number;
  /** 지금 Coin 잔액 — store_economic_point_accounts.balance 합 */
  coin_balance: number;
  store: SettlementStoreRef | null;
  rows: StoreLedgerRow[];
};

export type StoreListRow = StoreMoneyAgg & {
  store_id: string;
  name: string | null;
  kind: string | null;
  order_count: number;
  gift_payable: number;
};

export type StoreListPage = { total: number; rows: StoreListRow[] };

export type StoreOrderFact = {
  order_id: string;
  order_no: string | null;
  store_id: string;
  created_at: string;
  order_status: string;
  payment_method: string | null;
  total_amount: number;
  delivery_fee: number;
  store_coupon: number;
  platform_coupon: number;
  gift_order: number;
  payment: number;
  gift_used: number;
  gift_fee: number;
  gift_net: number;
  gift_reversed_amount: number;
  gift_reversed: boolean;
  coupon_record: boolean;
  coupon_amount: number;
  coupon_reversed: boolean;
  has_fee: boolean;
  fee_standard_minor: number;
  fee_relief_minor: number;
  fee_charged_minor: number;
  fee_refund_minor: number;
  fee_outstanding_minor: number;
  mismatch: boolean;
};

export type StoreOrderSettlementPage = {
  store: SettlementStoreRef | null;
  total: number;
  rows: StoreOrderFact[];
  recent: StoreOrderFact[];
  order_count: number;
};

/**
 * 고객 결제 계산값 = 상품 + 배달비 − 매장 쿠폰 − 플랫폼 쿠폰 − 상품권.
 * 주문의 상품권 칸이 0 이고 되돌린 사용 기록이 있으면 그 금액으로 뺀다(환불 뒤 상품권 칸 0 · 감사 S6). DB facts 의 `mismatch` 와 같음.
 */
export function orderExpectedPayment(
  o: Pick<StoreOrderFact, "total_amount" | "delivery_fee" | "store_coupon" | "platform_coupon" | "gift_order" | "gift_reversed_amount">
): number {
  const gift = num(o.gift_order) > 0 ? num(o.gift_order) : num(o.gift_reversed_amount);
  return num(o.total_amount) + num(o.delivery_fee) - num(o.store_coupon) - num(o.platform_coupon) - gift;
}

export function isOrderAmountMismatch(
  o: Pick<
    StoreOrderFact,
    "total_amount" | "delivery_fee" | "store_coupon" | "platform_coupon" | "gift_order" | "gift_reversed_amount" | "payment"
  >
): boolean {
  return Math.round(orderExpectedPayment(o) * 100) !== Math.round(num(o.payment) * 100);
}

/** 주문별 매장 최종 — 완료 주문만(그 외 null). */
export function orderStoreFinalPhp(o: StoreOrderFact): number | null {
  if (o.order_status !== "completed") return null;
  return storeFinalPhp({
    sales: o.payment,
    giftNet: o.gift_net,
    platformCoupon: o.platform_coupon,
    feeChargedMinor: o.fee_charged_minor,
    feeRefundMinor: o.fee_refund_minor,
  });
}

/** 판매 수수료 기준액 = 고객 결제 + 상품권 사용(주문 칸) + 플랫폼 쿠폰 */
export function orderFeeBasePhp(o: Pick<StoreOrderFact, "payment" | "gift_order" | "platform_coupon">): number {
  return num(o.payment) + num(o.gift_order) + num(o.platform_coupon);
}

/** 판매 수수료 표준 요율 (계약 §요율 수수료: 카테고리 7%) */
export const SETTLEMENT_STANDARD_FEE_PERCENT = 7;

/** 7% 계산값 = min(기준액, floor(기준액 × 7 / 100)) — 계약 「요율 수수료」 원 단위 절사 */
export function orderFeeStandard7Php(o: Pick<StoreOrderFact, "payment" | "gift_order" | "platform_coupon">): number {
  const base = orderFeeBasePhp(o);
  return Math.min(base, Math.floor((base * SETTLEMENT_STANDARD_FEE_PERCENT) / 100));
}

export type OrderCheckBadge =
  | "mismatch"
  | "no_coupon_record"
  | "gift_reversed"
  | "coupon_reversed"
  | "coupon_zero_on_order"
  | "fee_not_standard";

export function orderCheckBadges(o: StoreOrderFact): OrderCheckBadge[] {
  const out: OrderCheckBadge[] = [];
  if (isOrderAmountMismatch(o)) out.push("mismatch");
  if (o.gift_reversed) out.push("gift_reversed");
  if (o.coupon_record && o.coupon_reversed) out.push("coupon_reversed");
  if (num(o.store_coupon) + num(o.platform_coupon) > 0 && !o.coupon_record) out.push("no_coupon_record");
  if (o.coupon_record && num(o.store_coupon) + num(o.platform_coupon) === 0) out.push("coupon_zero_on_order");
  if (o.has_fee && Math.trunc(num(o.fee_standard_minor)) !== Math.round(orderFeeStandard7Php(o) * 100)) out.push("fee_not_standard");
  return out;
}

// ---------------------------------------------------------------------------------------------
// 회원 「내 포인트」 줄 · 매장 운영 정보
// ---------------------------------------------------------------------------------------------

export type MemberPointLine = { d: string; cat: MemberPointCategory; amount: number; n: number; orphan_n?: number };
export type MemberPointLinesPage = {
  balance: number;
  member: { id: string; name: string | null } | null;
  total: number;
  rows: MemberPointLine[];
};

export type StoreInfoWithdrawal = { created_at: string; status: string; amount: number };
export type StoreInfoPage = {
  store: SettlementStoreRef | null;
  order_count: number;
  first_order_at: string | null;
  last_order_at: string | null;
  withdrawal_count: number;
  withdrawals: StoreInfoWithdrawal[];
};

// ---------------------------------------------------------------------------------------------
// 처리 대기 · 관리자 조치
// ---------------------------------------------------------------------------------------------

export type SettlementQueueCounts = {
  point_charge: { count: number; amount: number };
  cash_charge: { count: number; amount_minor: number };
  coin_withdrawal: { count: number; amount: number };
  gift_payout: { count: number; amount: number };
  fee_review: { count: number; amount_minor: number };
  platform_coupon: { count: number; amount: number };
};

export type SettlementQueueKey = keyof SettlementQueueCounts;
export type SettlementAmountUnit = "php" | "php_minor" | "coin";

/** 처리 대기 줄 → 기존 처리 화면 (모두 app/admin 아래 실제 라우트) */
/**
 * 처리 권한 — 그 처리 API 가 확인하는 권한 (point·business = 관리자 권한 키, master = 최고관리자만 · requireSuperAdmin).
 * 근거: point-charges(point) · business-cash-charges·coin-withdrawals·gift promo settle(business) ·
 * store-commission-ledger/adjustments·store-finance/adjust·apple-iap(requireSuperAdmin)
 */
export type SettlementPermission = "point" | "business" | "master";

/** 재무 처리 대기 줄 → 같은 처리 대기 칸 (줄 링크 = 그 칸의 처리 화면 `listHref` · 종·사이드바와 같은 곳 · 재감사 v2 §3) */
export const SETTLEMENT_QUEUE_CATEGORY: Readonly<Record<SettlementQueueKey, AdminActionQueueCategory>> = {
  point_charge: "user_charges",
  cash_charge: "cash_charges",
  coin_withdrawal: "coin_withdrawals",
  gift_payout: "gift_payout_pending",
  fee_review: "settlements_actionable",
  platform_coupon: "platform_coupon_payable",
};

export function settlementQueueHref(key: SettlementQueueKey): string {
  const href = ADMIN_ACTION_QUEUE_REGISTRY.find((d) => d.key === SETTLEMENT_QUEUE_CATEGORY[key])?.listHref;
  if (!href) throw new Error(`settlement_queue_href_missing:${key}`);
  return href;
}

export const SETTLEMENT_QUEUE_ITEMS: readonly {
  key: SettlementQueueKey;
  side: "member" | "store";
  href: string;
  unit: SettlementAmountUnit;
  permission: SettlementPermission;
}[] = [
  { key: "point_charge", side: "member", href: settlementQueueHref("point_charge"), unit: "php", permission: "point" },
  { key: "cash_charge", side: "store", href: settlementQueueHref("cash_charge"), unit: "php_minor", permission: "business" },
  { key: "coin_withdrawal", side: "store", href: settlementQueueHref("coin_withdrawal"), unit: "coin", permission: "business" },
  { key: "gift_payout", side: "store", href: settlementQueueHref("gift_payout"), unit: "php", permission: "business" },
  { key: "fee_review", side: "store", href: settlementQueueHref("fee_review"), unit: "php_minor", permission: "master" },
  { key: "platform_coupon", side: "store", href: settlementQueueHref("platform_coupon"), unit: "php", permission: "business" },
];

/** 관리자 조치 → 그 조치를 할 수 있는 권한 */
export function settlementActionPermission(action: string, targetType: string): SettlementPermission {
  if (action.startsWith("admin_point_")) return "point";
  if (targetType === "point_charge_request") return "point";
  if (
    action.startsWith("apple_iap.") ||
    action === "business_cash.admin_adjust" ||
    action === "store_coin.admin_adjust" ||
    action.startsWith("store_commission.")
  ) {
    return "master";
  }
  return "business";
}

/** 관리자 조치 금액 단위 — 포인트 = P, Coin 조치 = Coin, 그 외 = PHP */
export function settlementActionUnit(action: string, targetType: string): "P" | "Coin" | "PHP" {
  if (settlementActionSide(action, targetType) === "member") return "P";
  if (action.startsWith("store_coin.") || action.startsWith("coin_withdrawal.")) return "Coin";
  return "PHP";
}

export function queueItemAmount(counts: SettlementQueueCounts | null, key: SettlementQueueKey): { count: number; amount: number } {
  const c = counts?.[key] as { count?: number; amount?: number; amount_minor?: number } | undefined;
  if (!c) return { count: 0, amount: 0 };
  const amount = c.amount_minor != null ? minorToPhp(c.amount_minor) : num(c.amount);
  return { count: Math.trunc(num(c.count)), amount };
}

export type SettlementActionGroup = { action: string; target_type: string; count: number; last_at: string };
export type SettlementActionRow = {
  id: string;
  created_at: string;
  actor_type: string;
  actor_id: string | null;
  actor_name: string | null;
  target_type: string;
  target_id: string;
  amount: string | null;
  amount_key: string | null;
  reason: string | null;
};
export type SettlementActionPage = { groups: SettlementActionGroup[]; total: number; rows: SettlementActionRow[] };

/** 관리자 조치 → 회원·매장 구분 (포인트·Apple 결제 = 회원) */
export function settlementActionSide(action: string, targetType: string): "member" | "store" {
  if (action.startsWith("admin_point_") || action.startsWith("apple_iap.")) return "member";
  if (targetType === "point_charge_request" || targetType === "user_points") return "member";
  return "store";
}

/** 감사 기록 금액 → 숫자. `*_minor` 는 센타보라 PHP 로 바꾼다. */
export function settlementActionAmount(row: Pick<SettlementActionRow, "amount" | "amount_key">): { value: number; decimals: boolean } | null {
  if (row.amount == null || String(row.amount).trim() === "") return null;
  const n = Number(row.amount);
  if (!Number.isFinite(n)) return null;
  if (row.amount_key && row.amount_key.endsWith("_minor")) return { value: Math.trunc(n) / 100, decimals: true };
  return { value: n, decimals: false };
}

// ---------------------------------------------------------------------------------------------
// 표시 — ₱ 기호 없음 (단위는 제목에만). 기기 로캘 대신 고정 형식.
// ---------------------------------------------------------------------------------------------

const INT = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 0 });

export function num(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** 정수(포인트·Coin·건수) — 음수는 「−」. `signed` 면 양수에 「+」. */
export function formatSettlementInt(v: unknown, opts: { signed?: boolean } = {}): string {
  const n = Math.trunc(num(v));
  const s = INT.format(Math.abs(n));
  if (n < 0) return `−${s}`;
  return opts.signed && n > 0 ? `+${s}` : s;
}

/**
 * PHP 금액 — 소수점 없이 정수 PHP (Owner 2026-12-02 「소수점 없이 표시」). 0.5 는 0 에서 먼 쪽으로 반올림. 기호 없음.
 * DB 의 판매 수수료·Cash 는 센타보로 저장되어 있다 → 화면에서만 반올림한다 (계산·저장은 바꾸지 않음).
 */
export function formatSettlementPhp(v: unknown): string {
  const n = num(v);
  const r = Math.round(Math.abs(n));
  const s = INT.format(r);
  return n < 0 && r > 0 ? `−${s}` : s;
}

/** 판매 수수료·Cash 성격 금액 — formatSettlementPhp 와 같은 정수 PHP 표시 (예전 소수 2자리 고정을 대체). */
export function formatSettlementPhp2(v: unknown): string {
  return formatSettlementPhp(v);
}

/** API 주소 쿼리 — 값 없는 항목은 뺀다 (`/api/admin/finance/settlement?{이 값}`). */
export function settlementQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === "" || v === false) continue;
    qs.set(k, v === true ? "1" : String(v));
  }
  return qs.toString();
}

/** 주문 상태 → 표시 묶음 */
export function settlementOrderStatusKind(status: string): "completed" | "cancelled" | "refunded" | "in_progress" {
  if (status === "completed") return "completed";
  if (status === "cancelled") return "cancelled";
  if (status === "refunded") return "refunded";
  return "in_progress";
}
