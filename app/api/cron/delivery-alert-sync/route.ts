import { NextResponse } from "next/server";
import { runDeliveryAlertSyncTick } from "@/lib/cron/cron-due-ticks.server";
import { clientSafeInternalErrorMessage } from "@/lib/http/api-route";
import { verifyCronRequestAuthorization } from "@/lib/security/cron-auth";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { rejectCronIfSideEffectsBlocked } from "@/lib/security/cron-side-effect-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 배달 경고 동기화 + 자동 조치 실행 — `delivery_alert_sync_tick` (DB 함수 1번 · 5분마다).
 * 운영 DB 에 pg_cron 이 없어 마이그레이션의 2분 일정이 등록되지 않았고 한 번도 돌지 않았다(2026-12-03 확인).
 * 주문 지연 검사(`store-orders-sla-scan`)와 합치지 않는다 — 11-19 예약 작업 설계(#477 되돌림 교훈).
 * 자동 조치는 설정(`delivery_auto_actions_runtime_settings`)이 꺼져 있으면 DB 함수가 바로 끝난다.
 */
async function runDeliveryAlertSync(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ ok: false, error: "cron_secret_not_configured" }, { status: 503 });
  }
  if (!verifyCronRequestAuthorization(req, secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const cronSideEffectsBlocked = rejectCronIfSideEffectsBlocked();
  if (cronSideEffectsBlocked) return cronSideEffectsBlocked;
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const tick = await runDeliveryAlertSyncTick(sb);
  if (!tick) {
    console.error("[cron delivery-alert-sync] tick_unavailable");
    return NextResponse.json({ ok: false, error: "tick_unavailable" }, { status: 500 });
  }
  if (!tick.ok) {
    console.error("[cron delivery-alert-sync]", tick.error);
    return NextResponse.json({ ok: false, error: clientSafeInternalErrorMessage(tick.error) }, { status: 500 });
  }
  if (tick.autoActionError) console.error("[cron delivery-alert-sync] auto_actions", tick.autoActionError);
  if (tick.heartbeatError) console.error("[cron delivery-alert-sync] heartbeat", tick.heartbeatError);
  return NextResponse.json({ ok: true });
}

export async function GET(req: Request) {
  return runDeliveryAlertSync(req);
}

export async function POST(req: Request) {
  return runDeliveryAlertSync(req);
}
