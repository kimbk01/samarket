import { NextResponse } from "next/server";
import { verifyCronRequestAuthorization } from "@/lib/security/cron-auth";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { rejectCronIfSideEffectsBlocked } from "@/lib/security/cron-side-effect-gate";
import { LAUNCH_INTRO_DRAFT_BUCKET } from "@/lib/launch-intro/document";
import { collectLaunchIntroOrphanDrafts } from "@/lib/launch-intro/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 인트로 초안 고아 정리 (docs/audit/intro-remaining-all-design-2026-11-30.md §4-6 · Owner 「결정 사항은 일반적인 권장사항으로 진행」 2026-11-30) — 하루 1회.
 * `vercel.json` crons: `30 20 * * *` (UTC) = 매일 04:30 PHT.
 * 대상: 올린 뒤 24시간이 지났고 웹 인트로 초안 문서가 가리키지 않는 `launch-intro-drafts/draft/` 파일(1회 최대 200).
 * 결과는 로그 + 감사 `launch_intro.draft_orphan_gc` 1건(삭제 있을 때만).
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ ok: false, error: "cron_secret_not_configured" }, { status: 503 });
  if (!verifyCronRequestAuthorization(req, secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const blocked = rejectCronIfSideEffectsBlocked();
  if (blocked) return blocked;
  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  const found = await collectLaunchIntroOrphanDrafts(sb, Date.now());
  if (!found.ok) {
    console.error("[cron launch-intro-drafts-gc] candidates_failed");
    return NextResponse.json({ ok: false, error: "candidates_failed" }, { status: 500 });
  }
  if (found.paths.length === 0) return NextResponse.json({ ok: true, candidates: 0, removed: 0 });
  const { data: removedRows, error: rmErr } = await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).remove(found.paths);
  // 재감사: 실제로 지워진 수(저장소 응답) — 후보 수와 다를 수 있다
  const removed = rmErr ? 0 : Array.isArray(removedRows) ? removedRows.length : 0;
  const summary = { candidates: found.paths.length, removed, error: rmErr?.message ?? null };
  console.info("[cron launch-intro-drafts-gc]", summary, { paths: found.paths });
  await appendAuditLog(sb, {
    actor_type: "system",
    target_type: "launch_intro",
    target_id: `${LAUNCH_INTRO_DRAFT_BUCKET}/draft`,
    action: "launch_intro.draft_orphan_gc",
    after_json: { ...summary, paths: found.paths },
  }).catch((e: unknown) => console.error("[cron launch-intro-drafts-gc] audit", e));
  return NextResponse.json({ ok: !rmErr, ...summary }, { status: rmErr ? 500 : 200 });
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
