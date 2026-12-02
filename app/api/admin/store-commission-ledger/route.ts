import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import {
  loadAdminStoreCashOverviewIds,
  loadStoreCashOverview,
  loadStoreCommissionBreakdown,
  loadStoreCommissionLedgerPage,
  withAdminActorNames,
  loadStorePlatformPayable,
} from "@/lib/stores/commission/load-store-commission-ledger";
import {
  parseStoreCommissionLedgerQuery,
  STORE_COMMISSION_TIMEZONE,
} from "@/lib/stores/commission/store-commission-ledger-query";
import { loadStoreCashOrderGateSetting } from "@/lib/stores/commission/store-commission-writer";
import { invalidPeriodResponse } from "@/lib/stores/commission/period-input-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 관리자: 매장 수수료 원장 + 매장별 캐시 현황.
 * Owner `/api/me/stores/[storeId]/commission-ledger` 와 같은 SQL 함수(store_commission_ledger_page).
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const { sb } = gate;

  const badPeriod = invalidPeriodResponse(req.nextUrl.searchParams);
  if (badPeriod) return badPeriod;
  const q = parseStoreCommissionLedgerQuery(req.nextUrl.searchParams);
  // 최종 감사 C-6: 위 카드용 — 합계·매장 캐시 현황만 (분류표·지급 요약·줄·처리자 이름 조회 없음).
  const summaryOnly = req.nextUrl.searchParams.get("summary_only") === "1";
  try {
    const overviewIds = q.storeId ? [q.storeId] : await loadAdminStoreCashOverviewIds(sb);
    const scope = q.storeId ? [q.storeId] : null;
    if (summaryOnly) {
      const [ledger, overview] = await Promise.all([
        loadStoreCommissionLedgerPage(sb, {
          storeIds: scope,
          fromIso: q.fromIso,
          toIso: q.toIso,
          state: q.state,
          orderNo: q.orderNo,
          limit: 1,
          offset: 0,
        }),
        loadStoreCashOverview(sb, overviewIds),
      ]);
      return NextResponse.json({ ok: true, summaryOnly: true, ...overview, ...ledger, rows: [] });
    }
    const [ledger, overview, gateSetting, breakdown, payable] = await Promise.all([
      loadStoreCommissionLedgerPage(sb, {
        storeIds: scope,
        fromIso: q.fromIso,
        toIso: q.toIso,
        state: q.state,
        orderNo: q.orderNo,
        limit: q.limit,
        offset: q.offset,
      }),
      loadStoreCashOverview(sb, overviewIds),
      loadStoreCashOrderGateSetting(sb),
      loadStoreCommissionBreakdown(sb, { storeIds: scope, fromIso: q.fromIso, toIso: q.toIso, group: q.group }),
      loadStorePlatformPayable(sb, { storeIds: scope, fromIso: q.fromIso, toIso: q.toIso, view: "payable", limit: 1, offset: 0 }),
    ]);
    return NextResponse.json({
      ok: true,
      gate: gateSetting,
      // B-2: 수수료 조정 결정은 super_admin 만 — 화면은 이 값으로 CTA 를 잠근다 (서버도 requireSuperAdmin).
      viewer: { can_decide_adjustment: gate.actor.isSuperAdmin },
      period: { period: q.period, fromIso: q.fromIso, toIso: q.toIso, timezone: STORE_COMMISSION_TIMEZONE },
      breakdown: { group: q.group, rows: breakdown },
      payableSummary: payable.summary,
      ...overview,
      ...ledger,
      rows: await withAdminActorNames(sb, ledger.rows),
    });
  } catch (e) {
    return internalErrorResponse("load_failed", "[admin/store-commission-ledger]", e);
  }
}
