import { NextRequest, NextResponse } from "next/server";
import { guardPlatformEventScope, readAdsScopeFromRequest } from "@/lib/admin/ads-console/server/ads-scope-guard";
import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { listDistributionsForEvent } from "@/lib/platform-promotion-distribution/repository";
import { assertExplicitPushSendAllowed } from "@/lib/platform-promotion-distribution/save-event-distribution";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ eventId: string }> };

/**
 * POST — explicit Push SEND for Event distribution.
 * Requires Push toggle ON + configured campaign ref.
 * Does not run on Event publish or distribution save.
 */
export async function POST(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const base = await requireAdminFirst();
  if (!base.ok) return base.response;
  // 범위판(정보 공유) — 주소 `?scope=` · 이벤트가 범위 밖·판정 실패면 403 (5단계 D1)
  const scopeRead = readAdsScopeFromRequest(req, null);
  if (!scopeRead.ok) return scopeRead.response;
  // 플랫폼 감사 v3 §3-1: 노출 설정 저장(distribution PUT)과 같은 ads 키 — 실제 발송은 알림 캠페인 send 의 manage 가드 그대로
  // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 같은 scope 로 아래 이벤트 범위를 검사한다
  const permGate = await gateAdminActorPermissionInScope(base, "ads", scopeRead.scope);
  if (!permGate.ok) return permGate.response;
  const admin = { userId: permGate.actor.userId };
  const { eventId } = await ctx.params;
  const id = String(eventId ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  // D7 재감사 2: Push 는 초안 예외 없이 실제 정보 공유 노출 신호가 있는 이벤트만
  const scopeDenied = await guardPlatformEventScope(sb, id, scopeRead.scope, { strict: true });
  if (scopeDenied) return scopeDenied;

  const rows = await listDistributionsForEvent(sb, id);
  const pushRow = rows.find((r) => r.channel === "push");
  const gate = assertExplicitPushSendAllowed({
    pushEnabled: Boolean(pushRow?.enabled),
    distributionPushRefId: pushRow?.channelRefId ?? null,
  });
  if (!gate.ok) {
    return NextResponse.json({ ok: false, error: gate.error }, { status: 400 });
  }

  const campaignId = String(pushRow?.channelRefId);
  // V3-10: 이벤트 Push 발송 요청 감사 — 연결 캠페인의 수신 대상 수와 함께 기록 (실제 발송 감사는 캠페인 send).
  const { data: campaignRow } = await sb
    .from("admin_notification_campaigns")
    .select("target_count")
    .eq("id", campaignId)
    .maybeSingle();
  const rawTargetCount = (campaignRow as { target_count?: unknown } | null)?.target_count;
  const recipientCount =
    rawTargetCount == null || !Number.isFinite(Number(rawTargetCount)) ? null : Number(rawTargetCount);
  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "platform_event",
    targetId: id,
    action: "platform_event.push_send",
    after: { campaign_id: campaignId, recipient_count: recipientCount },
  });
  // Hand off to existing Admin campaign send endpoint contract (no new sender).
  return NextResponse.json({
    ok: true,
    sendRequiredViaExistingEngine: true,
    campaignId,
    sendPath: `/api/admin/notification-campaigns/${encodeURIComponent(campaignId)}/send`,
    deeplink: gate.deeplink(id),
    note: "Use existing notification campaign SEND — Distribution does not invent a new Push sender.",
  });
}
