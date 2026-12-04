import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { isCommunityListUuid } from "@/lib/admin/community-admin/community-list-query";
import { parseCommunityBulkExpectedTotal } from "@/lib/admin/community-admin/community-post-list-filter";
import {
  communityCommentFilterMatchesNothing,
  communityCommentPageRpcArgs,
  parseCommunityCommentListFilter,
} from "@/lib/admin/community-admin/community-comment-list-filter";
import {
  changeCommentAdminStatus,
  isCommentAdminStatus,
  type CommentStatusItem,
} from "@/app/api/admin/community/engine/comments/comment-admin-status.server";
import { serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 한 번에 처리하는 최대 건수 = 목록 한 쪽 최대(100) */
const MAX_BATCH = 100;
const COMMENTS_PAGE_RPC = "admin_community_comments_page";

/**
 * POST /api/admin/community/engine/comments/bulk — 댓글 일괄 숨기기·다시 공개/복구·삭제 (설계 §4-3 C6 · §5-4 「서버 1회」).
 * body: { status: 'active'|'hidden'|'deleted', reason?: string,
 *         items: [{ id, expectedStatus }]                      // 선택 댓글 (id 는 uuid 형식만 — 아니면 400 invalid_ids)
 *       | filterQuery: string, expectedTotal: number }         // 「검색 결과 전체」 — 목록 GET 과 같은 조회 문자열(절대 기간만)
 * - 「검색 결과 전체」는 목록과 같은 조건 함수(`community-comment-list-filter`)로 서버가 다시 센다. 화면이 본 건수와 다르면
 *   409 `stale_selection`(아무것도 안 함), 상한 넘으면 400 `too_many`, 상대 기간(period=today)은 400 `relative_period`.
 *   대상의 기대 상태 = 다시 센 그 순간 상태(그 뒤 바뀐 댓글은 conflict).
 * - 댓글마다 단건 PATCH 와 같은 조건부 상태 변경·부수효과(포인트 회수·감사·작성자 알림) — `comment-admin-status.server`.
 * - 숨김·삭제는 사유 필수. 숨김·삭제된 댓글의 열린 신고는 한 번에 함께 닫는다 (C5).
 * → { ok, total, okCount, unchangedCount, failed: [{ id, code }], closedReportCount, reportWarning, auditOk }
 *   code = not_found | conflict | author_deleted_not_restorable | update_failed
 */
type FilterTargets =
  | { ok: true; items: CommentStatusItem[] }
  | { ok: false; status: number; error: string; max?: number; total?: number };

/** 「검색 결과 전체」 대상 — 목록 GET 과 같은 조건 함수 · 화면 건수 대조 · 상한 */
async function resolveCommentFilterTargets(sb: SupabaseClient, filterQuery: string, expectedRaw: unknown): Promise<FilterTargets> {
  const expectedTotal = parseCommunityBulkExpectedTotal(expectedRaw);
  if (expectedTotal == null) return { ok: false, status: 400, error: "expected_total_required" };
  const sp = new URLSearchParams(filterQuery);
  const filter = parseCommunityCommentListFilter(sp);
  if (filter.period) return { ok: false, status: 400, error: "relative_period" };
  if (communityCommentFilterMatchesNothing(filter)) {
    return expectedTotal === 0 ? { ok: false, status: 400, error: "no_targets" } : { ok: false, status: 409, error: "stale_selection", total: 0 };
  }
  const { data, error } = await sb.rpc(COMMENTS_PAGE_RPC, communityCommentPageRpcArgs(filter, { limit: MAX_BATCH, offset: 0 }));
  if (error) return { ok: false, status: 500, error: "target_query_failed" };
  const res = (data ?? {}) as { total?: number; ids?: string[] };
  const total = Number(res.total ?? 0);
  const ids = Array.isArray(res.ids) ? [...new Set(res.ids.map(String))] : [];
  if (total !== expectedTotal) return { ok: false, status: 409, error: "stale_selection", total };
  if (total > MAX_BATCH) return { ok: false, status: 400, error: "too_many", max: MAX_BATCH, total };
  if (ids.length === 0) return { ok: false, status: 400, error: "no_targets" };
  const { data: rows, error: rowErr } = await sb.from("community_comments").select("id, status").in("id", ids);
  if (rowErr) return { ok: false, status: 500, error: "target_query_failed" };
  const statusOf = new Map(((rows ?? []) as Array<{ id: string; status: string | null }>).map((r) => [String(r.id), String(r.status ?? "")]));
  return { ok: true, items: ids.filter((id) => statusOf.has(id)).map((id) => ({ id, expectedStatus: statusOf.get(id)! })) };
}

export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  let body: { status?: unknown; items?: unknown; reason?: unknown; filterQuery?: unknown; expectedTotal?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!isCommentAdminStatus(body.status)) {
    return NextResponse.json({ ok: false, error: "no_updates" }, { status: 400 });
  }
  const status = body.status;
  const reasonEarly = normalizeCommunityAdminReason(body.reason);
  if ((status === "hidden" || status === "deleted") && !reasonEarly) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }
  const items: CommentStatusItem[] = [];
  if (typeof body.filterQuery === "string") {
    const targets = await resolveCommentFilterTargets(sb, body.filterQuery, body.expectedTotal);
    if (!targets.ok) {
      return NextResponse.json(
        { ok: false, error: targets.error, ...(targets.max ? { max: targets.max } : {}), ...(targets.total !== undefined ? { total: targets.total } : {}) },
        { status: targets.status }
      );
    }
    items.push(...targets.items);
  } else {
    const seen = new Set<string>();
    for (const raw of Array.isArray(body.items) ? body.items : []) {
      const id = typeof (raw as { id?: unknown })?.id === "string" ? (raw as { id: string }).id.trim() : "";
      const expectedStatus =
        typeof (raw as { expectedStatus?: unknown })?.expectedStatus === "string"
          ? (raw as { expectedStatus: string }).expectedStatus.trim()
          : "";
      if (!id || seen.has(id)) continue;
      // 게시글 일괄과 같이 uuid 형식만 — 잘못된 id 로 DB 를 부르지 않는다 (재감사 6)
      if (!isCommunityListUuid(id)) return NextResponse.json({ ok: false, error: "invalid_ids" }, { status: 400 });
      if (!expectedStatus) {
        return NextResponse.json({ ok: false, error: "expected_status_required" }, { status: 400 });
      }
      seen.add(id);
      items.push({ id, expectedStatus });
    }
  }
  if (items.length === 0) return NextResponse.json({ ok: false, error: "ids_required" }, { status: 400 });
  if (items.length > MAX_BATCH) {
    return NextResponse.json({ ok: false, error: "too_many", max: MAX_BATCH }, { status: 400 });
  }
  const reason = reasonEarly;

  let out: Awaited<ReturnType<typeof changeCommentAdminStatus>>;
  try {
    out = await changeCommentAdminStatus(sb, req, { actorId: admin.userId, items, status, reason });
  } catch (e) {
    return serviceErrorResponse(e instanceof Error ? e.message : "server_error", 500, "server_error", "[/api/admin/community/engine/comments/bulk POST]");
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
