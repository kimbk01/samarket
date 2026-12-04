import { revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiActor, requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import {
  FEE_RELIEF_ERROR_KEYS,
  feeReliefStatus,
  validateFeeReliefDraft,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import {
  feeReliefHttpStatus,
  feeReliefPublicError,
  parseFeeReliefDraftBody,
} from "./fee-relief-route-helpers";
import { DELIVERY_LAUNCH_SERVER_CACHE_TAG } from "@/lib/delivery/launch/delivery-launch-settings.server";
import {
  createFeeReliefRule,
  listFeeReliefRules,
  loadFeeReliefSummary,
} from "@/lib/stores/fee-relief/fee-relief.server";
import {
  parseStoreCommissionPeriodParams,
  resolveStoreCommissionPeriod,
  storeCommissionPeriodInputError,
  type StoreCommissionPeriod,
} from "@/lib/stores/commission/store-commission-ledger-query";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 수수료 무료·감면 화면 목록 — 규칙 + 고른 기간(부과 시각 [from, to), 정산 원장과 같은 기간 규칙 · 기본 이번 달)의 합계.
 * 숫자는 DB `store_fee_relief_summary` 결과 그대로 (계산 없음).
 */
export async function GET(req: NextRequest) {
  // 화면(수수료 무료·감면)과 같은 권한(관리자 누구나) — 메뉴 leaf·API 가드 계약(R9). 권한 확인은 요청당 1번(쓰기 버튼 여부도 같은 결과).
  const actorGate = await requireAdminApiActor();
  if (!actorGate.ok) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  const canEdit = actorGate.actor.isSuperAdmin;
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const sp = req.nextUrl.searchParams;
  if (storeCommissionPeriodInputError(sp)) {
    return NextResponse.json({ ok: false, error: "invalid_period" }, { status: 400 });
  }
  const parsed = parseStoreCommissionPeriodParams(sp);
  const explicit = Boolean(sp.get("period") || sp.get("from") || sp.get("to"));
  const period: StoreCommissionPeriod = explicit ? parsed.period : "this_month";
  const now = new Date();
  const range = resolveStoreCommissionPeriod(period, parsed.fromDay, parsed.toDay, now);

  // 최종 감사 0-2·0-6: `status=active` = 진행 중 규칙만 (DB 거름) · 위 금액 칸도 그 규칙 합계.
  const activeOnly = sp.get("status") === "active";
  const rulesRes = await listFeeReliefRules(sb, { activeAt: activeOnly ? now : null });
  if (!rulesRes.ok) {
    if (rulesRes.error === "migration_missing") {
      return NextResponse.json({
        ok: true,
        migrationApplied: false,
        viewer: { canEdit },
        period: { period, fromDay: parsed.fromDay, toDay: parsed.toDay, fromIso: range.fromIso, toIso: range.toIso },
        asOf: now.toISOString(),
        rules: [],
        summary: null,
      });
    }
    console.error("[admin fee-reliefs GET] rules", rulesRes.error);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }

  const sumRes = await loadFeeReliefSummary(sb, { reliefId: null, storeIds: null, fromIso: range.fromIso, toIso: range.toIso });
  if (!sumRes.ok && sumRes.error !== "migration_missing") {
    console.error("[admin fee-reliefs GET] summary", sumRes.error);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  const summary = sumRes.ok ? sumRes.value : null;
  const byRule = new Map((summary?.byRule ?? []).map((r) => [r.reliefId, r]));

  const rules = rulesRes.value
    .map((r) => ({
      ...r,
      status: feeReliefStatus(r, r.stoppedAt != null, now),
      periodTotals: byRule.get(r.id) ?? null,
    }))
    .filter((r) => !activeOnly || r.status === "active");

  // 진행 중만 볼 때 금액 칸 = 그 규칙들의 규칙별 합계(DB 값)를 더한 값. 감면 1건은 규칙 1개에만 속해 겹치지 않는다.
  const totals =
    summary && activeOnly
      ? rules.reduce(
          (acc, r) => {
            const pt = r.periodTotals;
            if (!pt) return acc;
            return {
              ...acc,
              count: acc.count + pt.count,
              standardFeeMinor: acc.standardFeeMinor + pt.standardFeeMinor,
              feeChargedMinor: acc.feeChargedMinor + pt.feeChargedMinor,
              reliefMinor: acc.reliefMinor + pt.reliefMinor,
              reliefVoidedMinor: acc.reliefVoidedMinor + pt.reliefVoidedMinor,
              netReliefMinor: acc.netReliefMinor + pt.netReliefMinor,
            };
          },
          {
            count: 0,
            standardFeeMinor: 0,
            feeChargedMinor: 0,
            reliefMinor: 0,
            reliefVoidedMinor: 0,
            netReliefMinor: 0,
          }
        )
      : null;
  // 독립 재감사: 규칙별 합계에 없는 숫자(매장 수·무료 수·환원 건수)는 지어내지 않는다 — 진행 중 합계는 금액 칸만.
  const activeTotals = totals
    ? { ...totals, reconciles: totals.standardFeeMinor === totals.feeChargedMinor + totals.reliefMinor }
    : null;

  return NextResponse.json({
    ok: true,
    migrationApplied: sumRes.ok,
    viewer: { canEdit },
    period: { period, fromDay: parsed.fromDay, toDay: parsed.toDay, fromIso: range.fromIso, toIso: range.toIso },
    asOf: now.toISOString(),
    statusFilter: activeOnly ? "active" : "all",
    rules,
    summary: summary ? { totals: summary.totals, activeTotals, byRule: summary.byRule } : null,
  });
}

/** 감면 만들기 — super_admin 전용 (수수료 정책 쓰기와 같은 문) */
export async function POST(req: NextRequest) {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }
  const draft = parseFeeReliefDraftBody(raw);
  if (!draft) return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  const invalid = validateFeeReliefDraft(draft);
  if (invalid) return NextResponse.json({ ok: false, error: invalid }, { status: feeReliefHttpStatus(invalid) });

  const res = await createFeeReliefRule(sb, draft, gate.actor.userId);
  if (!res.ok) {
    if (!(res.error in FEE_RELIEF_ERROR_KEYS)) console.error("[admin fee-reliefs POST]", res.error);
    return adminErrorResponse(feeReliefPublicError(res.error), feeReliefHttpStatus(res.error));
  }

  // 오픈 기념 약속 = 배너·입점 신청·서명의 「~까지 무료」 출처 — 저장본(60초)을 바로 비운다
  if (res.value.isLaunchPromise) revalidateTag(DELIVERY_LAUNCH_SERVER_CACHE_TAG, { expire: 0 });

  const rm = getAuditRequestMeta(req);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: gate.actor.userId,
    target_type: "store_fee_relief",
    target_id: res.value.id,
    action: "store_fee_relief.create",
    before_json: null,
    after_json: { ...res.value, reason: draft.reason.trim() },
    ip: rm.ip ?? null,
    user_agent: rm.userAgent ?? null,
  });

  return NextResponse.json({ ok: true, relief: res.value });
}
