/**
 * POST /api/admin/community/engine/posts/bulk-status
 * 정보 공유 게시글 일괄 숨기기·다시 공개/복구·삭제 — 서버 1회 처리 (설계 §4-3 C6 · §5-4 「게시글 목록」 · 시안 §4-4).
 *
 * body: {
 *   action: "hide" | "restore" | "delete",
 *   reason?: string,              // 숨기기·삭제 필수(2자+), 다시 공개/복구는 선택 (단건 PATCH 와 같은 규칙)
 *   ids?: string[]                // 선택한 글 (쪽을 넘겨 고른 것 포함)
 *   filterQuery?: string          // 「검색 결과 전체」 — 목록 GET 과 같은 조회 문자열(tab·q·topicSlug·origin·userId·절대 기간…)
 *   expectedTotal?: number        // filterQuery 와 함께 필수 — 화면이 본 건수, 서버가 다시 센 수와 다르면 409 `stale_selection`
 * }
 * 대상이 상한(`COMMUNITY_POST_BULK_MAX`)을 넘으면 400 `too_many` — 일부만 처리하지 않는다.
 *
 * 행마다 조건부 변경: 처리 직전에 읽은 상태(기대 상태)와 지금 상태가 같을 때만 바꾼다(그 사이 다른 관리자가 바꾼 글 = 실패 `conflict`).
 * 이미 목표 상태 = 실패 `no_updates`, 노출 중 상위노출이 걸린 글 숨김·삭제 = 실패 `promotion_fault_required`
 * (귀책 선택이 필요해 상세 화면 단건 처리 — 단건 PATCH 와 같은 결과).
 * 성공한 글의 부수효과는 단건 PATCH(`community-post-admin-patch.ts`)와 같은 함수: 포인트 회수(숨김·삭제) · 감사 기록 ·
 * 작성자 알림(회원 글만) · 상단 후보·상세 캐시 무효화. 숨김·삭제 성공 글의 열린 신고는 한 번에 종결(C5).
 * → { ok, done, failed, failedIds, failures: [{id, reason}], closedReportIds, reportsWarning, auditFailed }
 */
import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  COMMUNITY_POST_BULK_MAX,
  resolveCommunityPostBulkTargets,
  type CommunityPostBulkTargetBody,
} from "@/lib/admin/community-admin/community-post-list-filter";
import { resolveOpenReportsForTargets } from "@/lib/admin/community-admin/resolve-target-reports.server";
import {
  notifyCommunityContentModerated,
  type CommunityContentModerationKind,
} from "@/lib/notifications/notify-community-moderation";
import { applyCommunityPointReclaimOnPostAdminRemove } from "@/lib/points/community-point-bridge";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type BulkAction = "hide" | "restore" | "delete";
const TARGET_STATUS: Record<BulkAction, "hidden" | "active" | "deleted"> = {
  hide: "hidden",
  restore: "active",
  delete: "deleted",
};

export type CommunityPostBulkFailReason = "not_found" | "no_updates" | "promotion_fault_required" | "conflict" | "update_failed";

type Row = { id: string; user_id: string | null; origin_kind: string | null; status: string | null; updated_at: string | null };

/** 부수효과(알림·포인트·감사)를 몇 건씩 함께 돌린다 */
const SIDE_EFFECT_CONCURRENCY = 10;
const UPDATE_CHUNK = 100;

async function inBatches<T>(items: T[], size: number, fn: (x: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb, userId: actorId } = admin;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });

  const action = body.action === "hide" || body.action === "restore" || body.action === "delete" ? (body.action as BulkAction) : null;
  if (!action) return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  const nextStatus = TARGET_STATUS[action];
  const removing = action !== "restore";
  const reason = normalizeCommunityAdminReason(body.reason);
  if (removing && !reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });

  const targets = await resolveCommunityPostBulkTargets(sb, body as CommunityPostBulkTargetBody, COMMUNITY_POST_BULK_MAX);
  if (!targets.ok) {
    return NextResponse.json(
      { ok: false, error: targets.error, ...(targets.max ? { max: targets.max } : {}), ...(targets.total !== undefined ? { total: targets.total } : {}) },
      { status: targets.status }
    );
  }
  const ids = targets.ids;

  // ── 처리 직전 상태(기대 상태) + 노출 중 상위노출 — 2번 병렬
  const [postsRes, promoRes] = await Promise.all([
    sb.from("community_posts").select("id, user_id, origin_kind, status, updated_at").in("id", ids),
    removing
      ? sb
          .from("point_promotion_orders")
          .select("target_id")
          .eq("domain", "community")
          .in("target_id", ids)
          .in("order_status", ["active", "paused"])
      : Promise.resolve({ data: [] as Array<{ target_id: string }>, error: null }),
  ]);
  if (postsRes.error || promoRes.error) {
    return NextResponse.json({ ok: false, error: "preflight_failed" }, { status: 500 });
  }
  const rows = new Map(((postsRes.data ?? []) as Row[]).map((r) => [String(r.id), r]));
  const promoted = new Set(((promoRes.data ?? []) as Array<{ target_id: string }>).map((r) => String(r.target_id)));

  const failures: Array<{ id: string; reason: CommunityPostBulkFailReason }> = [];
  const byStatus = new Map<string, string[]>();
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) failures.push({ id, reason: "not_found" });
    else if (row.status === nextStatus) failures.push({ id, reason: "no_updates" });
    else if (removing && promoted.has(id)) failures.push({ id, reason: "promotion_fault_required" });
    else {
      const k = String(row.status ?? "");
      byStatus.set(k, [...(byStatus.get(k) ?? []), id]);
    }
  }

  // ── 조건부 변경: 읽은 상태 그대로일 때만 (상태별 묶음 — 상태는 3가지뿐이라 묶음 ≤2)
  const nowIso = new Date().toISOString();
  const patch = {
    status: nextStatus,
    moderated_by: actorId,
    moderated_at: nowIso,
    moderation_reason: reason,
    // community_posts 에 updated_at 자동 갱신 트리거가 없다 — 단건과 같이 CAS 토큰을 직접 전진
    updated_at: nowIso,
  };
  const done: string[] = [];
  for (const [fromStatus, group] of byStatus) {
    for (let i = 0; i < group.length; i += UPDATE_CHUNK) {
      const chunk = group.slice(i, i + UPDATE_CHUNK);
      const { data, error } = await sb
        .from("community_posts")
        .update(patch)
        .in("id", chunk)
        .eq("status", fromStatus)
        .select("id");
      if (error) {
        for (const id of chunk) failures.push({ id, reason: "update_failed" });
        continue;
      }
      const updated = new Set(((data ?? []) as Array<{ id: string }>).map((r) => String(r.id)));
      for (const id of chunk) {
        if (updated.has(id)) done.push(id);
        else failures.push({ id, reason: "conflict" });
      }
    }
  }

  let closedReportIds: string[] = [];
  let reportsWarning = false;
  let auditFailed = 0;
  if (done.length > 0) {
    // 공지·고정·상태가 바뀌었을 수 있다 → 동네 피드 상단 후보 공유 캐시 즉시 만료 (단건과 같음)
    invalidateCommunityFeedTopCandidatesCache();
    const kind: CommunityContentModerationKind =
      nextStatus === "hidden" ? "hidden" : nextStatus === "deleted" ? "deleted" : "restored";
    await inBatches(done, SIDE_EFFECT_CONCURRENCY, async (id) => {
      const before = rows.get(id)!;
      if (removing) await applyCommunityPointReclaimOnPostAdminRemove({ postId: id });
      const audit = await appendCommunityAdminAudit(sb, req, {
        actorId,
        targetType: "community_post",
        targetId: id,
        action: `community_post.status_${nextStatus}`,
        reason,
        before: {
          status: before.status ?? null,
          user_id: before.user_id ?? null,
          origin_kind: before.origin_kind ?? null,
          updated_at: before.updated_at ?? null,
        },
        after: { ...patch, bulk: true },
      });
      if (!audit.ok) auditFailed += 1;
      // 작성자 알림 (회원 글만 — 외부 수집·운영팀 글 제외) · 단건과 같은 중복 방지 키 형식
      if (before.origin_kind !== "imported" && before.origin_kind !== "admin") {
        try {
          await notifyCommunityContentModerated(sb, {
            userId: before.user_id,
            postId: id,
            kind,
            reason,
            dedupeId: `${id}:${nowIso}`,
          });
        } catch (e) {
          console.error("[admin/community/posts/bulk-status] author notify", e);
        }
      }
    });
    // C5: 숨김·삭제 성공 글의 열린 신고를 한 번에 종결 (실패해도 글 조치는 그대로 · 배너 경고)
    if (removing) {
      const resolved = await resolveOpenReportsForTargets(sb, req, {
        targetType: "post",
        targetIds: done,
        action: action === "delete" ? "delete" : "hide",
        actorId,
        reason: reason ?? "",
      });
      closedReportIds = resolved.closedIds;
      reportsWarning = resolved.warning;
    }
    invalidateCommunityPostDetailSharedCache(done);
  }

  return NextResponse.json({
    ok: true,
    done: done.length,
    failed: failures.length,
    failedIds: failures.map((f) => f.id),
    failures,
    closedReportIds,
    reportsWarning,
    auditFailed,
  });
}
