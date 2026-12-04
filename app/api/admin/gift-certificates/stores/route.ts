import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import {
  adminGiftProfileLabel,
  loadAdminGiftProfileMap,
} from "@/lib/gift-certificate/admin-gift-ops-profile";
import {
  aggregateGiftRevenuePendingRecognized,
  isRedemptionRecognizedFromLedger,
} from "@/lib/gift-certificate/gift-revenue-recognition";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { loadGiftRailPayoutSummary } from "@/lib/gift-certificate/gift-rail-payout";
import { adminGiftFetchAllRows, adminGiftFetchByIds } from "@/lib/gift-certificate/admin-gift-full-scan";
import { adminGiftIlikePattern, parseAdminGiftListPage } from "@/lib/gift-certificate/admin-gift-list-page";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function n(v: unknown): number {
  return Math.trunc(Number(v) || 0);
}

/**
 * 매장별 상품권 금액 — 플랫폼 감사 v3 §3-4: 예전에는 사용 2,000행·원장 10,000행·발급 2,000행 등 정해진 개수까지만 읽어
 * 데이터가 늘면 합계가 조용히 틀렸다. 이제 모든 목록을 1,000행씩 끝까지 읽어 더한다(`adminGiftFetchAllRows`).
 */
async function storeMoneySnapshot(sb: SupabaseClient, storeId: string) {
  const all = async <T,>(read: Promise<{ ok: true; rows: T[] } | { ok: false; error: string }>): Promise<T[]> => {
    const r = await read;
    if (!r.ok) throw new Error(r.error);
    return r.rows;
  };
  const [
    { data: avail },
    { data: cash },
    recoveryRows,
    cashOuts,
    conversions,
    redemptions,
    ledgerRows,
    activeProductsHead,
    instances,
  ] = await Promise.all([
    sb.rpc("gift_certificate_store_revenue_available", { p_store_id: storeId }),
    sb.from(GIFT_TABLES.storeCashAccounts).select("balance").eq("store_id", storeId).maybeSingle(),
    all(
      adminGiftFetchAllRows<Record<string, unknown>>((from, to) =>
        sb
          .from(GIFT_TABLES.storeCashRecoveryObligations)
          .select("id, amount_remaining, status")
          .eq("store_id", storeId)
          .in("status", ["OPEN", "PARTIALLY_CLEARED"])
          .order("id")
          .range(from, to)
      )
    ),
    all(
      adminGiftFetchAllRows<Record<string, unknown>>((from, to) =>
        sb.from(GIFT_TABLES.cashOutRequests).select("id, amount, status").eq("store_id", storeId).order("id").range(from, to)
      )
    ),
    all(
      adminGiftFetchAllRows<Record<string, unknown>>((from, to) =>
        sb.from(GIFT_TABLES.conversionRequests).select("id, amount, status").eq("store_id", storeId).order("id").range(from, to)
      )
    ),
    all(
      adminGiftFetchAllRows<Record<string, unknown>>((from, to) =>
        sb
          .from(GIFT_TABLES.redemptions)
          .select("id, redeemed_amount, platform_fee_amount, merchant_net_amount, reversed")
          .eq("store_id", storeId)
          .order("id")
          .range(from, to)
      )
    ),
    all(
      adminGiftFetchAllRows<Record<string, unknown>>((from, to) =>
        sb
          .from(GIFT_TABLES.revenueLedger)
          .select("id, redemption_id, entry_type, amount")
          .eq("store_id", storeId)
          .in("entry_type", ["REVENUE_AVAILABLE", "RECOGNITION_CORRECTION", "REVERSED"])
          .order("id")
          .range(from, to)
      )
    ),
    sb.from(GIFT_TABLES.products).select("id", { count: "exact", head: true }).eq("store_id", storeId).eq("active", true),
    all(
      adminGiftFetchAllRows<Record<string, unknown>>((from, to) =>
        sb.from(GIFT_TABLES.instances).select("id, remaining_balance, status").eq("store_id", storeId).order("id").range(from, to)
      )
    ),
  ]);

  const ledgerByRedemption = new Map<string, Array<{ entry_type: string; amount: number }>>();
  for (const lr of ledgerRows ?? []) {
    const rid = s((lr as { redemption_id?: string }).redemption_id);
    if (!rid) continue;
    const list = ledgerByRedemption.get(rid) ?? [];
    list.push({
      entry_type: s((lr as { entry_type?: string }).entry_type),
      amount: n((lr as { amount?: number }).amount),
    });
    ledgerByRedemption.set(rid, list);
  }

  const revRows = ((redemptions ?? []) as Record<string, unknown>[]).map((r) => {
    const id = s(r.id);
    return {
      reversed: r.reversed === true,
      recognized: isRedemptionRecognizedFromLedger(ledgerByRedemption.get(id) ?? []),
      redeemedAmount: n(r.redeemed_amount),
      platformFeeAmount: n(r.platform_fee_amount),
      merchantNetAmount: n(r.merchant_net_amount),
    };
  });
  const split = aggregateGiftRevenuePendingRecognized(revRows);

  let cashOutHold = 0;
  let cashOutRequested = 0;
  let cashOutPaid = 0;
  for (const raw of cashOuts ?? []) {
    const r = raw as { amount?: number; status?: string };
    const amt = n(r.amount);
    const st = s(r.status).toUpperCase();
    if (st === "REQUESTED") cashOutRequested += amt;
    else if (st === "APPROVED") cashOutHold += amt;
    else if (st === "PAID") cashOutPaid += amt;
  }

  let conversionPending = 0;
  let conversionConverted = 0;
  for (const raw of conversions ?? []) {
    const r = raw as { amount?: number; status?: string };
    const amt = n(r.amount);
    const st = s(r.status).toUpperCase();
    if (st === "REQUESTED") conversionPending += amt;
    else if (st === "APPROVED" || st === "COMPLETED") conversionConverted += amt;
  }

  const openRecovery = ((recoveryRows ?? []) as Record<string, unknown>[]).reduce(
    (sum, r) => sum + Math.max(0, n(r.amount_remaining)),
    0
  );

  let outstanding = 0;
  let issued = 0;
  for (const raw of instances ?? []) {
    const r = raw as { remaining_balance?: number; status?: string };
    issued += 1;
    const st = s(r.status);
    if (st === "ACTIVE" || st === "PARTIALLY_REDEEMED" || st === "GIFT_LOCKED") {
      outstanding += Math.max(0, n(r.remaining_balance));
    }
  }

  const availableRevenue =
    typeof avail === "number" ? Math.trunc(avail) : Math.trunc(Number(avail) || 0);
  // D-2 option A: gift merchant net is paid on the gift rail (admin gift payout) — same SQL reader as Owner.
  const railPayout = await loadGiftRailPayoutSummary(sb, storeId);

  return {
    availableRevenue,
    giftRailPaidOut: railPayout?.paidOutPhp ?? 0,
    giftRailPayoutCount: railPayout?.payoutCount ?? 0,
    storeCashBalance: cash ? n((cash as { balance?: number }).balance) : 0,
    openRecoveryAmount: openRecovery,
    pendingMerchantNet: split.pendingMerchantNet,
    recognizedMerchantNet: split.recognizedMerchantNet,
    redeemedGross: split.pendingGross + split.recognizedGross,
    pendingGross: split.pendingGross,
    recognizedGross: split.recognizedGross,
    cashOutHold,
    cashOutRequested,
    cashOutPaid,
    storeCashConversionPending: conversionPending,
    storeCashConverted: conversionConverted,
    outstandingBalance: outstanding,
    issuedInstances: issued,
    activeProducts: activeProductsHead.count ?? 0,
  };
}

async function respondIssuance(
  sb: SupabaseClient,
  rows: Record<string, unknown>[],
  total: number,
  pageReq: { page: number; size: number }
) {
  const ownerIds = rows.map((r) => s(r.owner_user_id)).filter(Boolean);
  const profiles = await loadAdminGiftProfileMap(sb, ownerIds);
  return NextResponse.json({
    ok: true,
    purpose: "issuance",
    total,
    page: pageReq.page,
    size: pageReq.size,
    stores: rows.map((r) => ({
      storeId: s(r.id),
      storeName: s(r.store_name),
      ownerUserId: s(r.owner_user_id),
      ownerLabel: adminGiftProfileLabel(profiles.get(s(r.owner_user_id))),
      approvalStatus: s(r.approval_status),
      isVisible: r.is_visible === true,
      businessType: s(r.business_type),
      categoryName: "",
    })),
  });
}

/**
 * 쪽 크기 최대 20 (서버에서 고정) — 매장별 금액은 매장마다 질의 9번이라 쪽 크기 × 9 만큼 질의가 늘어난다 (재감사 2026-12-02).
 * 개설용 매장 고르기도 같은 상한.
 */
export const ADMIN_GIFT_STORES_MAX_PAGE_SIZE = 20;

function parseStoresPage(sp: URLSearchParams) {
  const p = parseAdminGiftListPage(sp);
  const size = Math.min(p.size, ADMIN_GIFT_STORES_MAX_PAGE_SIZE);
  const from = (p.page - 1) * size;
  return { ...p, size, from, to: from + size - 1 };
}

/** GET /api/admin/gift-certificates/stores — store settlement rollup + optional detail parity.
 *  `purpose=issuance` — Admin Gift create picker: all Admin-eligible stores (not gift-product-derived).
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sb = gate.sb;
  const url = new URL(req.url);
  const storeId = s(url.searchParams.get("storeId"));
  const purpose = s(url.searchParams.get("purpose")).toLowerCase();
  const q = s(url.searchParams.get("q"));

  /**
   * Issuance picker — must NOT reuse settlement list (stores that already have gift products).
   * 재감사 2026-12-02: 예전 400행(이름순) 상한 + 화면 거름 → 서버 검색(`q` = 매장 이름 · 매장 id) + 쪽 넘김(`page`·`size` → `total`).
   * 고를 수 있는 매장 조건은 그대로: 승인·정지, 검색 중이면 심사 중도.
   */
  if (purpose === "issuance") {
    const pageReq = parseStoresPage(url.searchParams);
    const statuses = q ? ["approved", "suspended", "under_review"] : ["approved", "suspended"];
    let query = sb
      .from("stores")
      .select("id, store_name, owner_user_id, approval_status, is_visible, business_type", { count: "exact" })
      .in("approval_status", statuses);
    if (q) {
      // 매장 id 는 전체 uuid 일 때만 일치 검사 (uuid 열 부분 검색은 형 변환 오류)
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q);
      query = isUuid
        ? query.or(`store_name.ilike.${adminGiftIlikePattern(q)},id.eq.${q.toLowerCase()}`)
        : query.ilike("store_name", adminGiftIlikePattern(q));
    }
    const { data, error, count } = await query
      .order("store_name", { ascending: true })
      .order("id", { ascending: true })
      .range(pageReq.from, pageReq.to);
    if (error) return internalErrorResponse("load_failed", "[/api/admin/gift-certificates/stores GET]", error);
    return respondIssuance(sb, (data ?? []) as Record<string, unknown>[], count ?? 0, pageReq);
  }

  if (storeId) {
    const { data: store, error } = await sb
      .from("stores")
      .select("id, store_name, owner_user_id")
      .eq("id", storeId)
      .maybeSingle();
    if (error) return internalErrorResponse("load_failed", "[/api/admin/gift-certificates/stores GET]", error);
    if (!store) return NextResponse.json({ ok: false, error: "store_not_found" }, { status: 404 });

    const money = await storeMoneySnapshot(sb, storeId);
    const ownerId = s((store as { owner_user_id?: string }).owner_user_id);
    const profiles = await loadAdminGiftProfileMap(sb, [ownerId]);
    const adminValue = {
      recognizedMerchantNet: money.recognizedMerchantNet,
      availableRevenue: money.availableRevenue,
      giftRailPaidOut: money.giftRailPaidOut,
      cashOutHold: money.cashOutHold,
      cashOutPaid: money.cashOutPaid,
      conversionPending: money.storeCashConversionPending,
      converted: money.storeCashConverted,
      storeCash: money.storeCashBalance,
      recovery: money.openRecoveryAmount,
    };
    // Same RPC + same rollups — Owner UI uses available/storeCash/recovery from same sources.
    const ownerValue = {
      recognizedMerchantNet: money.recognizedMerchantNet,
      availableRevenue: money.availableRevenue,
      giftRailPaidOut: money.giftRailPaidOut,
      cashOutHold: money.cashOutHold,
      cashOutPaid: money.cashOutPaid,
      conversionPending: money.storeCashConversionPending,
      converted: money.storeCashConverted,
      storeCash: money.storeCashBalance,
      recovery: money.openRecoveryAmount,
    };
    const parityOk =
      adminValue.availableRevenue === ownerValue.availableRevenue &&
      adminValue.storeCash === ownerValue.storeCash &&
      adminValue.recovery === ownerValue.recovery &&
      adminValue.recognizedMerchantNet === ownerValue.recognizedMerchantNet;

    return NextResponse.json({
      ok: true,
      store: {
        storeId,
        storeName: s((store as { store_name?: string }).store_name),
        ownerUserId: ownerId,
        ownerLabel: adminGiftProfileLabel(profiles.get(ownerId)),
        ...money,
        adminValue,
        ownerValue,
        parityOk,
      },
    });
  }

  // 플랫폼 감사 v3 §3-4: 예전에는 상품 2,000행에서 매장을 모아 앞 100곳만 보였다 → 끝까지 읽고 서버 쪽 넘김·검색(매장 이름)
  const page = parseStoresPage(url.searchParams);
  const productStores = await adminGiftFetchAllRows<{ id?: string; store_id?: string }>((from, to) =>
    sb.from(GIFT_TABLES.products).select("id, store_id").order("id").range(from, to)
  );
  if (!productStores.ok) return adminErrorResponse(productStores.error, 500);
  const allStoreIds = [...new Set(productStores.rows.map((r) => s(r.store_id)).filter(Boolean))];

  if (!allStoreIds.length) {
    return NextResponse.json({ ok: true, stores: [], total: 0, page: page.page, size: page.size });
  }

  const storeRead = await adminGiftFetchByIds<Record<string, unknown>>(allStoreIds, (batch, from, to) =>
    sb.from("stores").select("id, store_name, owner_user_id").in("id", batch).order("id").range(from, to)
  );
  if (!storeRead.ok) return NextResponse.json({ ok: false, error: storeRead.error }, { status: 500 });
  const storeNameById = new Map(
    storeRead.rows.map((r) => [s(r.id), { name: s(r.store_name), owner: s(r.owner_user_id) }])
  );
  const ql = page.q.toLowerCase();
  const matched = allStoreIds
    .filter((sid) => !ql || (storeNameById.get(sid)?.name ?? "").toLowerCase().includes(ql))
    .sort((x, y) => (storeNameById.get(x)?.name ?? "").localeCompare(storeNameById.get(y)?.name ?? "") || x.localeCompare(y));
  const storeIds = matched.slice(page.from, page.to + 1);
  const profiles = await loadAdminGiftProfileMap(
    sb,
    storeIds.map((sid) => storeNameById.get(sid)?.owner ?? "")
  );

  const out = [];
  for (const sid of storeIds) {
    const meta = storeNameById.get(sid) ?? { name: "", owner: "" };
    const money = await storeMoneySnapshot(sb, sid);
    out.push({
      storeId: sid,
      storeName: meta.name,
      ownerUserId: meta.owner,
      ownerLabel: adminGiftProfileLabel(profiles.get(meta.owner)),
      ...money,
    });
  }

  return NextResponse.json({ ok: true, stores: out, total: matched.length, page: page.page, size: page.size });
}
