import { NextResponse } from "next/server";
import { verifyCronRequestAuthorization } from "@/lib/security/cron-auth";
import { rejectCronIfSideEffectsBlocked } from "@/lib/security/cron-side-effect-gate";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { manilaDateKey } from "@/lib/admin/metrics/manila-period";
import { getActivePointExpirePolicyDb, runPointExpireDb, simulatePointExpireDb } from "@/lib/points/point-expire-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POINT_EXPIRE_CRON_AUDIT_ACTION = "point_expire.cron";

function isPointExpireCronEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.POINT_EXPIRE_CRON_ENABLED?.trim() === "1";
}

/**
 * 어드민 감사 8단계 PT2 (결정 6) — 포인트 자동 만료. `vercel.json`: `10 0 * * *` (UTC) = 매일 08:10 PHT.
 * 설계(§5-8)의 「00:10 PHT」와 다른 이유: DB 함수 `admin_run_point_expire` 의 기준 시각이 기준일 00:00 UTC(= 08:00 PHT)다.
 * 00:10 PHT 에 돌리면 그날 08:00 PHT 까지 만료될 적립분이 최대 8시간 일찍 빠진다 → 기준 시각 뒤(00:10 UTC)에 돌린다 (2026-12-04 결정).
 *
 * 실행 조건 = 운영 환경변수 `POINT_EXPIRE_CRON_ENABLED=1` **그리고** 운영 정책 `point_expire_policies.auto_expire_enabled`.
 * 둘 중 하나라도 꺼져 있으면 만료하지 않고 대상 수(적립분·회원·포인트)만 세어 감사 기록에 남긴다(돈 이동 없음).
 * 실행 = 어드민 「만료 실행」과 같은 DB 함수 `admin_run_point_expire`(단일 트랜잭션 · advisory lock · 이미 만료 표시된 적립분은
 * 다시 차감하지 않음 → 같은 날 다시 돌려도 이중 차감 없음). 실행자 = 시스템(actor_id null). 기준일 = 마닐라 오늘.
 * 결과 = 감사 기록 `point_expire.cron` 1건. 인증: `CRON_SECRET`.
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

  const asOfDate = manilaDateKey(new Date().toISOString()) as string;
  const envEnabled = isPointExpireCronEnabled();
  const record = async (after: Record<string, unknown>) =>
    appendAuditLog(sb, {
      actor_type: "system",
      target_type: "point_expire",
      target_id: asOfDate,
      action: POINT_EXPIRE_CRON_AUDIT_ACTION,
      after_json: after,
    }).catch((e: unknown) => console.error("[cron point-expire] audit", e));

  try {
    const policy = await getActivePointExpirePolicyDb(sb);
    const policyAuto = Boolean(policy?.autoExpireEnabled);
    const base = { as_of_date: asOfDate, env_enabled: envEnabled, policy_id: policy?.id ?? null, policy_auto_expire_enabled: policyAuto };

    if (!policy || !envEnabled || !policyAuto) {
      const skipped_reason = !policy ? "no_active_policy" : !envEnabled ? "env_disabled" : "policy_auto_expire_off";
      const sim = policy ? await simulatePointExpireDb(sb, asOfDate, policy) : null;
      const items = sim?.items ?? [];
      const out = {
        ...base,
        dry_run: true,
        skipped_reason,
        candidate_entries: items.length,
        candidate_users: Object.keys(sim?.totalByUser ?? {}).length,
        candidate_points: items.reduce((a, i) => a + (Number(i.amount) || 0), 0),
      };
      await record(out);
      return NextResponse.json({ ok: true, ...out });
    }

    const outcome = await runPointExpireDb(sb, asOfDate, { id: null, nickname: "system" });
    if (!outcome.ok) {
      const out = { ...base, dry_run: false, error: outcome.error };
      console.error("[cron point-expire] run_failed", outcome.error);
      await record(out);
      return NextResponse.json({ ok: false, ...out }, { status: 500 });
    }
    const out = {
      ...base,
      dry_run: false,
      total_expired: outcome.totalExpired,
      executions: outcome.executionIds.length,
      skipped_users: outcome.skippedUsers,
    };
    await record(out);
    return NextResponse.json({ ok: true, ...out });
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 300) : "point_expire_cron_failed";
    console.error("[cron point-expire]", error);
    await record({ as_of_date: asOfDate, env_enabled: envEnabled, error });
    return NextResponse.json({ ok: false, error }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
