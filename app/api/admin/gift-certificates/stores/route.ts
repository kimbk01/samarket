import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import {
  adminGiftProfileLabel,
  loadAdminGiftProfileMap,
} from "@/lib/gift-certificate/admin-gift-ops-profile";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { loadAdminGiftStoreMoneyMap, type AdminGiftStoreMoney } from "@/lib/gift-certificate/admin-gift-store-money";
import { adminGiftFetchAllRows, adminGiftFetchByIds } from "@/lib/gift-certificate/admin-gift-full-scan";
import { adminGiftIlikePattern, parseAdminGiftListPage } from "@/lib/gift-certificate/admin-gift-list-page";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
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
 * 쪽 크기 최대 20 (서버에서 고정, 재감사 2026-12-02). 매장별 금액은 매장 묶음 1벌로 읽는다(재감사 v2 §5-6 잔여 · 매장 수와 무관).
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

    const money = (await loadAdminGiftStoreMoneyMap(sb, [storeId])).get(storeId) as AdminGiftStoreMoney;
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

  // 재감사 v2 §5-6 잔여: 매장마다 질의 약 10번을 차례로 → 매장 묶음 1벌(매장 수와 무관)
  const moneyByStore = await loadAdminGiftStoreMoneyMap(sb, storeIds);
  const out = [];
  for (const sid of storeIds) {
    const meta = storeNameById.get(sid) ?? { name: "", owner: "" };
    const money = moneyByStore.get(sid) as AdminGiftStoreMoney;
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
