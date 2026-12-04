import { NextResponse, type NextRequest } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import {
  adminGiftProfileLabel,
  loadAdminGiftProfileMap,
} from "@/lib/gift-certificate/admin-gift-ops-profile";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { adminGiftIlikePattern, parseAdminGiftListPage } from "@/lib/gift-certificate/admin-gift-list-page";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/gift-certificates/conversions — 과거 전환 기록 (읽기 전용).
 * 서버 쪽 넘김·검색 (플랫폼 감사 v3 §3-4 — 예전 100건 상한): `page`·`size`·`q`(매장 이름) → `{ conversions, total }`.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sb = gate.sb;
  const page = parseAdminGiftListPage(new URL(req.url).searchParams);
  let storeFilterIds: string[] | null = null;
  if (page.q) {
    const { data: storeHits } = await sb.from("stores").select("id").ilike("store_name", adminGiftIlikePattern(page.q)).limit(200);
    storeFilterIds = ((storeHits ?? []) as { id?: string }[]).map((r) => String(r.id ?? "")).filter(Boolean);
    if (storeFilterIds.length === 0) {
      return NextResponse.json({ ok: true, conversions: [], total: 0, page: page.page, size: page.size });
    }
  }

  let listQuery = sb
    .from(GIFT_TABLES.conversionRequests)
    .select(
      "id, store_id, owner_user_id, amount, status, idempotency_key, approved_by, approved_at, created_at",
      { count: "exact" }
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(page.from, page.to);
  if (storeFilterIds) listQuery = listQuery.in("store_id", storeFilterIds);
  const { data, error, count } = await listQuery;
  if (error) {
    return internalErrorResponse("load_failed", "[/api/admin/gift-certificates/conversions GET]", error);
  }

  const rows = data ?? [];
  const storeIds = [...new Set(rows.map((r) => String(r.store_id)))];
  const ownerIds = rows.map((r) => String((r as { owner_user_id?: string }).owner_user_id ?? ""));
  const storeNameById = new Map<string, string>();
  const cashByStore = new Map<string, number>();
  const availByStore = new Map<string, number>();
  const recoveryByStore = new Map<string, number>();
  const profiles = await loadAdminGiftProfileMap(sb, ownerIds);

  if (storeIds.length > 0) {
    const [{ data: stores }, { data: cashRows }, { data: recoveryRows }] = await Promise.all([
      sb.from("stores").select("id, store_name").in("id", storeIds).limit(200),
      sb.from(GIFT_TABLES.storeCashAccounts).select("store_id, balance").in("store_id", storeIds).limit(200),
      sb
        .from(GIFT_TABLES.storeCashRecoveryObligations)
        .select("store_id, amount_remaining, status")
        .in("store_id", storeIds)
        .in("status", ["OPEN", "PARTIALLY_CLEARED"])
        .limit(200),
    ]);
    for (const s of stores ?? []) {
      storeNameById.set(String((s as { id: string }).id), String((s as { store_name?: string }).store_name ?? ""));
    }
    for (const c of cashRows ?? []) {
      cashByStore.set(
        String((c as { store_id: string }).store_id),
        Math.trunc(Number((c as { balance?: number }).balance) || 0)
      );
    }
    for (const o of recoveryRows ?? []) {
      const sid = String((o as { store_id: string }).store_id);
      recoveryByStore.set(
        sid,
        (recoveryByStore.get(sid) ?? 0) +
          Math.max(0, Math.trunc(Number((o as { amount_remaining?: number }).amount_remaining) || 0))
      );
    }
    await Promise.all(
      storeIds.map(async (sid) => {
        const { data: avail } = await sb.rpc("gift_certificate_store_revenue_available", {
          p_store_id: sid,
        });
        availByStore.set(
          sid,
          typeof avail === "number" ? Math.trunc(avail) : Math.trunc(Number(avail) || 0)
        );
      })
    );
  }

  const conversions = rows.map((raw) => {
    const r = raw as Record<string, unknown>;
    const storeId = String(r.store_id);
    const ownerUserId = String(r.owner_user_id);
    return {
      id: String(r.id),
      storeId,
      storeName: storeNameById.get(storeId) ?? "",
      ownerUserId,
      ownerLabel: adminGiftProfileLabel(profiles.get(ownerUserId)),
      amount: Math.trunc(Number(r.amount) || 0),
      status: String(r.status ?? ""),
      createdAt: String(r.created_at ?? ""),
      approvedAt: r.approved_at == null ? null : String(r.approved_at),
      availableRevenue: availByStore.get(storeId) ?? 0,
      storeCashBalance: cashByStore.get(storeId) ?? 0,
      openRecoveryAmount: recoveryByStore.get(storeId) ?? 0,
    };
  });

  return NextResponse.json({ ok: true, conversions, total: count ?? conversions.length, page: page.page, size: page.size });
}
