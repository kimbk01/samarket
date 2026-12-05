/**
 * 커뮤니티 게시글 관리자 변경 — 상태(숨김·삭제·복구)·본문 수정 공용 처리 (설계 §C-0-2 · E-2 · E-3 · F-1-2 · G-6).
 * `/api/admin/community/engine/posts/:id` PATCH 와 공지 PATCH 가 같은 규칙을 쓴다.
 *
 * - CAS: `expectedUpdatedAt` 필수, 다르면 409 `conflict` + 최신 행.
 * - 숨김·삭제·본문 수정은 사유 필수 (복구는 L1 — 사유 선택).
 * - 상태 변경 → moderated_by/at/reason, 본문 수정 → last_edited_* (리비전은 DB 트리거).
 * - content_blocks: 외부 수집 글은 블록 그대로 정리(C-08), native(회원·운영팀) 글은 회원 글쓰기와 같은 계약 —
 *   블록에서 `content` 를 만들고 서식이 없으면 블록 null (정보 공유 설계 §4-3 C3 「서식 유지 편집」).
 * - 사진 순서·추가(images)·동네(locationLguId)·질문 표시(isQuestion)도 본문 수정과 같이 사유·리비전·작성자 알림 (C2).
 * - 노출 중·중지 상위노출이 걸린 글을 숨김·삭제하면 귀책(promotionFault) 필수 (광고 설계 D-10).
 *   D-11 ① (2026-11-07): 주문 종료(admin_promotion_end)와 글 상태 변경을 DB 함수 `admin_community_post_moderate`
 *   **한 트랜잭션**으로 처리한다. 예전에는 주문을 먼저 끝내고 글을 CAS 로 바꿔, CAS 409 면 주문만 끝난 채 남았다.
 *   함수가 없거나 실패하면 주문·글 모두 그대로다(2단계 폴백 없음). 주문 감사·구매자 알림은 성공 후 TS 가 남긴다.
 * 서버 전용.
 */
import "server-only";
import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  listRunningCommunityPromotionsForPost,
  parseCommunityPromotionFault,
} from "@/lib/admin/community-admin/community-promotion-admin";
import { sanitizeImportedContentBlocks } from "@/lib/community/imported-content-blocks";
import { resolveMemberRichBody } from "@/lib/community/member-rich-body";
import {
  loadTopicAllowQuestion,
  parseAdminPostImages,
  resolveAdminPostLocation,
  syncAdminPostImageRows,
  validateAdminMergedImages,
} from "@/lib/admin/community-admin/community-admin-post-fields";
import { extractImageUrlsFromInterleavedContent } from "@/lib/philife/interleaved-body-markdown";
import {
  notifyCommunityContentModerated,
  type CommunityContentModerationKind,
} from "@/lib/notifications/notify-community-moderation";
import {
  moderateCommunityPostWithPromotions,
  recordModeratedPromotionEnds,
} from "@/lib/admin/community-admin/community-post-moderate-rpc";
import { applyCommunityPointReclaimOnPostAdminRemove } from "@/lib/points/community-point-bridge";
import { COMMUNITY_MEMBER_POST_MAX_IMAGES, mergePostBodyImages } from "@/lib/philife/post-body-images";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export const COMMUNITY_POST_ADMIN_ROW_SELECT =
  "id, user_id, origin_kind, status, is_reported, title, content, content_blocks, images, thumbnail_url, topic_id, topic_slug, category, " +
  "location_id, region_label, region_lgu_id, is_question, " +
  "is_notice, notice_starts_at, notice_ends_at, pinned_at, pinned_until, pin_scope, pin_rank, " +
  "moderated_by, moderated_at, moderation_reason, last_edited_by, last_edited_role, last_edit_reason, last_admin_edit_at, updated_at";

export type CommunityPostAdminPatchBody = {
  expectedUpdatedAt?: unknown;
  reason?: unknown;
  status?: unknown;
  isReported?: unknown;
  title?: unknown;
  content?: unknown;
  contentBlocks?: unknown;
  topicId?: unknown;
  topicSlug?: unknown;
  promotionFault?: unknown;
  /** 사진 순서 목록 (C2) — native 글만 */
  images?: unknown;
  /** 동네 시/군 LGU (C2) — `1381300000` · `lgu:1381300000:` */
  locationLguId?: unknown;
  /** 질문으로 표시 (C2) — 주제 allow_question 일 때만 true */
  isQuestion?: unknown;
};

export type CommunityPostAdminPatchResult = { status: number; body: Record<string, unknown> };

type PostRow = Record<string, unknown> & {
  id: string;
  user_id?: string | null;
  origin_kind?: string | null;
  status?: string | null;
  title?: string | null;
  content?: string | null;
  content_blocks?: unknown;
  topic_id?: string | null;
  updated_at?: string | null;
};

/** CAS 비교 — 같은 시각(마이크로초 포함)이면 같은 버전 */
export function sameUpdatedAtInstant(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a === b) return true;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  if (ta !== tb) return false;
  // Date.parse 는 ms 까지만 — 마이크로초 자리까지 같아야 같은 버전으로 본다.
  const micro = (s: string) => (s.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").slice(0, 6);
  return micro(a) === micro(b);
}

async function loadPostRow(sb: SupabaseClient, postId: string): Promise<PostRow | null> {
  const { data } = await sb.from("community_posts").select(COMMUNITY_POST_ADMIN_ROW_SELECT).eq("id", postId).maybeSingle();
  return (data as PostRow | null) ?? null;
}

export async function applyCommunityPostAdminPatch(
  sb: SupabaseClient,
  req: Request | null,
  input: {
    actorId: string;
    postId: string;
    body: CommunityPostAdminPatchBody;
    /** 공지 전용 필드 등 같은 UPDATE 에 실을 추가 값 (호출부에서 검증) */
    extraPatch?: Record<string, unknown>;
    /** 공지 PATCH: is_notice 글만 */
    requireNotice?: boolean;
    /** 공지 수정(L1): 본문 수정 사유 선택 */
    editReasonOptional?: boolean;
    auditTargetType?: string;
  }
): Promise<CommunityPostAdminPatchResult> {
  const { body, postId } = input;
  const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
  if (!expected) return { status: 400, body: { ok: false, error: "expected_updated_at_required" } };

  const before = await loadPostRow(sb, postId);
  if (!before) return { status: 404, body: { ok: false, error: "not_found" } };
  if (input.requireNotice && before.is_notice !== true) {
    return { status: 400, body: { ok: false, error: "not_notice" } };
  }
  if (!sameUpdatedAtInstant(before.updated_at, expected)) {
    return { status: 409, body: { ok: false, error: "conflict", post: before } };
  }

  const reason = normalizeCommunityAdminReason(body.reason);
  const isImported = before.origin_kind === "imported";
  const patch: Record<string, unknown> = { ...(input.extraPatch ?? {}) };

  // ── 상태
  const nextStatus =
    body.status === "active" || body.status === "hidden" || body.status === "deleted" ? body.status : null;
  if (body.status !== undefined && body.status !== null && !nextStatus) {
    return { status: 400, body: { ok: false, error: "invalid_status" } };
  }
  const statusChange = nextStatus !== null && nextStatus !== before.status;
  if (typeof body.isReported === "boolean") patch.is_reported = body.isReported;

  // ── 본문
  let contentEdited = false;
  let syncedImages: string[] | null = null;
  /** 바뀐 뒤 본문 (native 글 images SSOT 재계산용) — 안 바뀌면 null */
  let nextContent: string | null = null;
  const prevImages = Array.isArray(before.images) ? (before.images as unknown[]) : [];
  /** native 회원·운영팀 글 서식 본문(C3) — 회원 글쓰기와 같은 계약: 블록이 오면 서버가 블록에서 `content` 를 만든다 */
  const nativeRich = !isImported && Array.isArray(body.contentBlocks);
  if (typeof body.title === "string") {
    const title = body.title.trim();
    if (!title) return { status: 400, body: { ok: false, error: "title_required" } };
    if (title !== before.title) {
      patch.title = title;
      contentEdited = true;
    }
  }
  if (typeof body.content === "string" && !nativeRich) {
    if (!body.content.trim()) return { status: 400, body: { ok: false, error: "content_required" } };
    if (body.content !== before.content) {
      patch.content = body.content;
      const { summarizeCommunityPostContent } = await import("@/lib/philife/interleaved-body-markdown");
      patch.summary = summarizeCommunityPostContent(body.content);
      contentEdited = true;
      // native 글: 회원 경로와 같은 규칙으로 images·대표 썸네일을 본문과 맞춘다 (CM-W-07). imported 는 기존 정책 유지.
      if (!isImported) {
        /** 평문으로 고치면(서식 편집기를 쓰지 않은 호출) 평문이 원천 — 서식 블록 해제(Owner 승인 ① 설계 §2). 리비전에 이전 블록 보존 */
        if (before.content_blocks != null) patch.content_blocks = null;
        nextContent = body.content;
      }
    }
  }
  if (body.contentBlocks !== undefined) {
    if (!isImported) {
      if (!Array.isArray(body.contentBlocks)) {
        return { status: 400, body: { ok: false, error: "invalid_content_blocks" } };
      }
      const rich = resolveMemberRichBody({ content: "", contentBlocks: body.contentBlocks });
      if (!rich.content.trim()) return { status: 400, body: { ok: false, error: "content_required" } };
      if (rich.content !== before.content) {
        patch.content = rich.content;
        const { summarizeCommunityPostContent } = await import("@/lib/philife/interleaved-body-markdown");
        patch.summary = summarizeCommunityPostContent(rich.content);
        nextContent = rich.content;
        contentEdited = true;
      }
      if (JSON.stringify(rich.contentBlocks) !== JSON.stringify(before.content_blocks ?? null)) {
        patch.content_blocks = rich.contentBlocks;
        contentEdited = true;
      }
    } else if (body.contentBlocks === null) {
      if (before.content_blocks != null) {
        patch.content_blocks = null;
        contentEdited = true;
      }
    } else {
      if (!Array.isArray(body.contentBlocks)) {
        return { status: 400, body: { ok: false, error: "invalid_content_blocks" } };
      }
      const blocks = sanitizeImportedContentBlocks(body.contentBlocks);
      if (body.contentBlocks.length > 0 && blocks.length === 0) {
        return { status: 400, body: { ok: false, error: "invalid_content_blocks" } };
      }
      const next = blocks.length ? blocks : null;
      if (JSON.stringify(next) !== JSON.stringify(before.content_blocks ?? null)) {
        patch.content_blocks = next;
        contentEdited = true;
      }
    }
  }

  // ── 사진 순서·추가 (C2) — native 글만. 본문 `![](url)` 순서가 우선, 나머지는 보낸 순서 (회원 글 images SSOT)
  let imageCandidates: string[] | null = null;
  if (body.images !== undefined) {
    if (isImported) return { status: 400, body: { ok: false, error: "images_native_only" } };
    const parsed = parseAdminPostImages(body.images, prevImages);
    if (!parsed.ok) {
      return { status: 400, body: { ok: false, error: parsed.error, ...(parsed.max ? { params: { max: parsed.max } } : {}) } };
    }
    imageCandidates = parsed.images;
  }
  if (!isImported && (nextContent !== null || imageCandidates)) {
    const nextImages = mergePostBodyImages({
      content: nextContent ?? (typeof before.content === "string" ? before.content : ""),
      previousContent: typeof before.content === "string" ? before.content : "",
      candidates: imageCandidates ?? prevImages,
    });
    // 본문 `![](url)`·서식 블록에서 들어온 새 사진도 후보와 같은 검사(DIBAY 저장소만) — 이미 글에 있던 주소만 예외 (재감사 7)
    const grandfathered = [
      ...prevImages,
      ...extractImageUrlsFromInterleavedContent(typeof before.content === "string" ? before.content : ""),
    ];
    if (!validateAdminMergedImages(nextImages, grandfathered)) {
      return { status: 400, body: { ok: false, error: "image_not_allowed" } };
    }
    // 상한 = 회원 글과 같은 30장 — 이미 넘은 예전 글의 글자 수정은 막지 않고, 사진 수를 늘릴 때만 거절
    if (nextImages.length > COMMUNITY_MEMBER_POST_MAX_IMAGES && nextImages.length > prevImages.length) {
      return { status: 400, body: { ok: false, error: "too_many_images", params: { max: COMMUNITY_MEMBER_POST_MAX_IMAGES } } };
    }
    const prevStr = prevImages.map((u) => (typeof u === "string" ? u.trim() : ""));
    if (nextImages.length !== prevStr.length || nextImages.some((u, i) => u !== prevStr[i])) {
      patch.images = nextImages;
      syncedImages = nextImages;
      contentEdited = true;
      const thumb = typeof before.thumbnail_url === "string" ? before.thumbnail_url.trim() : "";
      // 대표 사진이 빠졌거나, 첫 사진을 대표로 쓰던 글의 순서를 바꾸면 새 첫 사진으로
      if (thumb && (!nextImages.includes(thumb) || (imageCandidates && thumb === prevStr[0]))) {
        patch.thumbnail_url = nextImages[0] ?? null;
      }
    }
  }

  let nextTopicAllowQuestion: boolean | null = null;
  const topicId = typeof body.topicId === "string" ? body.topicId.trim() : "";
  const topicSlug = typeof body.topicSlug === "string" ? body.topicSlug.trim().toLowerCase() : "";
  if (topicId || topicSlug) {
    if (!topicId || !topicSlug) return { status: 400, body: { ok: false, error: "topic_incomplete" } };
    if (topicId !== before.topic_id) {
      // 주제 범위로 지금 고정 중인 글은 주제를 옮기지 않는다 — 새 주제의 고정 한도(주제당 2)를 넘을 수 있어
      // 먼저 고정을 해제하게 한다 (일괄 주제 변경 `topic_pinned` 와 같은 규칙 · 3단계 재감사)
      const b = before as { pin_scope?: string | null; pinned_at?: string | null; pinned_until?: string | null };
      if (b.pin_scope === "topic" && b.pinned_at && (!b.pinned_until || Date.parse(b.pinned_until) > Date.now())) {
        return { status: 409, body: { ok: false, error: "topic_pinned" } };
      }
      const { getPhilifeNeighborhoodSectionSlugServer } = await import(
        "@/lib/community-feed/philife-neighborhood-section"
      );
      const { resolveTopicMeta } = await import("@/lib/community-feed/queries");
      const { deriveCommunityPostCategoryBucket } = await import(
        "@/lib/neighborhood/derive-community-post-category-bucket"
      );
      const sectionSlug = await getPhilifeNeighborhoodSectionSlugServer(sb, { fresh: true });
      const meta = await resolveTopicMeta(sectionSlug, topicSlug);
      if (!meta || meta.is_feed_sort || meta.id !== topicId) {
        return { status: 400, body: { ok: false, error: "invalid_topic" } };
      }
      patch.topic_id = meta.id;
      patch.topic_slug = topicSlug;
      nextTopicAllowQuestion = meta.allow_question === true;
      patch.category = deriveCommunityPostCategoryBucket({ topicOrCategoryRaw: topicSlug });
      contentEdited = true;
    }
  }

  // ── 동네 (C2) — 회원 글쓰기와 같은 시/군 LGU 저장값
  if (body.locationLguId !== undefined && body.locationLguId !== null) {
    if (isImported) return { status: 400, body: { ok: false, error: "location_native_only" } };
    const loc = await resolveAdminPostLocation(sb, body.locationLguId);
    if (!loc.ok) return { status: loc.error === "location_invalid" ? 400 : 500, body: { ok: false, error: loc.error } };
    if (
      loc.locationId !== before.location_id ||
      loc.regionLabel !== before.region_label ||
      loc.regionLguId !== (before.region_lgu_id ?? null)
    ) {
      patch.location_id = loc.locationId;
      patch.region_label = loc.regionLabel;
      patch.region_lgu_id = loc.regionLguId;
      contentEdited = true;
    }
  }

  // ── 질문으로 표시 (C2) — 주제의 질문 허용(allow_question)일 때만
  if (body.isQuestion !== undefined && typeof body.isQuestion !== "boolean") {
    return { status: 400, body: { ok: false, error: "invalid_is_question" } };
  }
  const beforeQuestion = before.is_question === true;
  if (typeof body.isQuestion === "boolean" && body.isQuestion !== beforeQuestion) {
    patch.is_question = body.isQuestion;
    contentEdited = true;
  }
  const finalQuestion = typeof body.isQuestion === "boolean" ? body.isQuestion : beforeQuestion;
  if (finalQuestion && (typeof body.isQuestion === "boolean" || nextTopicAllowQuestion !== null)) {
    const allow = nextTopicAllowQuestion ?? (await loadTopicAllowQuestion(sb, before.topic_id));
    if (!allow) return { status: 400, body: { ok: false, error: "question_not_allowed" } };
  }

  const removing = statusChange && (nextStatus === "hidden" || nextStatus === "deleted");
  if ((removing || (contentEdited && !input.editReasonOptional)) && !reason) {
    return { status: 400, body: { ok: false, error: "reason_required" } };
  }

  const nowIso = new Date().toISOString();
  if (statusChange) {
    patch.status = nextStatus;
    patch.moderated_by = input.actorId;
    patch.moderated_at = nowIso;
    patch.moderation_reason = reason;
  }
  if (contentEdited) {
    patch.last_edited_by = input.actorId;
    patch.last_edited_role = "admin";
    patch.last_edit_reason = reason;
    // 리비전 트리거는 제목·본문·블록·주제가 바뀔 때만 last_admin_edit_at 을 쓴다 — 사진 순서·동네·질문 표시만 바뀐 경우도 「관리자 수정」 시각을 남긴다
    patch.last_admin_edit_at = nowIso;
  }

  if (Object.keys(patch).length === 0) return { status: 400, body: { ok: false, error: "no_updates" } };
  // community_posts 에 updated_at 자동 갱신 트리거가 없다 — CAS 토큰을 직접 전진시킨다.
  patch.updated_at = nowIso;

  // ── 상위노출 중인 글 숨김·삭제: 귀책 선택 필수 (§F-1-2 #3·#5·#6)
  const promotions = removing ? await listRunningCommunityPromotionsForPost(sb, postId) : [];
  const fault = parseCommunityPromotionFault(body.promotionFault);
  if (promotions.length > 0 && !fault) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "promotion_fault_required",
        promotions: promotions.map((p) => ({ id: p.id, orderStatus: p.orderStatus, endAt: p.endAt })),
      },
    };
  }

  // ── 운영 귀책 숨김·삭제 = 상위노출 남은 기간 포인트 환급(DB `admin_promotion_end` refund_points) → 돈 처리 단일 가드.
  //    결정 1 「돈 = 재무 키 하나」: 콘텐츠 키만으로는 환급을 낼 수 없다 (병합 전 재감사 3). 감사는 같은 처리의 커뮤니티 감사 줄.
  if (removing && promotions.length > 0 && fault === "operator") {
    if (!req) return { status: 403, body: { ok: false, error: "forbidden" } };
    const money = await requireAdminMoneyAction("promotionEndRefund", req, {
      reason: body.reason,
      auditedBy: "admin_community_post_moderate",
    });
    if (!money.ok) {
      return { status: money.response.status, body: (await money.response.json()) as Record<string, unknown> };
    }
  }

  // ── D-11 ① 진행 중 상위노출이 있는 글 숨김·삭제 = DB 함수 1번(주문 종료 + 글 상태 변경 한 트랜잭션).
  const promotionEnd: Array<Record<string, unknown>> = [];
  let updated: unknown = null;
  if (removing && fault && promotions.length > 0) {
    // 상태 외 칸(신고 표시·본문 등)이 같이 왔으면 DB 함수 **전에** 화면이 읽은 버전(updated_at)으로 먼저 저장하고,
    // 그 새 버전으로 DB 함수를 부른다 — 예전엔 함수 뒤에 버전 확인 없이 저장해 그 사이 다른 수정이 덮였다 (최종 점검 2026-12-03).
    const rest: Record<string, unknown> = { ...patch };
    for (const k of ["status", "moderated_by", "moderated_at", "moderation_reason", "updated_at"]) delete rest[k];
    let moderationExpected = String(before.updated_at ?? expected);
    if (Object.keys(rest).length > 0) {
      const restAt = new Date().toISOString();
      const { data: restRow, error: restErr } = await sb
        .from("community_posts")
        .update({ ...rest, updated_at: restAt })
        .eq("id", postId)
        .eq("updated_at", moderationExpected)
        .select("id, updated_at")
        .maybeSingle();
      if (restErr) return { status: 500, body: { ok: false, error: "update_failed" } };
      if (!restRow) {
        const fresh = await loadPostRow(sb, postId);
        return { status: 409, body: { ok: false, error: "conflict", post: fresh } };
      }
      moderationExpected = String((restRow as { updated_at?: string }).updated_at ?? restAt);
    }
    const moderated = await moderateCommunityPostWithPromotions(sb, {
      postId,
      actorId: input.actorId,
      action: nextStatus === "deleted" ? "delete" : "hide",
      fault,
      reason: reason ?? "",
      expectedUpdatedAt: moderationExpected,
    });
    if (!moderated.ok) {
      // 상태 변경이 실패하면 먼저 저장한 칸을 원래 값·원래 버전으로 되돌린다 — 일부만 저장·감사 없이 남지 않게 (재감사 2026-12-03)
      if (Object.keys(rest).length > 0 && moderationExpected !== String(before.updated_at ?? expected)) {
        const beforeRow = before as unknown as Record<string, unknown>;
        const revert: Record<string, unknown> = { updated_at: before.updated_at };
        for (const k of Object.keys(rest)) if (k in beforeRow) revert[k] = beforeRow[k];
        await sb.from("community_posts").update(revert).eq("id", postId).eq("updated_at", moderationExpected);
      }
      if (moderated.error === "conflict") {
        const fresh = await loadPostRow(sb, postId);
        return { status: 409, body: { ok: false, error: "conflict", post: fresh } };
      }
      return {
        status: moderated.httpStatus,
        body: { ok: false, error: moderated.error, ...(moderated.detail ?? {}) },
      };
    }
    promotionEnd.push(
      ...(await recordModeratedPromotionEnds(sb, req, {
        actorId: input.actorId,
        promotions,
        moderated,
        fault,
        reason,
        endReasonCode: nextStatus === "deleted" ? "post_deleted" : "post_hidden",
      }))
    );
    updated = await loadPostRow(sb, postId);
    if (!updated) return { status: 404, body: { ok: false, error: "not_found" } };
  } else {
    const { data, error } = await sb
      .from("community_posts")
      .update(patch)
      .eq("id", postId)
      .eq("updated_at", String(before.updated_at))
      .select(COMMUNITY_POST_ADMIN_ROW_SELECT)
      .maybeSingle();
    if (error) return { status: 500, body: { ok: false, error: dbErrorCode("save_failed", "[community-post-admin-patch]", error) } };
    if (!data) {
      const fresh = await loadPostRow(sb, postId);
      return { status: 409, body: { ok: false, error: "conflict", post: fresh } };
    }
    updated = data;
  }
  const after = updated as unknown as PostRow;
  /** 2026-11-19 — 공지·고정·상태가 바뀌었을 수 있다 → 동네 피드 상단 후보 공유 캐시 즉시 만료 */
  invalidateCommunityFeedTopCandidatesCache();

  /** 사진 표(`community_post_images`) 맞추기 실패 — 글(images 칸)은 저장됐으니 되돌리지 않고 결과에 경고 (화면 노란 배너 · 재감사 8) */
  let imageRowsWarning = false;
  if (syncedImages) {
    imageRowsWarning = !(await syncAdminPostImageRows(sb, postId, syncedImages));
  }

  if (removing) {
    await applyCommunityPointReclaimOnPostAdminRemove({ postId });
  }

  const action = statusChange
    ? `community_post.status_${nextStatus}`
    : contentEdited
      ? "community_post.content_update"
      : "community_post.update";
  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: input.actorId,
    targetType: input.auditTargetType ?? "community_post",
    targetId: postId,
    action,
    reason,
    before: {
      status: before.status ?? null,
      is_reported: before.is_reported ?? null,
      title: before.title ?? null,
      content: before.content ?? null,
      ...(isImported ? { content_blocks: before.content_blocks ?? null } : {}),
      topic_id: before.topic_id ?? null,
      topic_slug: before.topic_slug ?? null,
      ...(patch.images !== undefined ? { images: before.images ?? null } : {}),
      ...(patch.location_id !== undefined ? { location_id: before.location_id ?? null, region_label: before.region_label ?? null, region_lgu_id: before.region_lgu_id ?? null } : {}),
      ...(patch.is_question !== undefined ? { is_question: before.is_question ?? null } : {}),
      ...(!isImported && patch.content_blocks !== undefined ? { content_blocks: before.content_blocks ?? null } : {}),
      user_id: before.user_id ?? null,
      origin_kind: before.origin_kind ?? null,
      updated_at: before.updated_at ?? null,
    },
    after: {
      ...patch,
      updated_at: after.updated_at ?? null,
      ...(promotionEnd.length ? { promotion_end: promotionEnd, promotion_fault: fault } : {}),
    },
  });

  // ── 작성자 알림 (회원 글만 — 외부 수집·운영팀 글 제외)
  if (before.origin_kind !== "imported" && before.origin_kind !== "admin") {
    const kinds: CommunityContentModerationKind[] = [];
    if (statusChange) {
      if (nextStatus === "hidden") kinds.push("hidden");
      else if (nextStatus === "deleted") kinds.push("deleted");
      else kinds.push("restored");
    }
    if (contentEdited) kinds.push("edited");
    for (const kind of kinds) {
      try {
        await notifyCommunityContentModerated(sb, {
          userId: before.user_id,
          postId,
          kind,
          reason,
          dedupeId: `${postId}:${String(after.updated_at ?? nowIso)}`,
        });
      } catch (e) {
        console.error("[community-post-admin-patch] author notify", e);
      }
    }
  }

  invalidateCommunityPostDetailSharedCache([input.postId]);
  return {
    status: 200,
    body: {
      ok: true,
      post: after,
      auditOk: audit.ok,
      ...(imageRowsWarning ? { imageRowsWarning: true } : {}),
      ...(promotionEnd.length ? { promotionEnd } : {}),
    },
  };
}
