/**
 * POST /api/admin/community/engine/posts/bulk-topic
 * 정보 공유 게시글 일괄 주제 변경 (L1) — 서버 1회 처리 (설계 §5-4 「게시글 목록」 일괄 줄 「주제 변경(L1)」 · 시안 §4-4).
 *
 * body: { topicId: string, topicSlug: string, reason?: string, ids?: string[] | (filterQuery?: string + expectedTotal: number) }
 * - 「검색 결과 전체」는 다시 센 건수가 expectedTotal 과 다르면 409 `stale_selection` (아무것도 안 함).
 * - 주제 확인 = 단건 PATCH 와 같은 함수: 정보 공유 섹션(`getPhilifeNeighborhoodSectionSlugServer`)의 **활성** 주제
 *   (`resolveTopicMeta` — 섹션·is_active 확인), 정렬용 시드(is_feed_sort) 불가, id·slug 일치. 아니면 400 `invalid_topic`.
 * - 대상 상한 `COMMUNITY_POST_BULK_MAX`, 넘으면 400 `too_many`.
 * - 행마다 조건부: 처리 직전에 읽은 주제 그대로일 때만 바꾼다(그 사이 바뀐 글 = 실패 `conflict`). 이미 그 주제 = 실패 `no_updates`.
 * - **질문 표시 글**을 질문 불허 주제(`allow_question` 꺼짐)로 옮기면 그 글은 실패 `question_not_allowed` — 단건 PATCH 와 같은 규칙.
 * - **주제 범위로 지금 고정 중인 글**(pin_scope=topic) = 실패 `topic_pinned`: 주제 고정 한도(주제당 2)는 고정할 때 DB 함수가
 *   검사하므로, 주제만 옮기면 새 주제의 한도를 넘을 수 있다 — 「공지·고정 관리」에서 고정을 푼 뒤 바꾼다.
 *   공지 여부·피드 범위 고정은 주제와 무관해 그대로 바꾼다.
 * - 성공 글: last_edited_*(관리자) 기록 · 감사 기록(`community_post.content_update`, 단건과 같은 이름) ·
 *   작성자 알림 「수정됨」(회원 글만, 단건과 같음) · 상단 후보·상세 캐시 무효화.
 * → { ok, done, failed, failedIds, failures: [{id, reason}], closedReportIds: [], auditFailed }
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
import { notifyCommunityContentModerated } from "@/lib/notifications/notify-community-moderation";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type CommunityPostBulkTopicFailReason = "not_found" | "no_updates" | "topic_pinned" | "question_not_allowed" | "conflict" | "update_failed";

type Row = {
  id: string;
  user_id: string | null;
  origin_kind: string | null;
  topic_id: string | null;
  topic_slug: string | null;
  is_question: boolean | null;
  pinned_at: string | null;
  pinned_until: string | null;
  pin_scope: string | null;
  updated_at: string | null;
};

const SIDE_EFFECT_CONCURRENCY = 10;
const UPDATE_CHUNK = 100;
const NULL_TOPIC = "\u0000";

function isTopicPinnedNow(r: Row, nowMs: number): boolean {
  if (r.pin_scope !== "topic" || !r.pinned_at) return false;
  return !r.pinned_until || Date.parse(r.pinned_until) > nowMs;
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

  const topicId = typeof body.topicId === "string" ? body.topicId.trim() : "";
  const topicSlug = typeof body.topicSlug === "string" ? body.topicSlug.trim().toLowerCase() : "";
  if (!topicId || !topicSlug) return NextResponse.json({ ok: false, error: "topic_incomplete" }, { status: 400 });
  // 주제 변경은 L1(확인창) — 사유는 선택
  const reason = normalizeCommunityAdminReason(body.reason);

  const targets = await resolveCommunityPostBulkTargets(sb, body as CommunityPostBulkTargetBody, COMMUNITY_POST_BULK_MAX);
  if (!targets.ok) {
    return NextResponse.json(
      { ok: false, error: targets.error, ...(targets.max ? { max: targets.max } : {}), ...(targets.total !== undefined ? { total: targets.total } : {}) },
      { status: targets.status }
    );
  }
  const ids = targets.ids;

  // ── 주제 확인 (단건 PATCH 와 같은 함수)
  const { getPhilifeNeighborhoodSectionSlugServer } = await import("@/lib/community-feed/philife-neighborhood-section");
  const { resolveTopicMeta } = await import("@/lib/community-feed/queries");
  const { deriveCommunityPostCategoryBucket } = await import("@/lib/neighborhood/derive-community-post-category-bucket");
  const sectionSlug = await getPhilifeNeighborhoodSectionSlugServer(sb, { fresh: true });
  const meta = await resolveTopicMeta(sectionSlug, topicSlug);
  if (!meta || meta.is_feed_sort || meta.id !== topicId) {
    return NextResponse.json({ ok: false, error: "invalid_topic" }, { status: 400 });
  }

  const { data: postRows, error: preErr } = await sb
    .from("community_posts")
    .select("id, user_id, origin_kind, topic_id, topic_slug, is_question, pinned_at, pinned_until, pin_scope, updated_at")
    .in("id", ids);
  if (preErr) return NextResponse.json({ ok: false, error: "preflight_failed" }, { status: 500 });
  const rows = new Map(((postRows ?? []) as Row[]).map((r) => [String(r.id), r]));

  const nowMs = Date.now();
  const failures: Array<{ id: string; reason: CommunityPostBulkTopicFailReason }> = [];
  const byTopic = new Map<string, string[]>();
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) failures.push({ id, reason: "not_found" });
    else if (row.topic_id === meta.id) failures.push({ id, reason: "no_updates" });
    else if (isTopicPinnedNow(row, nowMs)) failures.push({ id, reason: "topic_pinned" });
    else if (row.is_question === true && meta.allow_question !== true) failures.push({ id, reason: "question_not_allowed" });
    else {
      const k = row.topic_id ?? NULL_TOPIC;
      byTopic.set(k, [...(byTopic.get(k) ?? []), id]);
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const patch = {
    topic_id: meta.id,
    topic_slug: topicSlug,
    category: deriveCommunityPostCategoryBucket({ topicOrCategoryRaw: topicSlug }),
    last_edited_by: actorId,
    last_edited_role: "admin",
    last_edit_reason: reason,
    updated_at: nowIso,
  };
  const done: string[] = [];
  for (const [fromTopic, group] of byTopic) {
    for (let i = 0; i < group.length; i += UPDATE_CHUNK) {
      const chunk = group.slice(i, i + UPDATE_CHUNK);
      let q = sb.from("community_posts").update(patch).in("id", chunk);
      q = fromTopic === NULL_TOPIC ? q.is("topic_id", null) : q.eq("topic_id", fromTopic);
      // 질문 불허 주제로 옮길 때는 그 사이 질문으로 바뀐 글도 건드리지 않는다 (= conflict)
      if (meta.allow_question !== true) q = q.not("is_question", "is", true);
      const { data, error } = await q.select("id");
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

  let auditFailed = 0;
  if (done.length > 0) {
    invalidateCommunityFeedTopCandidatesCache();
    for (let i = 0; i < done.length; i += SIDE_EFFECT_CONCURRENCY) {
      await Promise.all(
        done.slice(i, i + SIDE_EFFECT_CONCURRENCY).map(async (id) => {
          const before = rows.get(id)!;
          const audit = await appendCommunityAdminAudit(sb, req, {
            actorId,
            targetType: "community_post",
            targetId: id,
            action: "community_post.content_update",
            reason,
            before: {
              topic_id: before.topic_id ?? null,
              topic_slug: before.topic_slug ?? null,
              user_id: before.user_id ?? null,
              origin_kind: before.origin_kind ?? null,
              updated_at: before.updated_at ?? null,
            },
            after: { ...patch, bulk: true },
          });
          if (!audit.ok) auditFailed += 1;
          if (before.origin_kind !== "imported" && before.origin_kind !== "admin") {
            try {
              await notifyCommunityContentModerated(sb, {
                userId: before.user_id,
                postId: id,
                kind: "edited",
                reason,
                dedupeId: `${id}:${nowIso}`,
              });
            } catch (e) {
              console.error("[admin/community/posts/bulk-topic] author notify", e);
            }
          }
        })
      );
    }
    invalidateCommunityPostDetailSharedCache(done);
  }

  return NextResponse.json({
    ok: true,
    done: done.length,
    failed: failures.length,
    failedIds: failures.map((f) => f.id),
    failures,
    closedReportIds: [],
    auditFailed,
  });
}
