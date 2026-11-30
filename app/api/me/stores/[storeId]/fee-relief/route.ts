import { NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { validateActiveSession } from "@/lib/auth/server-guards";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { getStoreIfOwner } from "@/lib/stores/owner-product-gate";
import { loadFeeReliefSchedule, loadFeeReliefSummary } from "@/lib/stores/fee-relief/fee-relief.server";
import {
  OWNER_MONEY_DEFAULT_PERIOD,
  resolveStoreCommissionPeriod,
  STORE_COMMISSION_TIMEZONE,
} from "@/lib/stores/commission/store-commission-ledger-query";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 매장 오너: 지금 수수료·다음 일정 + 이번 달(부과일 기준) 감면 합계.
 * `?part=schedule` = 일정만 (홈 띠 — 합계 DB 호출 없음).
 * 합계 기간은 사장님 정산 원장 기본 기간과 같은 `resolveStoreCommissionPeriod(this_month)` — 카드 숫자 = 원장 합계.
 * 소유 검증은 commission-ledger 경로와 같다. 금액은 DB 값 그대로.
 */
export async function GET(req: Request, context: { params: Promise<{ storeId: string }> }) {
  const userId = await getRouteUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const session = await validateActiveSession(userId);
  if (!session.ok) return session.response;

  const { storeId } = await context.params;
  const sid = typeof storeId === "string" ? storeId.trim() : "";
  if (!sid) return NextResponse.json({ ok: false, error: "missing_store_id" }, { status: 400 });

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const gate = await getStoreIfOwner(sb, userId, sid);
  if (!gate.ok) return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });

  const now = new Date();
  const period = resolveStoreCommissionPeriod(OWNER_MONEY_DEFAULT_PERIOD, null, null, now);
  const scheduleOnly = new URL(req.url).searchParams.get("part") === "schedule";
  try {
    const [schedule, summary] = await Promise.all([
      loadFeeReliefSchedule(sb, sid),
      scheduleOnly
        ? Promise.resolve(null)
        : loadFeeReliefSummary(sb, { reliefId: null, storeIds: [sid], fromIso: period.fromIso, toIso: period.toIso }),
    ]);
    if (
      (!schedule.ok && schedule.error === "migration_missing") ||
      (summary && !summary.ok && summary.error === "migration_missing")
    ) {
      return NextResponse.json({ ok: true, available: false });
    }
    if (!schedule.ok) throw new Error(schedule.error);
    if (summary && !summary.ok) throw new Error(summary.error);
    return NextResponse.json({
      ok: true,
      available: true,
      schedule: schedule.value,
      summary: summary ? summary.value : null,
      period: { period: OWNER_MONEY_DEFAULT_PERIOD, fromIso: period.fromIso, toIso: period.toIso, timezone: STORE_COMMISSION_TIMEZONE },
      asOf: now.toISOString(),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "load_failed";
    console.error("[me/fee-relief]", message);
    return internalErrorResponse("load_failed", "[/api/me/stores/[storeId]/fee-relief GET]", message, 500);
  }
}
