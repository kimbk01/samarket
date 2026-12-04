/**
 * ARO-OPS-UX-002-B4 — Common Finance Control Plane loader.
 * Composes Point/Coin/Cash/Payable/Obligation sources. No new tables/mutations.
 * "Settlement" = platform payout obligation from the commission SSOT (store_platform_payable_page);
 * legacy store_settlements scheduled rows are store-collected money and never a payout queue.
 */
import { formatCashPhp2 } from "@/lib/currency/currency-display-contract";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BUSINESS_CASH_CHARGE_REQUESTS_TABLE,
  BUSINESS_CASH_LEDGER_TABLE,
  STORE_ECONOMIC_POINT_LEDGER_TABLE,
} from "@/lib/stores/advertising/canonical-business-cash-contract";
import { USER_CHARGE_ACTIONABLE_STATUSES } from "@/lib/admin/admin-action-queue";
import { businessCcFinancialStatementHref } from "@/lib/admin-business/business-control-center-links";
import { COIN_WITHDRAWAL_REQUESTS_TABLE } from "@/lib/currency/coin-withdrawal-writer";
import type {
  FinanceActionItem,
  FinanceControlPlaneModel,
  FinanceSectionRow,
} from "@/lib/admin/finance-control-plane/types";
import { loadFinanceTodaySummary } from "@/lib/finance/today-summary/load-finance-today-summary";
import {
  loadStorePlatformPayable,
  type StorePlatformPayablePage,
} from "@/lib/stores/commission/load-store-commission-ledger";
import {
  OUTSTANDING_LEDGER_RPC,
  outstandingLedgerArgs,
  outstandingSumsFromLedgerSummary,
} from "@/lib/finance/admin-finance-outstanding-ledger";

const PAYABLE_QUEUE_HREF = "/admin/store-settlements?tab=payable";

function ageHours(iso: string): number | null {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((Date.now() - t) / 3600000));
}

function phpMajor(n: number): string {
  // 정수 PHP (센타보 없음 · Owner 2026-12-02)
  return `₱${Math.round(Number(n)).toLocaleString("en-PH", { maximumFractionDigits: 0 })}`;
}

/** R7-b — Cash(센타보) = 소수점 2자리 고정. */
function cashMinorLabel(minor: number): string {
  return formatCashPhp2(Math.trunc(minor) / 100);
}

function memberHref(userId: string): string {
  return `/admin/users/${encodeURIComponent(userId)}`;
}

function pointChargeHref(id: string): string {
  return `/admin/point-charges/${encodeURIComponent(id)}`;
}

function isMissing(err: { message?: string } | null | undefined, re: RegExp): boolean {
  return !!err && re.test(String(err.message ?? ""));
}

function isPointActionable(status: string): boolean {
  const s = status.trim().toLowerCase();
  return (USER_CHARGE_ACTIONABLE_STATUSES as readonly string[]).includes(s);
}

const OUTSTANDING_OLDEST_ROWS = 40;

async function loadOutstandingOldestRows(
  sb: SupabaseClient,
  sumsRes: { data: unknown; error: { message?: string } | null }
): Promise<{ rows: Record<string, unknown>[]; error: { message?: string } | null }> {
  if (sumsRes.error) return { rows: [], error: sumsRes.error };
  const total = Math.trunc(Number((sumsRes.data as { total?: unknown } | null)?.total));
  if (!Number.isFinite(total) || total < 0) return { rows: [], error: { message: "outstanding_total_unavailable" } };
  if (total === 0) return { rows: [], error: null };
  const res = await sb.rpc(
    OUTSTANDING_LEDGER_RPC,
    outstandingLedgerArgs({ storeId: null, limit: OUTSTANDING_OLDEST_ROWS, offset: Math.max(0, total - OUTSTANDING_OLDEST_ROWS) })
  );
  if (res.error) return { rows: [], error: res.error };
  const rows = (res.data as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) return { rows: [], error: { message: "outstanding_rows_unavailable" } };
  return { rows: [...(rows as Record<string, unknown>[])].reverse(), error: null };
}

export async function loadFinanceControlPlane(
  sb: SupabaseClient
): Promise<FinanceControlPlaneModel> {
  const sectionErrors: string[] = [];
  /**
   * 소스 조회 실패 — 화면에는 소스 키(point·cash …)만 보낸다. DB 오류 원문은 서버 로그로만 남긴다
   * (R6 — 「일부 소스 확인 불가: point:<DB 오류 원문>」 노출 결함).
   */
  const pushSectionError = (section: string, error: { message?: string } | null) => {
    console.error("[finance-control-plane] section unavailable", section, error?.message ?? "");
    sectionErrors.push(section);
  };

  const [
    pointRes,
    cashPendingRes,
    coinWithdrawRes,
    settlementRes,
    coinLedgerRes,
    cashLedgerRes,
    todaySummary,
    outstandingSumsRes,
  ] = await Promise.all([
    sb
      .from("point_charge_requests")
      .select(
        "id, user_id, point_amount, payment_amount, request_status, requested_at, processed_at, applied_rate"
      )
      .order("requested_at", { ascending: false })
      .limit(80),
    sb
      .from(BUSINESS_CASH_CHARGE_REQUESTS_TABLE)
      .select("id, store_id, owner_user_id, amount_minor, status, created_at, decided_at")
      .eq("status", "PENDING")
      .order("created_at", { ascending: false })
      .limit(40),
    sb
      .from(COIN_WITHDRAWAL_REQUESTS_TABLE)
      .select(
        "id, store_id, owner_user_id, amount, status, created_at, paid_at, source_kind"
      )
      .eq("status", "REQUESTED")
      .order("created_at", { ascending: false })
      .limit(40),
    loadStorePlatformPayable(sb, { storeIds: null, fromIso: null, toIso: null, view: "payable", limit: 40, offset: 0 }).then(
      (page): { page: StorePlatformPayablePage | null; error: { message: string } | null } => ({ page, error: null }),
      (e: unknown) => ({ page: null, error: { message: e instanceof Error ? e.message : "payable_failed" } })
    ),
    sb
      .from(STORE_ECONOMIC_POINT_LEDGER_TABLE)
      .select("id, store_id, entry_kind, amount, related_type, related_id, meta, created_at")
      .order("created_at", { ascending: false })
      .limit(40),
    sb
      .from(BUSINESS_CASH_LEDGER_TABLE)
      .select(
        "id, store_id, entry_kind, direction, amount_minor, related_type, related_id, meta, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(40),
    loadFinanceTodaySummary(sb),
    /** 미납 합계 = 미납 화면과 같은 함수의 summary (행 상한 없음). 합계만 쓰므로 줄 1개. */
    sb.rpc(OUTSTANDING_LEDGER_RPC, outstandingLedgerArgs({ storeId: null, limit: 1, offset: 0 })),
  ]);

  if (pointRes.error && !isMissing(pointRes.error, /point_charge_requests|schema cache|does not exist/i)) {
    pushSectionError("point", pointRes.error);
  }
  if (
    cashPendingRes.error &&
    !isMissing(cashPendingRes.error, /business_cash_charge_requests|schema cache|does not exist/i)
  ) {
    pushSectionError("cash", cashPendingRes.error);
  }
  if (
    coinWithdrawRes.error &&
    !isMissing(coinWithdrawRes.error, /coin_withdrawal_requests|schema cache|does not exist/i)
  ) {
    pushSectionError("coin_withdraw", coinWithdrawRes.error);
  }
  if (settlementRes.error) {
    pushSectionError("payable", settlementRes.error);
  }
  /**
   * 미납 수수료 줄 40개 — **오래된 순** (가장 오래 밀린 매장이 먼저). 미납 화면·합계와 같은 함수
   * `store_commission_ledger_page(p_state='outstanding')` 만 쓴다 (재감사 v2 §3 · 예전: 표 직접 조회로 미납 정의를 따로 적음).
   * 함수는 최근 순(created_at DESC)이라 total 에서 뒤 40줄(offset = total − 40)을 읽어 뒤집는다.
   */
  const obligationOldest = await loadOutstandingOldestRows(sb, outstandingSumsRes);
  if (obligationOldest.error) pushSectionError("obligation", obligationOldest.error);
  const obligationLedgerRows = obligationOldest.rows;
  if (
    coinLedgerRes.error &&
    !isMissing(coinLedgerRes.error, /store_economic_point_ledger|schema cache|does not exist/i)
  ) {
    pushSectionError("coin_ledger", coinLedgerRes.error);
  }
  if (
    cashLedgerRes.error &&
    !isMissing(cashLedgerRes.error, /business_cash_ledger|schema cache|does not exist/i)
  ) {
    pushSectionError("cash_ledger", cashLedgerRes.error);
  }

  const pointUnavailable = !!pointRes.error && !isMissing(pointRes.error, /point_charge_requests|schema cache|does not exist/i);
  const cashUnavailable =
    !!cashPendingRes.error &&
    !isMissing(cashPendingRes.error, /business_cash_charge_requests|schema cache|does not exist/i);
  const coinWdUnavailable =
    !!coinWithdrawRes.error &&
    !isMissing(coinWithdrawRes.error, /coin_withdrawal_requests|schema cache|does not exist/i);
  // RPC missing / failed → UNAVAILABLE (never fall back to legacy scheduled snapshots).
  const stlUnavailable = !!settlementRes.error || !settlementRes.page;
  const payableRows = settlementRes.page?.rows ?? [];
  const payableSummary = settlementRes.page?.summary ?? null;
  const oblUnavailable = !!obligationOldest.error;

  const pointRows = pointUnavailable ? [] : ((pointRes.data ?? []) as Record<string, unknown>[]);
  const pointPending = pointRows.filter((r) => isPointActionable(String(r.request_status ?? "")));

  const memberIds = [
    ...new Set(
      pointPending
        .map((r) => String(r.user_id ?? "").trim())
        .filter(Boolean)
    ),
  ];
  const storeIds = [
    ...new Set(
      [
        ...((cashPendingRes.data ?? []) as Record<string, unknown>[]).map((r) => String(r.store_id ?? "")),
        ...((coinWithdrawRes.data ?? []) as Record<string, unknown>[]).map((r) => String(r.store_id ?? "")),
        ...payableRows.map((r) => r.storeId),
        ...obligationLedgerRows.map((r) => String(r.store_id ?? "")),
        ...((coinLedgerRes.data ?? []) as Record<string, unknown>[]).map((r) => String(r.store_id ?? "")),
        ...((cashLedgerRes.data ?? []) as Record<string, unknown>[]).map((r) => String(r.store_id ?? "")),
      ]
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ].slice(0, 120);

  const nickById: Record<string, string> = {};
  const storeNameById: Record<string, string> = {};
  if (memberIds.length) {
    const { data: profiles } = await sb.from("profiles").select("id, nickname, username").in("id", memberIds);
    for (const p of profiles ?? []) {
      const id = String((p as { id?: string }).id ?? "");
      nickById[id] =
        String((p as { nickname?: string }).nickname ?? "").trim() ||
        String((p as { username?: string }).username ?? "").trim() ||
        id.slice(0, 8);
    }
  }
  if (storeIds.length) {
    const { data: stores } = await sb.from("stores").select("id, store_name").in("id", storeIds);
    for (const s of stores ?? []) {
      storeNameById[String((s as { id?: string }).id ?? "")] =
        String((s as { store_name?: string }).store_name ?? "").trim() || "Store";
    }
  }

  const actionRequired: FinanceActionItem[] = [];

  for (const r of pointPending.slice(0, 12)) {
    const id = String(r.id ?? "");
    const userId = String(r.user_id ?? "");
    const at = String(r.requested_at ?? "");
    const pts = Math.trunc(Number(r.point_amount) || 0);
    actionRequired.push({
      id: `point:${id}`,
      type: "point_charge",
      currency: "POINT",
      actorKind: "member",
      actorId: userId,
      actorLabel: nickById[userId] || userId.slice(0, 8),
      amount: pts,
      amountMinor: null,
      amountLabel: `${pts.toLocaleString()} Point`,
      status: String(r.request_status ?? ""),
      at,
      ageHours: ageHours(at),
      source: "point_charge_requests",
      href: pointChargeHref(id),
      statementHref: null,
      memberHref: userId ? memberHref(userId) : null,
      referenceType: "point_charge_request",
      referenceId: id,
      referenceHref: pointChargeHref(id),
    });
  }

  for (const r of cashUnavailable ? [] : ((cashPendingRes.data ?? []) as Record<string, unknown>[]).slice(0, 12)) {
    const id = String(r.id ?? "");
    const storeId = String(r.store_id ?? "");
    const at = String(r.created_at ?? "");
    const minor = Math.trunc(Number(r.amount_minor) || 0);
    actionRequired.push({
      id: `cash:${id}`,
      type: "cash_topup",
      currency: "CASH",
      actorKind: "store",
      actorId: storeId,
      actorLabel: storeNameById[storeId] || storeId.slice(0, 8),
      amount: null,
      amountMinor: minor,
      amountLabel: cashMinorLabel(minor),
      status: String(r.status ?? ""),
      at,
      ageHours: ageHours(at),
      source: "business_cash_charge_requests",
      href: "/admin/delivery-ads/cash-charges",
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: r.owner_user_id ? memberHref(String(r.owner_user_id)) : null,
      referenceType: "business_cash_charge_request",
      referenceId: id,
      referenceHref: "/admin/delivery-ads/cash-charges",
    });
  }

  for (const r of coinWdUnavailable
    ? []
    : ((coinWithdrawRes.data ?? []) as Record<string, unknown>[]).slice(0, 12)) {
    const id = String(r.id ?? "");
    const storeId = String(r.store_id ?? "");
    const at = String(r.created_at ?? "");
    const amt = Math.trunc(Number(r.amount) || 0);
    actionRequired.push({
      id: `coinwd:${id}`,
      type: "coin_withdrawal",
      currency: "COIN",
      actorKind: "store",
      actorId: storeId,
      actorLabel: storeNameById[storeId] || storeId.slice(0, 8),
      amount: amt,
      amountMinor: null,
      amountLabel: `${amt.toLocaleString()} Coin`,
      status: String(r.status ?? ""),
      at,
      ageHours: ageHours(at),
      source: "coin_withdrawal_requests",
      href: "/admin/finance#coin-withdrawals",
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: r.owner_user_id ? memberHref(String(r.owner_user_id)) : null,
      referenceType: "coin_withdrawal_request",
      referenceId: id,
      referenceHref: "/admin/finance#coin-withdrawals",
    });
  }

  for (const r of payableRows.slice(0, 12)) {
    const storeId = r.storeId;
    const at = r.createdAt;
    actionRequired.push({
      id: `payable:${r.orderId}`,
      type: "settlement",
      currency: "PHP_SETTLEMENT",
      actorKind: "store",
      actorId: storeId,
      actorLabel: r.storeName || storeNameById[storeId] || storeId.slice(0, 8),
      amount: r.payablePhp,
      amountMinor: null,
      amountLabel: phpMajor(r.payablePhp),
      status: "payable",
      at,
      ageHours: ageHours(at),
      source: "store_platform_payable_page",
      href: `${PAYABLE_QUEUE_HREF}&store_id=${encodeURIComponent(storeId)}`,
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: null,
      referenceType: "store_order",
      referenceId: r.orderId,
      referenceHref: `/admin/store-orders?order_id=${encodeURIComponent(r.orderId)}`,
    });
  }

  const oblRows = oblUnavailable ? [] : obligationLedgerRows;
  const oblByStore = new Map<string, { outstanding: number; oldest: string; sampleOrder: string }>();
  for (const r of oblRows) {
    const storeId = String(r.store_id ?? "").trim();
    if (!storeId) continue;
    const open = Math.trunc(Number(r.fee_outstanding_minor) || 0);
    const created = String(r.created_at ?? "");
    const prev = oblByStore.get(storeId);
    if (!prev) {
      oblByStore.set(storeId, {
        outstanding: open,
        oldest: created,
        sampleOrder: String(r.order_id ?? ""),
      });
    } else {
      prev.outstanding += open;
      if (created && (!prev.oldest || created < prev.oldest)) {
        prev.oldest = created;
        prev.sampleOrder = String(r.order_id ?? "");
      }
    }
  }

  for (const [storeId, agg] of [...oblByStore.entries()].slice(0, 12)) {
    actionRequired.push({
      id: `obl:${storeId}`,
      type: "fee_obligation",
      currency: "CASH",
      actorKind: "store",
      actorId: storeId,
      actorLabel: storeNameById[storeId] || storeId.slice(0, 8),
      amount: null,
      amountMinor: agg.outstanding,
      amountLabel: cashMinorLabel(agg.outstanding),
      status: "unpaid",
      at: agg.oldest,
      ageHours: ageHours(agg.oldest),
      source: "store_sale_fee_obligations",
      href: businessCcFinancialStatementHref(storeId),
      statementHref: businessCcFinancialStatementHref(storeId),
      memberHref: null,
      referenceType: "store_order",
      referenceId: agg.sampleOrder || null,
      referenceHref: agg.sampleOrder
        ? `/admin/store-orders?store_id=${encodeURIComponent(storeId)}&q=${encodeURIComponent(agg.sampleOrder)}`
        : null,
    });
  }

  actionRequired.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  const pointPendingRows: FinanceSectionRow[] = pointPending.slice(0, 20).map((r) => {
    const id = String(r.id ?? "");
    const userId = String(r.user_id ?? "");
    const pts = Math.trunc(Number(r.point_amount) || 0);
    const rate = Number(r.applied_rate);
    return {
      id,
      storeId: null,
      memberId: userId,
      label: nickById[userId] || userId.slice(0, 8),
      type: "POINT_CHARGE",
      amountLabel: `${pts.toLocaleString()} Point`,
      status: String(r.request_status ?? ""),
      at: String(r.requested_at ?? ""),
      href: pointChargeHref(id),
      statementHref: null,
      memberHref: userId ? memberHref(userId) : null,
      meta: Number.isFinite(rate) && rate > 0 ? `applied_rate=${rate}` : null,
    };
  });

  const cashPendingRows: FinanceSectionRow[] = (
    cashUnavailable ? [] : ((cashPendingRes.data ?? []) as Record<string, unknown>[])
  ).map((r) => {
    const storeId = String(r.store_id ?? "");
    return {
      id: String(r.id ?? ""),
      storeId,
      memberId: r.owner_user_id ? String(r.owner_user_id) : null,
      label: storeNameById[storeId] || storeId.slice(0, 8),
      type: "CASH_TOP_UP",
      amountLabel: cashMinorLabel(Math.trunc(Number(r.amount_minor) || 0)),
      status: String(r.status ?? ""),
      at: String(r.created_at ?? ""),
      href: "/admin/delivery-ads/cash-charges",
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: r.owner_user_id ? memberHref(String(r.owner_user_id)) : null,
      meta: null,
    };
  });

  const coinWdRows: FinanceSectionRow[] = (
    coinWdUnavailable ? [] : ((coinWithdrawRes.data ?? []) as Record<string, unknown>[])
  ).map((r) => {
    const storeId = String(r.store_id ?? "");
    return {
      id: String(r.id ?? ""),
      storeId,
      memberId: r.owner_user_id ? String(r.owner_user_id) : null,
      label: storeNameById[storeId] || storeId.slice(0, 8),
      type: "COIN_WITHDRAWAL",
      amountLabel: `${Math.trunc(Number(r.amount) || 0).toLocaleString()} Coin`,
      status: String(r.status ?? ""),
      at: String(r.created_at ?? ""),
      href: "/admin/finance#coin-withdrawals",
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: r.owner_user_id ? memberHref(String(r.owner_user_id)) : null,
      meta: r.source_kind ? String(r.source_kind) : null,
    };
  });

  const settlementRows: FinanceSectionRow[] = payableRows.map((r) => ({
    id: r.orderId,
    storeId: r.storeId,
    memberId: null,
    label: r.storeName || storeNameById[r.storeId] || r.storeId.slice(0, 8),
    type: "PLATFORM_PAYABLE",
    amountLabel: `held ${phpMajor(r.heldPhp)} · gift rail ${phpMajor(r.giftRailPhp)} · coin ${phpMajor(r.heldPaidByCoinPhp)} · payable ${phpMajor(r.payablePhp)}`,
    status: "payable",
    at: r.createdAt,
    href: `${PAYABLE_QUEUE_HREF}&store_id=${encodeURIComponent(r.storeId)}`,
    statementHref: r.storeId ? businessCcFinancialStatementHref(r.storeId) : null,
    memberHref: null,
    meta: `order=${r.orderNo}`,
  }));
  const payableCount = stlUnavailable ? null : (payableSummary?.payableOrders ?? null);

  const obligationSectionRows: FinanceSectionRow[] = [...oblByStore.entries()].slice(0, 20).map(
    ([storeId, agg]) => ({
      id: storeId,
      storeId,
      memberId: null,
      label: storeNameById[storeId] || storeId.slice(0, 8),
      type: "UNPAID_SALE_FEE",
      amountLabel: cashMinorLabel(agg.outstanding),
      status: "unpaid",
      at: agg.oldest,
      href: businessCcFinancialStatementHref(storeId),
      statementHref: businessCcFinancialStatementHref(storeId),
      memberHref: null,
      meta: agg.sampleOrder ? `order=${agg.sampleOrder.slice(0, 8)}` : null,
    })
  );

  const coinCredits: FinanceSectionRow[] = [];
  const coinConversions: FinanceSectionRow[] = [];
  for (const row of coinLedgerRes.error
    ? []
    : ((coinLedgerRes.data ?? []) as Record<string, unknown>[])) {
    const kind = String(row.entry_kind ?? "");
    const storeId = String(row.store_id ?? "");
    const relatedType = String(row.related_type ?? "");
    const relatedId = String(row.related_id ?? "");
    const amount = Math.trunc(Number(row.amount) || 0);
    const base: FinanceSectionRow = {
      id: String(row.id ?? ""),
      storeId,
      memberId: null,
      label: storeNameById[storeId] || storeId.slice(0, 8),
      type: kind,
      amountLabel: `${Math.abs(amount).toLocaleString()} Coin`,
      status: "ledger",
      at: String(row.created_at ?? ""),
      href: storeId ? businessCcFinancialStatementHref(storeId) : "/admin/finance",
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: null,
      meta:
        relatedId && (kind === "SALE_EARN" || kind === "ECONOMIC_INFLOW")
          ? `${relatedType || "ref"}:${relatedId.slice(0, 8)}`
          : relatedId
            ? `${relatedType || "ref"}:${relatedId.slice(0, 8)}`
            : null,
    };
    if (kind === "SALE_EARN" || kind === "ECONOMIC_INFLOW") coinCredits.push(base);
    if (kind === "CONVERT_TO_BUSINESS_CASH") {
      const meta = row.meta && typeof row.meta === "object" ? (row.meta as Record<string, unknown>) : null;
      const rateRaw = meta?.applied_rate ?? meta?.rate ?? meta?.conversion_rate;
      const rate =
        rateRaw != null && Number.isFinite(Number(rateRaw)) ? Number(rateRaw) : null;
      coinConversions.push({
        ...base,
        meta: rate != null ? `applied_rate=${rate}` : "applied_rate=NOT_AVAILABLE",
      });
    }
  }

  const cashRecent: FinanceSectionRow[] = [];
  const refundRows: FinanceSectionRow[] = [];
  for (const row of cashLedgerRes.error
    ? []
    : ((cashLedgerRes.data ?? []) as Record<string, unknown>[])) {
    const kind = String(row.entry_kind ?? "");
    const storeId = String(row.store_id ?? "");
    const relatedType = String(row.related_type ?? "");
    const relatedId = String(row.related_id ?? "");
    const minor = Math.trunc(Number(row.amount_minor) || 0);
    const direction = String(row.direction ?? "");
    const item: FinanceSectionRow = {
      id: String(row.id ?? ""),
      storeId,
      memberId: null,
      label: storeNameById[storeId] || storeId.slice(0, 8),
      type: `${kind}/${direction || "n/a"}`,
      amountLabel: cashMinorLabel(minor),
      status: direction || "ledger",
      at: String(row.created_at ?? ""),
      href: storeId ? businessCcFinancialStatementHref(storeId) : "/admin/finance",
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: null,
      meta: relatedId
        ? `${relatedType || "ref"}:${relatedId.slice(0, 8)}`
        : null,
    };
    cashRecent.push(item);
    if (kind === "AD_REFUND" || kind === "PARTNER_REFUND") {
      refundRows.push({
        ...item,
        type: kind,
        meta: `Cash refund · ${item.meta ?? "no-ref"}`,
      });
    }
  }

  // Order refunds (distinct from Cash ad refund) — FIN-07: refunded store_orders, not legacy
  // store_settlements.refund_amount (snapshots stopped 2026-09-15). Full refund only.
  const { data: refundedOrders } = await sb
    .from("store_orders")
    .select("id, order_no, store_id, payment_amount, order_status, refunded_at")
    .eq("order_status", "refunded")
    .not("refunded_at", "is", null)
    .order("refunded_at", { ascending: false })
    .limit(15);
  for (const r of (refundedOrders ?? []) as Record<string, unknown>[]) {
    const storeId = String(r.store_id ?? "");
    const orderId = String(r.id ?? "");
    refundRows.push({
      id: `order-refund:${orderId}`,
      storeId,
      memberId: null,
      label: storeNameById[storeId] || storeId.slice(0, 8) || "Store",
      type: "ORDER_REFUND",
      amountLabel: phpMajor(Number(r.payment_amount) || 0),
      status: String(r.order_status ?? ""),
      at: String(r.refunded_at ?? ""),
      href: `/admin/store-orders?order_id=${encodeURIComponent(orderId)}`,
      statementHref: storeId ? businessCcFinancialStatementHref(storeId) : null,
      memberHref: null,
      meta: r.order_no ? `order=${String(r.order_no)}` : `order=${orderId.slice(0, 8)}`,
    });
  }

  /** S3 — 합계는 SQL(미납 화면과 같은 함수의 summary)만. 실패하면 null (40행 목록 합으로 대신하지 않는다). */
  const outstandingSums = outstandingSumsRes.error
    ? null
    : outstandingSumsFromLedgerSummary((outstandingSumsRes.data as { summary?: unknown } | null)?.summary);
  const outstandingMinor = outstandingSums ? outstandingSums.outstandingMinor : null;

  const recent: FinanceSectionRow[] = [
    ...pointPendingRows.map((r) => ({ ...r, type: `POINT/${r.type}` })),
    ...cashPendingRows,
    ...coinWdRows,
    ...coinCredits.slice(0, 10),
    ...coinConversions.slice(0, 10),
    ...cashRecent.slice(0, 15),
    ...settlementRows.slice(0, 10),
    ...obligationSectionRows.slice(0, 8),
    ...refundRows.slice(0, 10),
  ]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 40);

  return {
    generatedAt: new Date().toISOString(),
    actionRequired: actionRequired.slice(0, 40),
    queues: {
      point: {
        count: pointUnavailable ? null : pointPending.length,
        unavailable: pointUnavailable,
        source: "point_charge_requests actionable",
        href: "/admin/point-charges",
      },
      cash: {
        count: cashUnavailable ? null : cashPendingRows.length,
        unavailable: cashUnavailable,
        source: "business_cash_charge_requests PENDING",
        href: "/admin/delivery-ads/cash-charges",
      },
      coinWithdraw: {
        count: coinWdUnavailable ? null : coinWdRows.length,
        unavailable: coinWdUnavailable,
        source: "coin_withdrawal_requests REQUESTED",
        href: "/admin/finance#coin-withdrawals",
      },
      settlement: {
        count: payableCount,
        unavailable: stlUnavailable,
        source: "store_platform_payable_page payable",
        href: PAYABLE_QUEUE_HREF,
      },
      obligationStores: {
        count: oblUnavailable ? null : oblByStore.size,
        unavailable: oblUnavailable,
        source: "store_sale_fee_obligations outstanding (store count within 40 oldest rows)",
        href: "/admin/finance#obligations",
      },
    },
    currentState: [
      {
        id: "point_pending",
        labelKo: "Point 충전 대기",
        labelEn: "Point charges pending",
        value: pointUnavailable ? null : pointPending.length,
        href: "/admin/point-charges",
        source: "point_charge_requests",
        currencyNote: "POINT",
      },
      {
        id: "cash_pending",
        labelKo: "Cash 충전 대기",
        labelEn: "Cash top-ups pending",
        value: cashUnavailable ? null : cashPendingRows.length,
        href: "/admin/delivery-ads/cash-charges",
        source: "business_cash_charge_requests",
        currencyNote: "CASH",
      },
      {
        id: "coin_withdraw",
        labelKo: "Coin 출금 대기",
        labelEn: "Coin withdrawals open",
        value: coinWdUnavailable ? null : coinWdRows.length,
        href: "/admin/finance#coin-withdrawals",
        source: "coin_withdrawal_requests",
        currencyNote: "COIN",
      },
      {
        id: "settlement_pending",
        labelKo: "플랫폼 지급 의무",
        labelEn: "Platform payable orders",
        value: payableCount,
        href: PAYABLE_QUEUE_HREF,
        source: "store_platform_payable_page",
        currencyNote: "PHP payable (gift/coupon held by platform)",
      },
      {
        id: "obligation_stores",
        labelKo: "미납 수수료 매장",
        labelEn: "Stores with unpaid fee",
        value: oblUnavailable ? null : oblByStore.size,
        href: "/admin/finance#obligations",
        source: "store_sale_fee_obligations",
        currencyNote: "CASH obligation",
      },
    ],
    point: {
      pendingRows: pointPendingRows,
      unavailable: pointUnavailable,
      source: "point_charge_requests",
      queueHref: "/admin/point-charges",
    },
    coin: {
      withdrawRows: coinWdRows,
      recentCredits: coinCredits.slice(0, 15),
      recentConversions: coinConversions.slice(0, 15),
      unavailable: coinWdUnavailable && !!coinLedgerRes.error,
      source: "coin_withdrawal_requests + store_economic_point_ledger",
      queueHref: "/admin/finance#coin-withdrawals",
    },
    cash: {
      pendingTopUps: cashPendingRows,
      recentLedger: cashRecent.slice(0, 20),
      unavailable: cashUnavailable && !!cashLedgerRes.error,
      source: "business_cash_charge_requests + business_cash_ledger",
      queueHref: "/admin/delivery-ads/cash-charges",
    },
    obligations: {
      rows: obligationSectionRows,
      storeCount: oblUnavailable ? null : oblByStore.size,
      outstandingMinor,
      unavailable: oblUnavailable,
      source: "store_sale_fee_obligations",
    },
    settlements: {
      rows: settlementRows,
      pendingCount: payableCount,
      payablePhp: payableSummary?.payablePhp ?? null,
      directCollectedPhp: payableSummary?.directCollectedPhp ?? null,
      legacyOpenSettlementPhp: payableSummary?.legacyOpenSettlementPhp ?? null,
      legacyOpenSettlementCount: payableSummary?.legacyOpenSettlementCount ?? null,
      unavailable: stlUnavailable,
      source: "store_platform_payable_page",
      queueHref: PAYABLE_QUEUE_HREF,
    },
    refunds: {
      rows: refundRows.slice(0, 20),
      unavailable: false,
      source: "business_cash_ledger refunds + store_orders (refunded)",
    },
    recent,
    primaryEntries: [
      {
        id: "point_queue",
        labelKo: "Point 충전 큐",
        labelEn: "Point charge queue",
        href: "/admin/point-charges",
        frequency: "REALTIME_CRITICAL",
      },
      {
        id: "cash_queue",
        labelKo: "Cash 충전 큐",
        labelEn: "Cash top-up queue",
        href: "/admin/delivery-ads/cash-charges",
        frequency: "REALTIME_CRITICAL",
      },
      {
        id: "settlements",
        labelKo: "플랫폼 지급 의무",
        labelEn: "Platform payable",
        href: PAYABLE_QUEUE_HREF,
        frequency: "DAILY",
      },
      {
        id: "coin_withdraw",
        labelKo: "Coin 출금",
        labelEn: "Coin withdrawals",
        href: "/admin/finance#coin-withdrawals",
        frequency: "DAILY",
      },
      {
        id: "statement",
        labelKo: "매장 재무 명세서 (B3)",
        labelEn: "Store financial statement (B3)",
        href: "/admin/business",
        frequency: "FREQUENT",
      },
      {
        id: "support_control_plane",
        labelKo: "고객지원 관제 (B6)",
        labelEn: "Support control plane (B6)",
        href: "/admin/support?filter=ACTIONABLE#action-required",
        frequency: "REALTIME_CRITICAL",
      },
      {
        id: "ads_control_plane",
        labelKo: "광고 / 노출 관제 (B5)",
        labelEn: "Ads / Exposure control plane (B5)",
        href: "/admin/delivery-ads/manage#action-required",
        frequency: "FREQUENT",
      },
      {
        id: "point_ledger",
        labelKo: "Point 원장",
        labelEn: "Point ledger",
        href: "/admin/points/ledger",
        frequency: "OCCASIONAL",
      },
      {
        id: "archive",
        labelKo: "보관 원장",
        labelEn: "Archive ledger",
        href: "/admin/store-point-ledger",
        frequency: "ARCHIVE",
      },
    ],
    sectionErrors,
    todaySummary: {
      day: todaySummary.day,
      cashInMinor: todaySummary.cashInMinor,
      cashOutMinor: todaySummary.cashOutMinor,
      coinEarned: todaySummary.coinEarned,
      coinConverted: todaySummary.coinConverted,
      unavailable: todaySummary.unavailable,
    },
  };
}
