import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { readAuditRequestIp } from "@/lib/admin/notification-campaigns/campaign-audit-log";
import {
  loadCampaignForAction,
  runCampaignLifecycleAction,
  writeLifecycleAudit,
} from "@/lib/admin/notification-campaigns/campaign-lifecycle-service";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { internalErrorLogMessage } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 일괄 처리는 목록에서 고른 줄만 — 목록 한 쪽 최대 크기(100) */
const NOTIFICATION_CAMPAIGN_BULK_MAX = 100;

/** 5xx 원문(DB 메시지)은 서버 로그로만 — 응답은 고정 코드 (9단계 SY8) */
function clientSafeCode(status: number, error: string, fallback: string): string {
  if (status >= 500 && !/^[a-z][a-z0-9_]*$/.test(error)) {
    console.error("[/api/admin/notification-campaigns/bulk-actions POST]", fallback, internalErrorLogMessage(error));
    return fallback;
  }
  return error;
}

/** 실제 발송을 일으키지 않는 동작만 (보낸 알림 목록 「삭제」=보관 · 「복원」). 같은 상태 기계·감사 기록을 쓴다. */
const BULK_ACTIONS = new Set(["archive", "unarchive"] as const);
type BulkAction = "archive" | "unarchive";

/**
 * POST `{ action: "archive" | "unarchive", ids: string[] }` — 보낸 알림 목록 일괄 보관·복원을 요청 1번으로
 * (어드민 감사 9단계 NS8 · 2026-12-04, 예전엔 건마다 `[campaignId]/actions` 요청).
 * 권한·상태 판정은 건별 route 와 같다(보관·복원은 발송 동작이 아님 → 활성 관리자). 결과는 건마다 돌려준다.
 */
export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  let body: { action?: unknown; ids?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const action = typeof body.action === "string" ? body.action.trim() : "";
  if (!BULK_ACTIONS.has(action as BulkAction)) {
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  }
  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean))]
    : [];
  if (ids.length === 0) return NextResponse.json({ ok: false, error: "invalid_ids" }, { status: 400 });
  if (ids.length > NOTIFICATION_CAMPAIGN_BULK_MAX) {
    return NextResponse.json({ ok: false, error: "too_many_ids" }, { status: 400 });
  }

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });

  const ip = readAuditRequestIp(req.headers);
  const results: Array<{ id: string; ok: boolean; error?: string }> = [];
  for (const id of ids) {
    const loaded = await loadCampaignForAction(svc, id);
    if (!loaded.ok) {
      results.push({ id, ok: false, error: clientSafeCode(loaded.status, loaded.error, "campaign_lookup_failed") });
      continue;
    }
    const outcome = await runCampaignLifecycleAction(svc, loaded.loaded, admin.userId, action as BulkAction);
    if (!outcome.ok) {
      results.push({ id, ok: false, error: clientSafeCode(outcome.status, outcome.error, "update_failed") });
      continue;
    }
    await writeLifecycleAudit(svc, outcome, admin.userId, ip);
    results.push({ id, ok: true });
  }
  return NextResponse.json({ ok: results.every((r) => r.ok), action, results });
}
