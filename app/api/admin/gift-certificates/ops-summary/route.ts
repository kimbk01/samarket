import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import {
  aggregateGiftRevenuePendingRecognized,
  isRedemptionRecognizedFromLedger,
} from "@/lib/gift-certificate/gift-revenue-recognition";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { adminGiftFetchAllRows, adminGiftFetchByIds } from "@/lib/gift-certificate/admin-gift-full-scan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OUTSTANDING_STATUSES = ["ACTIVE", "PARTIALLY_REDEEMED", "GIFT_LOCKED"] as const;

function int(v: unknown): number {
  return Math.trunc(Number(v) || 0);
}

/**
 * GET /api/admin/gift-certificates/ops-summary — 매장·DIBAY·재무 현황 숫자.
 * 플랫폼 감사 v3 §3-4: 건수는 `count: "exact", head: true`(행을 읽지 않음), 금액 합계는 상한 없이 끝까지 읽어 더한다
 * (예전 5천·2만 행 상한 → 데이터가 늘면 숫자가 조용히 틀림).
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sb = gate.sb;

  const range = (new URL(req.url).searchParams.get("range") ?? "all").trim().toLowerCase();
  const sinceMs =
    range === "today"
      ? Date.now() - 24 * 60 * 60 * 1000
      : range === "7d"
        ? Date.now() - 7 * 24 * 60 * 60 * 1000
        : range === "30d"
          ? Date.now() - 30 * 24 * 60 * 60 * 1000
          : null;
  const sinceIso = sinceMs != null ? new Date(sinceMs).toISOString() : null;

  const activeProductCount = (scope: "STORE" | "PLATFORM") => {
    let q = sb
      .from(GIFT_TABLES.products)
      .select("id", { count: "exact", head: true })
      .eq("active", true)
      .is("archived_at", null)
      .eq("gift_scope", scope);
    if (sinceIso) q = q.gte("created_at", sinceIso);
    return q;
  };
  const instanceCount = (scope: "STORE" | "PLATFORM" | null, status?: string) => {
    let q = sb.from(GIFT_TABLES.instances).select("id", { count: "exact", head: true });
    if (scope) q = q.eq("gift_scope", scope);
    if (status) q = q.eq("status", status);
    if (sinceIso) q = q.gte("created_at", sinceIso);
    return q;
  };

  const [
    storeProducts,
    platformProducts,
    storeInstances,
    platformInstances,
    lockedInstances,
    cashOutsPending,
    conversionsPending,
    recoveryOpen,
  ] = await Promise.all([
    activeProductCount("STORE"),
    activeProductCount("PLATFORM"),
    instanceCount("STORE"),
    instanceCount("PLATFORM"),
    instanceCount(null, "GIFT_LOCKED"),
    sb
      .from(GIFT_TABLES.cashOutRequests)
      .select("id", { count: "exact", head: true })
      .in("status", ["REQUESTED", "APPROVED"]),
    sb
      .from(GIFT_TABLES.conversionRequests)
      .select("id", { count: "exact", head: true })
      .eq("status", "REQUESTED"),
    sb
      .from(GIFT_TABLES.storeCashRecoveryObligations)
      .select("id", { count: "exact", head: true })
      .in("status", ["OPEN", "PARTIALLY_CLEARED"]),
  ]);
  const countErr = [
    storeProducts,
    platformProducts,
    storeInstances,
    platformInstances,
    lockedInstances,
    cashOutsPending,
    conversionsPending,
    recoveryOpen,
  ].find((r) => r.error);
  if (countErr?.error) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });

  // 미사용 잔액 (부채) — 범위 안 발급분 중 잔액이 남은 상품권 전부
  const outstandingRows = await adminGiftFetchAllRows<{ id: string; remaining_balance: number | null; gift_scope: string | null }>(
    (from, to) => {
      let q = sb
        .from(GIFT_TABLES.instances)
        .select("id, remaining_balance, gift_scope")
        .in("status", [...OUTSTANDING_STATUSES])
        .order("id", { ascending: true })
        .range(from, to);
      if (sinceIso) q = q.gte("created_at", sinceIso);
      return q;
    }
  );
  if (!outstandingRows.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });

  // 사용 원장 (범위 안 전부) + 원장 확정 기록 + 상품권 종류
  const redemptionRows = await adminGiftFetchAllRows<{
    id: string;
    instance_id: string | null;
    reversed: boolean | null;
    redeemed_amount: number | null;
    platform_fee_amount: number | null;
    merchant_net_amount: number | null;
  }>((from, to) => {
    let q = sb
      .from(GIFT_TABLES.redemptions)
      .select("id, instance_id, reversed, redeemed_amount, platform_fee_amount, merchant_net_amount")
      .order("id", { ascending: true })
      .range(from, to);
    if (sinceIso) q = q.gte("created_at", sinceIso);
    return q;
  });
  if (!redemptionRows.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });

  const redemptionIds = redemptionRows.rows.map((r) => String(r.id));
  const ledgerRows = await adminGiftFetchByIds<{ redemption_id: string | null; entry_type: string | null; amount: number | null }>(
    redemptionIds,
    (batch, from, to) =>
      sb
        .from(GIFT_TABLES.revenueLedger)
        .select("id, redemption_id, entry_type, amount")
        .in("redemption_id", batch)
        .in("entry_type", ["REVENUE_AVAILABLE", "RECOGNITION_CORRECTION", "REVERSED"])
        .order("id", { ascending: true })
        .range(from, to)
  );
  if (!ledgerRows.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });

  const scopeRows = await adminGiftFetchByIds<{ id: string; gift_scope: string | null }>(
    redemptionRows.rows.map((r) => String(r.instance_id ?? "")),
    (batch, from, to) =>
      sb.from(GIFT_TABLES.instances).select("id, gift_scope").in("id", batch).order("id", { ascending: true }).range(from, to)
  );
  if (!scopeRows.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });

  const scopeOf = (raw: unknown): "STORE" | "PLATFORM" => (String(raw ?? "") === "PLATFORM" ? "PLATFORM" : "STORE");

  let storeOutstanding = 0;
  let platformOutstanding = 0;
  for (const r of outstandingRows.rows) {
    const bal = Math.max(0, int(r.remaining_balance));
    if (scopeOf(r.gift_scope) === "PLATFORM") platformOutstanding += bal;
    else storeOutstanding += bal;
  }

  const ledgerByRedemption = new Map<string, Array<{ entry_type: string; amount: number }>>();
  for (const lr of ledgerRows.rows) {
    const rid = String(lr.redemption_id ?? "");
    if (!rid) continue;
    const list = ledgerByRedemption.get(rid) ?? [];
    list.push({ entry_type: String(lr.entry_type ?? ""), amount: int(lr.amount) });
    ledgerByRedemption.set(rid, list);
  }
  const scopeByInstance = new Map(scopeRows.rows.map((r) => [String(r.id), scopeOf(r.gift_scope)]));

  let storeRedeemedGross = 0;
  let platformRedeemedGross = 0;
  const revRows = redemptionRows.rows.map((r) => {
    const gross = int(r.redeemed_amount);
    if (r.reversed !== true) {
      if (scopeByInstance.get(String(r.instance_id ?? "")) === "PLATFORM") platformRedeemedGross += gross;
      else storeRedeemedGross += gross;
    }
    return {
      reversed: r.reversed === true,
      recognized: isRedemptionRecognizedFromLedger(ledgerByRedemption.get(String(r.id)) ?? []),
      redeemedAmount: gross,
      platformFeeAmount: int(r.platform_fee_amount),
      merchantNetAmount: int(r.merchant_net_amount),
    };
  });
  const split = aggregateGiftRevenuePendingRecognized(revRows);

  const storeActiveProducts = storeProducts.count ?? 0;
  const platformActiveProducts = platformProducts.count ?? 0;
  const storeIssued = storeInstances.count ?? 0;
  const platformIssued = platformInstances.count ?? 0;

  return NextResponse.json({
    ok: true,
    range: range === "today" || range === "7d" || range === "30d" ? range : "all",
    activeProducts: storeActiveProducts + platformActiveProducts,
    issuedInstances: storeIssued + platformIssued,
    outstandingGiftValue: storeOutstanding + platformOutstanding,
    giftLockedCount: lockedInstances.count ?? 0,
    redeemedGross: split.pendingGross + split.recognizedGross,
    pendingGross: split.pendingGross,
    pendingPlatformFee: split.pendingPlatformFee,
    pendingMerchantNet: split.pendingMerchantNet,
    recognizedGross: split.recognizedGross,
    recognizedPlatformFee: split.recognizedPlatformFee,
    recognizedMerchantNet: split.recognizedMerchantNet,
    cashOutPendingCount: cashOutsPending.count ?? 0,
    storeCashConversionPendingCount: conversionsPending.count ?? 0,
    openRecoveryCount: recoveryOpen.count ?? 0,
    storeGift: {
      activeProducts: storeActiveProducts,
      issuedInstances: storeIssued,
      outstanding: storeOutstanding,
      redeemedGross: storeRedeemedGross,
    },
    platformGift: {
      activeProducts: platformActiveProducts,
      issuedInstances: platformIssued,
      outstanding: platformOutstanding,
      redeemedGross: platformRedeemedGross,
    },
  });
}
