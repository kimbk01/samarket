import { revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiActor, requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { loadAdminActorNames, adminActorLabel } from "@/lib/admin/load-admin-actor-names";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import {
  FEE_RELIEF_ERROR_KEYS,
  feeReliefStatus,
  manilaEndDayToExclusiveIso,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import { DELIVERY_LAUNCH_SERVER_CACHE_TAG } from "@/lib/delivery/launch/delivery-launch-settings.server";
import {
  getFeeReliefRule,
  getFeeReliefRuleRow,
  loadFeeReliefSummary,
  updateFeeReliefRule,
} from "@/lib/stores/fee-relief/fee-relief.server";
import { feeReliefHttpStatus, feeReliefPublicError, parseFeeReliefPatchBody } from "../fee-relief-route-helpers";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 감면 상세 — 규칙 · 변경 기록(관리자 이름) · 이 감면 전체 합계(기간 없음) + 매장별 */
export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  // 화면(수수료 정책)과 같은 권한(관리자 누구나) — 메뉴 leaf·API 가드 계약(R9). 권한 확인은 요청당 1번.
  const actorGate = await requireAdminApiActor();
  if (!actorGate.ok) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  const { id } = await context.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const now = new Date();
  const res = await getFeeReliefRule(sb, id);
  if (!res.ok) {
    if (!(res.error in FEE_RELIEF_ERROR_KEYS)) console.error("[admin fee-reliefs/[id] GET]", res.error);
    return NextResponse.json({ ok: false, error: feeReliefPublicError(res.error) }, { status: feeReliefHttpStatus(res.error) });
  }
  const { rule, logs, stoppedAt } = res.value;

  const [names, sumRes] = await Promise.all([
    loadAdminActorNames(sb, logs.map((l) => l.actorId)),
    loadFeeReliefSummary(sb, { reliefId: id, storeIds: null, fromIso: null, toIso: null }),
  ]);
  if (!sumRes.ok) console.error("[admin fee-reliefs/[id] GET] summary", sumRes.error);
  // 최종 감사 E-5: 합계 조회 실패를 「감면 주문 없음」 으로 보이지 않게 표시를 함께 보낸다.
  const summaryError = !sumRes.ok && sumRes.error !== "migration_missing" ? "summary_failed" : null;

  return NextResponse.json({
    ok: true,
    viewer: { canEdit: actorGate.actor.isSuperAdmin },
    asOf: now.toISOString(),
    rule: { ...rule, stoppedAt, status: feeReliefStatus(rule, stoppedAt != null, now) },
    logs: logs.map((l) => ({ ...l, actorName: adminActorLabel(names, l.actorId) })),
    summary: sumRes.ok ? sumRes.value : null,
    summaryError,
  });
}

/** 끝 시각 변경 · 중지 · 취소 — super_admin 전용. revision 이 다르면 409 (다시 덮어쓰지 않는다) */
export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  const { id } = await context.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }
  const input = parseFeeReliefPatchBody(raw);
  if ("error" in input) return NextResponse.json({ ok: false, error: input.error }, { status: 400 });

  let newEndsAt: string | null = null;
  if (input.action === "change_end") {
    newEndsAt = input.newEndDay ? manilaEndDayToExclusiveIso(input.newEndDay) : null;
    if (!newEndsAt) return NextResponse.json({ ok: false, error: "invalid_window" }, { status: 400 });
  }

  // 감사 기록의 이전 값 — 규칙 한 줄만 (변경 기록은 읽지 않는다)
  const before = await getFeeReliefRuleRow(sb, id);
  if (!before.ok) {
    return adminErrorResponse(feeReliefPublicError(before.error), feeReliefHttpStatus(before.error));
  }

  const res = await updateFeeReliefRule(sb, {
    id,
    revision: input.revision,
    action: input.action,
    newEndsAt,
    reason: input.reason,
    actorId: gate.actor.userId,
  });
  if (!res.ok) {
    if (!(res.error in FEE_RELIEF_ERROR_KEYS)) console.error("[admin fee-reliefs/[id] PATCH]", res.error);
    return adminErrorResponse(feeReliefPublicError(res.error), feeReliefHttpStatus(res.error), undefined, { extra: { signedPromiseEnd: res.signedPromiseEnd ?? null } });
  }

  // 오픈 기념 약속 = 배너·입점 신청·서명의 「~까지 무료」 출처 — 저장본(60초)을 바로 비운다
  if (before.value.isLaunchPromise) revalidateTag(DELIVERY_LAUNCH_SERVER_CACHE_TAG, { expire: 0 });

  const rm = getAuditRequestMeta(req);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: gate.actor.userId,
    target_type: "store_fee_relief",
    target_id: id,
    action: `store_fee_relief.${input.action}`,
    before_json: before.value as unknown as Record<string, unknown>,
    after_json: { ...res.value, reason: input.reason },
    ip: rm.ip ?? null,
    user_agent: rm.userAgent ?? null,
  });

  return NextResponse.json({ ok: true, relief: res.value });
}
