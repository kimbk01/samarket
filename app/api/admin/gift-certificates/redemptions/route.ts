import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { loadAdminGiftLedgerRedemptions } from "@/lib/gift-certificate/admin-gift-ledger-loaders";
import { parseAdminGiftListPage } from "@/lib/gift-certificate/admin-gift-list-page";
import {
  collectAdminGiftRedemptionsForSearch,
  resolveAdminGiftRedemptionSearch,
  type AdminGiftRedemptionSearchMatch,
} from "@/lib/gift-certificate/admin-gift-redemption-search";
import { adminGiftFetchAllRows, adminGiftFetchByIds } from "@/lib/gift-certificate/admin-gift-full-scan";
import { isRedemptionRecognizedFromLedger } from "@/lib/gift-certificate/gift-revenue-recognition";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/gift-certificates/redemptions — 사용 내역 (서버 쪽 넘김·검색 · 플랫폼 감사 v3 §3-4, 예전 300건 상한).
 * `page`·`size`·`q`(상품권 번호·매장·고객 이름·주문 번호·상품명)·`filter`(all·pending·recognized·reversed) → `{ redemptions, total }`.
 * 수익 확정 여부는 원장에서 계산하는 값이라, pending·recognized 거름은 해당 사용 기록 id 를 끝까지 읽어 거른 뒤 쪽을 자른다.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sb = gate.sb;
  const sp = new URL(req.url).searchParams;
  const page = parseAdminGiftListPage(sp);
  const filter = (sp.get("filter") ?? "all").trim().toLowerCase();
  const empty = () => NextResponse.json({ ok: true, redemptions: [], total: 0, page: page.page, size: page.size });

  // 재감사 2026-12-02: 검색으로 모은 id 는 한 질의에 넣지 않고 200개 묶음으로 나눠 읽는다 (흔한 검색어에서 주소 길이 초과 500 방지)
  let match: AdminGiftRedemptionSearchMatch | null = null;
  if (page.q) {
    try {
      match = await resolveAdminGiftRedemptionSearch(sb, page.q);
    } catch {
      return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
    }
    if (!match) return empty();
  }

  let pageIds: string[] = [];
  let total = 0;

  if (filter === "pending" || filter === "recognized") {
    let ids: string[];
    if (match) {
      const found = await collectAdminGiftRedemptionsForSearch(sb, match, { reversed: false });
      if (!found.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
      ids = found.rows.map((r) => r.id);
    } else {
      const all = await adminGiftFetchAllRows<{ id: string }>((from, to) =>
        sb
          .from(GIFT_TABLES.redemptions)
          .select("id")
          .eq("reversed", false)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      );
      if (!all.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
      ids = all.rows.map((r) => String(r.id));
    }
    const ledger = await adminGiftFetchByIds<{ redemption_id: string; entry_type: string; amount: number }>(
      ids,
      (batch, from, to) =>
        sb
          .from(GIFT_TABLES.revenueLedger)
          .select("redemption_id, entry_type, amount")
          .in("redemption_id", batch)
          .order("redemption_id")
          .order("created_at")
          .range(from, to)
    );
    if (!ledger.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    const byId = new Map<string, { entry_type: string; amount: number }[]>();
    for (const e of ledger.rows) {
      const list = byId.get(String(e.redemption_id)) ?? [];
      list.push({ entry_type: String(e.entry_type ?? ""), amount: Math.trunc(Number(e.amount) || 0) });
      byId.set(String(e.redemption_id), list);
    }
    const wantRecognized = filter === "recognized";
    const matched = ids.filter((id) => isRedemptionRecognizedFromLedger(byId.get(id) ?? []) === wantRecognized);
    total = matched.length;
    pageIds = matched.slice(page.from, page.to + 1);
  } else if (match) {
    const found = await collectAdminGiftRedemptionsForSearch(sb, match, filter === "reversed" ? { reversed: true } : {});
    if (!found.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    total = found.rows.length;
    pageIds = found.rows.slice(page.from, page.to + 1).map((r) => r.id);
  } else {
    let q = sb
      .from(GIFT_TABLES.redemptions)
      .select("id", { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(page.from, page.to);
    if (filter === "reversed") q = q.eq("reversed", true);
    const { data, error, count } = await q;
    if (error) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    pageIds = ((data ?? []) as { id: string }[]).map((r) => String(r.id));
    total = count ?? pageIds.length;
  }

  if (pageIds.length === 0) {
    return NextResponse.json({ ok: true, redemptions: [], total, page: page.page, size: page.size });
  }
  const result = await loadAdminGiftLedgerRedemptions(sb, { redemptionIds: pageIds });
  if (!result.ok) {
    return adminErrorResponse(result.error, 500);
  }
  return NextResponse.json({ ok: true, redemptions: result.redemptions, total, page: page.page, size: page.size });
}
