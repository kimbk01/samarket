import { NextResponse } from "next/server";
import { verifyCronRequestAuthorization } from "@/lib/security/cron-auth";
import { rejectCronIfSideEffectsBlocked } from "@/lib/security/cron-side-effect-gate";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  DATA_RETENTION_AUDIT_ACTION,
  DATA_RETENTION_AUDIT_TARGET_TYPE,
  isDataRetentionDeleteEnabled,
} from "@/lib/data-retention/retention-policy";
import { runDataRetention } from "@/lib/data-retention/data-retention-run.server";
import { notifyOverdueBackups } from "@/lib/data-retention/backup-overdue-notify.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 어드민 감사 8단계 R1·R2·R3 — 운영 기록 표 자동 정리 + 작업 백업 기한 지남 알림. 하루 1회.
 * `vercel.json`: `40 20 * * *` (UTC) = 매일 04:40 PHT.
 *
 * - 표·기간: `lib/data-retention/retention-policy.ts` (단일 정의). 표마다 최대 5천 행.
 * - 기본 = **시험 실행**(기한 지난 행 수만 셈). 실제 삭제·이동은 운영 환경변수 `DATA_RETENTION_DELETE_ENABLED=1` 일 때만
 *   (Owner 승인 뒤 Vercel 설정). 메시지·통화 기록(call_logs)은 대상이 아니다.
 * - 결과는 감사 기록 `data_retention.run` 1건 — 시스템 › 자료 › 보관 기간 화면이 마지막 실행을 읽는다.
 * - 작업 백업(`archive.data_backups`)은 지우지 않는다. 기한이 지난 묶음마다 최고관리자에게 관리자 알림 1건(묶음+기한 dedupe).
 *   받는 사람 0명이면 실패로 남겨 다음 날 다시 보낸다(재감사 v2 §2-6). 등록부에 없는 실제 백업 표도 매일 대조해 알린다(§2-4).
 * 인증: `CRON_SECRET` (다른 크론 라우트와 동일).
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ ok: false, error: "cron_secret_not_configured" }, { status: 503 });
  }
  if (!verifyCronRequestAuthorization(req, secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const cronSideEffectsBlocked = rejectCronIfSideEffectsBlocked();
  if (cronSideEffectsBlocked) return cronSideEffectsBlocked;
  const sb = tryGetSupabaseForStores() as import("@supabase/supabase-js").SupabaseClient | null;
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const deleteEnabled = isDataRetentionDeleteEnabled();
  const result = await runDataRetention({ sb, deleteEnabled });
  const backups = await notifyOverdueBackups({ sb }).catch((e: unknown) => ({
    overdueGroups: 0,
    alreadyNotified: 0,
    notified: 0,
    failed: 0,
    unregistered: 0,
    unregisteredNotified: 0,
    error: e instanceof Error ? e.message.slice(0, 200) : "backup_notify_failed",
  }));

  const tableErrors = result.tables.filter((t) => t.error);
  const summary = { ...result, backups };
  console.info("[cron data-retention]", {
    dry_run: result.dry_run,
    eligible: result.tables.reduce((a, t) => a + (t.eligible ?? 0), 0),
    deleted: result.tables.reduce((a, t) => a + t.deleted, 0),
    table_errors: tableErrors.length,
    backups,
  });
  await appendAuditLog(sb, {
    actor_type: "system",
    target_type: DATA_RETENTION_AUDIT_TARGET_TYPE,
    target_id: "daily",
    action: DATA_RETENTION_AUDIT_ACTION,
    after_json: summary as unknown as Record<string, unknown>,
  }).catch((e: unknown) => console.error("[cron data-retention] audit", e));

  const ok = tableErrors.length === 0 && !backups.error;
  if (!ok) console.error("[cron data-retention] errors", { tables: tableErrors.map((t) => `${t.table}:${t.error}`), backups: backups.error });
  return NextResponse.json({ ok, ...summary }, { status: ok ? 200 : 500 });
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
