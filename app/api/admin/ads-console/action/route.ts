import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import type { AdsConsoleActionPayload } from "@/lib/admin/ads-console/server/dispatch-ads-console-action";
import { adsConsoleNeedsAdsGate, runAdsConsoleAction } from "@/lib/admin/ads-console/server/run-ads-console-action";
import { isAdsConsoleApiAction, isAdsConsoleKind } from "@/lib/admin/ads-console/types";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * POST /api/admin/ads-console/action — body { kind, id, action, payload } (impl-spec §3).
 * action ∈ approve·reject·request_changes·start·pause·resume·end·sanction_end·extend_free·extend_paid·delete·undelete·preview_end·edit_period.
 * 실행 = `runAdsConsoleAction` (판정 표 재검사 → 기존 처리 함수) — 묶음 조치(`/action/bulk`)도 같은 함수를 한 건씩 부른다.
 * 감사: 기존 처리 함수가 종류별 기록을 남기고, 이 route 는 성공한 광고 콘솔 조치(누가·무엇을·사유)를 `ads_console.<조치>` 로 1줄 남긴다
 * (삭제 미리보기는 쓰기가 없어 남기지 않는다).
 */
export async function POST(req: NextRequest) {
  const body = (await req.clone().json().catch(() => null)) as {
    kind?: unknown;
    id?: unknown;
    action?: unknown;
    payload?: AdsConsoleActionPayload;
  } | null;
  const kind = body?.kind;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const action = body?.action;
  if (!isAdsConsoleKind(kind) || !ID_RE.test(id) || !isAdsConsoleApiAction(action)) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  let adminUserId: string;
  if (adsConsoleNeedsAdsGate(kind)) {
    const gate = await requireAdminPermission("ads");
    if (!gate.ok) return gate.response;
    adminUserId = gate.actor.userId;
  } else {
    const gate = await requireAdminApiUser();
    if (!gate.ok) return gate.response;
    adminUserId = gate.userId;
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const payload = (body?.payload ?? {}) as AdsConsoleActionPayload;
  const res = await runAdsConsoleAction(req, { sb, adminUserId, kind, id, action, payload });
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
