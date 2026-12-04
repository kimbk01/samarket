import { NextRequest, NextResponse } from "next/server";
import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import { runWithAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import type { AdsConsoleActionPayload } from "@/lib/admin/ads-console/server/dispatch-ads-console-action";
import { adsConsoleNeedsAdsGate, runAdsConsoleAction } from "@/lib/admin/ads-console/server/run-ads-console-action";
import { isAdsConsoleApiAction, isAdsConsoleKind } from "@/lib/admin/ads-console/types";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { parseAdsConsoleActionScope } from "@/lib/admin/ads-console/action-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * POST /api/admin/ads-console/action — body { kind, id, action, payload, scope? } (impl-spec §3).
 * scope = 범위판(정보 공유 `community`)이 보냄 — 원장 행 도메인이 다르면 403 out_of_scope (정보 공유 5단계 D1).
 * action ∈ approve·reject·request_changes·start·pause·resume·end·sanction_end·extend_free·extend_paid·delete·undelete·preview_end·edit_period.
 * 실행 = `runAdsConsoleAction` (판정 표 재검사 → 기존 처리 함수) — 묶음 조치(`/action/bulk`)도 같은 함수를 한 건씩 부른다.
 * 감사: 기존 처리 함수가 종류별 기록을 남기고, 이 route 는 성공한 광고 콘솔 조치(누가·무엇을·사유)를 `ads_console.<조치>` 로 1줄 남긴다
 * (삭제 미리보기는 쓰기가 없어 남기지 않는다).
 */
export async function POST(req: NextRequest) {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const base = await requireAdminFirst();
  if (!base.ok) return base.response;
  const body = (await req.clone().json().catch(() => null)) as {
    kind?: unknown;
    id?: unknown;
    action?: unknown;
    payload?: AdsConsoleActionPayload;
    scope?: unknown;
  } | null;
  const kind = body?.kind;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const action = body?.action;
  const scope = parseAdsConsoleActionScope(body?.scope);
  if (!isAdsConsoleKind(kind) || !ID_RE.test(id) || !isAdsConsoleApiAction(action) || !scope.ok) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  let adminUserId: string;
  if (adsConsoleNeedsAdsGate(kind)) {
    // 정보 공유 5단계 D7: 범위판(scope=community)이면 `community` 키도 인정 — 같은 scope 로 아래 `runAdsConsoleAction` 이
    // 원장 행 도메인을 먼저 대조(범위 밖 = 403 out_of_scope)한 뒤에만 기존 처리기를 부른다.
    const gate = await gateAdminActorPermissionInScope(base, "ads", scope.scope);
    if (!gate.ok) return gate.response;
    adminUserId = gate.actor.userId;
  } else {
    adminUserId = base.actor.userId;
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const payload = (body?.payload ?? {}) as AdsConsoleActionPayload;
  // 범위 문맥: 기존 처리기가 다시 부르는 `requireAdminPermission` 도 같은 범위에서만 `community` 키를 인정 (범위 검사 뒤에만 닿음)
  const res = await runWithAdminPermissionScope(scope.scope, () =>
    runAdsConsoleAction(req, { sb, adminUserId, kind, id, action, payload, scope: scope.scope })
  );
  const preview = action === "delete" && payload.preview === true;
  if (res.ok && !preview) {
    await appendAdminRouteAudit(sb, req, {
      actorId: adminUserId,
      targetType: `ad:${kind}`,
      targetId: id,
      action: `ads_console.${action}`,
      after: { status: res.status, reason: String(payload.reason ?? "").trim() || null },
    });
  }
  return res;
}
