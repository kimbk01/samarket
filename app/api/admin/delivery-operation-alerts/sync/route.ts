import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { runDeliveryAlertSyncTick } from "@/lib/cron/cron-due-ticks.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 수동 「지금 동기화」 — 예약 작업(`/api/cron/delivery-alert-sync`)과 같은 DB 함수 `delivery_alert_sync_tick` 1번, 출처만 `admin_manual`.
 * 2026-12-03: 예전에는 함수 2개를 따로 불러 실행 기록(상황판 「경고 동기화 마지막 실행」)을 남기지 않았다.
 * 오류 코드는 그대로(`sync_failed` · `auto_actions_failed` · `rpc_missing`) — 화면 매핑 무변경.
 */
export async function POST(req: Request) {
  const admin = await requireAdminPermission("business");
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ error: "server_config" }, { status: 500 });
  }

  const tick = await runDeliveryAlertSyncTick(sb, "admin_manual");
  if (!tick) {
    return NextResponse.json({ error: "rpc_missing", hint: "Apply migration delivery_alert_sync_tick_source" }, { status: 503 });
  }
  if (!tick.ok) {
    return internalErrorResponse("sync_failed", "[/api/admin/delivery-operation-alerts/sync POST]", tick.error, 500);
  }
  if (tick.heartbeatError) console.error("[/api/admin/delivery-operation-alerts/sync POST] heartbeat", tick.heartbeatError);
  if (tick.autoActionError) {
    return internalErrorResponse(
      "auto_actions_failed",
      "[/api/admin/delivery-operation-alerts/sync POST]",
      tick.autoActionError,
      500
    );
  }

  await appendAdminRouteAudit(admin.sb, req, {
    actorId: admin.actor.userId,
    targetType: "delivery_operations",
    targetId: "alert_sync",
    action: "delivery_alert.manual_sync",
  });

  return NextResponse.json({ ok: true });
}
