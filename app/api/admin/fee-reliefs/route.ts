import { NextRequest, NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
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

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 감면 탭 목록 — 규칙 + 고른 기간(부과 시각 [from, to), 정산 원장과 같은 기간 규칙 · 기본 이번 달)의 합계.
 * 숫자는 DB `store_fee_relief_summary` 결과 그대로 (계산 없음).
 */
export async function GET(req: NextRequest) {
  // 화면(수수료 정책)과 같은 권한 — 메뉴 leaf·API 가드 계약(R9). 쓰기는 super_admin + 감사 기록.
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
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

  const actorGate = await requireAdminApiActor().catch(() => null);
  const canEdit = Boolean(actorGate && actorGate.ok && actorGate.actor.isSuperAdmin);

  const rulesRes = await listFeeReliefRules(sb);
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

  const rules = rulesRes.value.map((r) => ({
    ...r,
    status: feeReliefStatus(r, r.stoppedAt != null, now),
    periodTotals: byRule.get(r.id) ?? null,
  }));

  return NextResponse.json({
    ok: true,
    migrationApplied: sumRes.ok,
    viewer: { canEdit },
    period: { period, fromDay: parsed.fromDay, toDay: parsed.toDay, fromIso: range.fromIso, toIso: range.toIso },
    asOf: now.toISOString(),
    rules,
    summary: summary ? { totals: summary.totals, byRule: summary.byRule } : null,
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
    return NextResponse.json({ ok: false, error: feeReliefPublicError(res.error) }, { status: feeReliefHttpStatus(res.error) });
  }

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
