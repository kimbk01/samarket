import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { NextRequest, NextResponse } from "next/server";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  changeCommentAdminStatus,
  isCommentAdminStatus,
  type CommentStatusItem,
} from "@/app/api/admin/community/engine/comments/comment-admin-status.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 한 번에 처리하는 최대 건수 = 목록 한 쪽 최대(100) */
const MAX_BATCH = 100;

/**
 * POST /api/admin/community/engine/comments/bulk — 댓글 일괄 숨기기·다시 공개/복구·삭제 (설계 §4-3 C6 · §5-4 「서버 1회」).
 * body: { status: 'active'|'hidden'|'deleted', items: [{ id, expectedStatus }], reason?: string }
 * - 댓글마다 단건 PATCH 와 같은 조건부 상태 변경·부수효과(포인트 회수·감사·작성자 알림) — `comment-admin-status.server`.
 * - 숨김·삭제는 사유 필수. 숨김·삭제된 댓글의 열린 신고는 한 번에 함께 닫는다 (C5).
 * → { ok, total, okCount, unchangedCount, failed: [{ id, code }], closedReportCount, reportWarning, auditOk }
 *   code = not_found | conflict | author_deleted_not_restorable | update_failed
 */
export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  let body: { status?: unknown; items?: unknown; reason?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!isCommentAdminStatus(body.status)) {
    return NextResponse.json({ ok: false, error: "no_updates" }, { status: 400 });
  }
  const status = body.status;
  const items: CommentStatusItem[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(body.items) ? body.items : []) {
    const id = typeof (raw as { id?: unknown })?.id === "string" ? (raw as { id: string }).id.trim() : "";
    const expectedStatus =
      typeof (raw as { expectedStatus?: unknown })?.expectedStatus === "string"
        ? (raw as { expectedStatus: string }).expectedStatus.trim()
        : "";
    if (!id || seen.has(id)) continue;
    if (!expectedStatus) {
      return NextResponse.json({ ok: false, error: "expected_status_required" }, { status: 400 });
    }
    seen.add(id);
    items.push({ id, expectedStatus });
  }
  if (items.length === 0) return NextResponse.json({ ok: false, error: "ids_required" }, { status: 400 });
  if (items.length > MAX_BATCH) {
    return NextResponse.json({ ok: false, error: "too_many", max: MAX_BATCH }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(body.reason);
  if ((status === "hidden" || status === "deleted") && !reason) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }

  let out: Awaited<ReturnType<typeof changeCommentAdminStatus>>;
  try {
    out = await changeCommentAdminStatus(sb, req, { actorId: admin.userId, items, status, reason });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "server_error" }, { status: 500 });
  }
  const failed = out.results.flatMap((r) => (r.ok ? [] : [{ id: r.id, code: r.code }]));
  const okResults = out.results.filter((r) => r.ok);
  return NextResponse.json({
    ok: true,
    total: items.length,
    okCount: okResults.length,
    unchangedCount: okResults.filter((r) => r.ok && r.unchanged).length,
    failed,
    closedReportCount: out.closedReportCount,
    reportWarning: out.reportWarning,
    auditOk: !out.auditFailed,
  });
}
