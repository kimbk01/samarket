import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { loadCampaignPermissionScope } from "@/lib/admin/notification-campaigns/campaign-scope-permission";
import { isCampaignSendCausingAction } from "@/lib/admin/notification-campaigns/campaign-send-permission";
import { readAuditRequestIp } from "@/lib/admin/notification-campaigns/campaign-audit-log";
import {
  loadCampaignForAction,
  runCampaignLifecycleAction,
  writeLifecycleAudit,
} from "@/lib/admin/notification-campaigns/campaign-lifecycle-service";
import { isCampaignAction } from "@/lib/admin/notification-campaigns/campaign-status-machine";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Actions served here; send/resend use POST .../send, edit uses PATCH. */
const LIFECYCLE_ROUTE_ACTIONS = new Set([
  "schedule",
  "cancel",
  "stop_sending",
  "pause",
  "resume",
  "stop_recurring",
  "archive",
  "unarchive",
  "duplicate",
]);

/**
 * POST — campaign lifecycle action `{ action }` (ADM-03 cancel/stop, ADM-04 schedule, archive,
 * duplicate). Gated by the status machine; every success writes an audit row.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ campaignId: string }> }) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const { campaignId } = await ctx.params;
  const id = typeof campaignId === "string" ? campaignId.trim() : "";
  if (!id) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  let body: { action?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const action = typeof body?.action === "string" ? body.action.trim() : "";
  if (!isCampaignAction(action) || !LIFECYCLE_ROUTE_ACTIONS.has(action)) {
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  }
  // IA-01: 예약·반복 시작(schedule)·재개(resume) = 실제 발송 → `manage` 키. 취소·중지·보관 등은 기존 가드.
  if (isCampaignSendCausingAction(action)) {
    // 정보 공유 5단계 D7: 정보 공유 알림(service_domain = community)이면 `community`(정보 공유 운영) 키도 인정 — 범위 = 캠페인 행 자신
    const campaignScope = () => loadCampaignPermissionScope(tryCreateSupabaseServiceClient(), id);
    const sendGate = await requireAdminPermissionInScope("manage", campaignScope);
    if (!sendGate.ok) return sendGate.response;
  }

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });
  }

  const loaded = await loadCampaignForAction(svc, id);
  if (!loaded.ok) {
    return serviceErrorResponse(loaded.error, loaded.status, "campaign_lookup_failed", "[/api/admin/notification-campaigns/[campaignId]/actions POST]");
  }

  const outcome = await runCampaignLifecycleAction(svc, loaded.loaded, admin.userId, action);
  if (!outcome.ok) {
    return serviceErrorResponse(outcome.error, outcome.status, "update_failed", "[/api/admin/notification-campaigns/[campaignId]/actions POST]");
  }
  await writeLifecycleAudit(svc, outcome, admin.userId, readAuditRequestIp(req.headers));

  return NextResponse.json({
    ok: true,
    action: outcome.action,
    campaign_id: outcome.campaignId,
    from_status: outcome.fromStatus,
    to_status: outcome.toStatus,
    ...(outcome.extra ?? {}),
  });
}
