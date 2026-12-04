import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  COMMUNITY_NOTICE_LIST_SELECT,
  parseNoticeWindow,
} from "@/lib/admin/community-admin/community-notice-admin";
import {
  applyCommunityPostAdminPatch,
  sameUpdatedAtInstant,
  type CommunityPostAdminPatchBody,
} from "@/lib/admin/community-admin/community-post-admin-patch";
import { COMMUNITY_POST_PIN_CLEAR_PATCH } from "@/lib/admin/community-admin/community-post-pin";
import {
  applyCommunityPinChange,
  parseCommunityPinChange,
  precheckCommunityPinChange,
  type CommunityPinState,
} from "@/lib/admin/community-admin/community-post-pin-change";
import { closeOpenReportsAfterPostRemoval } from "@/lib/admin/community-admin/resolve-target-reports.server";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/community/notices/:postId
 * - 공지 종료: { action:'end', expectedUpdatedAt, reason?, alsoHide?: boolean }
 *   → notice_ends_at=now + 고정 해제 (글은 보존 · alsoHide 면 관리자 숨김, 사유 필수)
 * - 공지로 올리기 (게시글 상세 조치 줄 · 정보 공유 설계 §5-4): { action:'start', expectedUpdatedAt, startsAt?, endsAt?, reason? }
 *   → 게시 중인 글에 is_notice=true + 노출 기간 (글 내용은 그대로)
 * - 수정: 게시글 PATCH 와 같은 body (expectedUpdatedAt 필수, title/content/topicId+topicSlug/images/status…)
 *   + noticeStartsAt?, noticeEndsAt? (ISO|null). 공지 본문 수정 사유는 선택(L1), 숨김·삭제는 필수.
 *   + pin?: { scope:'feed'|'topic', until?: ISO|null } | null — 고정 범위·마감 변경 / 새로 고정 / 해제 (C8 · 순서 유지)
 *     고정 변경은 본문 저장 전에 검증(`precheckCommunityPinChange`) — 실패면 아무것도 저장하지 않는다.
 *     저장은 `applyCommunityPinChange`(게시글 상세 「고정 수정」과 같은 함수 · 읽은 버전 조건부).
 *   숨김·삭제가 성공하면 그 글의 열린 신고를 함께 닫는다 (C5 · 「공지 종료 + 글 숨기기」도 같음).
 * → 200 { ok, post, pin?, closedReportIds?, reportCloseWarning? } · 409 { error:'conflict', post } · 400 not_notice …
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ postId: string }> }) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;
  const { postId } = await ctx.params;
  const id = postId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  if (body.action === "end") {
    const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
    if (!expected) return NextResponse.json({ ok: false, error: "expected_updated_at_required" }, { status: 400 });
    const reason = normalizeCommunityAdminReason(body.reason);
    const alsoHide = body.alsoHide === true;
    if (alsoHide && !reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });

    const { data: before } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
    if (!before) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    const b = before as unknown as Record<string, unknown>;
    if (b.is_notice !== true) return NextResponse.json({ ok: false, error: "not_notice" }, { status: 400 });
    if (!sameUpdatedAtInstant(b.updated_at, expected)) {
      return NextResponse.json({ ok: false, error: "conflict", post: before }, { status: 409 });
    }

    const nowIso = new Date().toISOString();
    const endsAt = b.notice_ends_at ? String(b.notice_ends_at) : null;
    // community_posts 에 updated_at 자동 갱신 트리거가 없다 — CAS 토큰을 직접 전진시킨다.
    const patch: Record<string, unknown> = { ...COMMUNITY_POST_PIN_CLEAR_PATCH, updated_at: nowIso };
    if (!endsAt || Date.parse(endsAt) > Date.now()) patch.notice_ends_at = nowIso;
    if (alsoHide && b.status === "active") {
      patch.status = "hidden";
      patch.moderated_by = admin.userId;
      patch.moderated_at = nowIso;
      patch.moderation_reason = reason;
    }

    const { data: after, error } = await sb
      .from("community_posts")
      .update(patch)
      .eq("id", id)
      .eq("updated_at", String(b.updated_at))
      .select(COMMUNITY_NOTICE_LIST_SELECT)
      .maybeSingle();
    if (error) return internalErrorResponse("save_failed", "[/api/admin/community/notices/[postId] PATCH]", error);
    if (!after) {
      const { data: fresh } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
      return NextResponse.json({ ok: false, error: "conflict", post: fresh ?? null }, { status: 409 });
    }
    invalidateCommunityFeedTopCandidatesCache();
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: admin.userId,
      targetType: "community_post",
      targetId: id,
      action: "community_notice.end",
      reason,
      before: {
        status: b.status ?? null,
        notice_starts_at: b.notice_starts_at ?? null,
        notice_ends_at: b.notice_ends_at ?? null,
        pinned_at: b.pinned_at ?? null,
        pin_scope: b.pin_scope ?? null,
      },
      after: patch,
    });
    invalidateCommunityPostDetailSharedCache([id]);
    // C5 — 「공지 종료 + 글 숨기기」로 글을 숨겼으면 그 글의 열린 신고를 함께 닫는다 (게시글 숨기기와 같은 함수)
    const reports =
      patch.status === "hidden"
        ? await closeOpenReportsAfterPostRemoval(sb, req, { postId: id, action: "hide", actorId: admin.userId, reason })
        : null;
    return NextResponse.json({ ok: true, post: after, auditOk: audit.ok, ...(reports ?? {}) });
  }

  if (body.action === "start") {
    const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
    if (!expected) return NextResponse.json({ ok: false, error: "expected_updated_at_required" }, { status: 400 });
    const win = parseNoticeWindow(body.startsAt, body.endsAt);
    if (!win.ok) return NextResponse.json({ ok: false, error: win.error }, { status: 400 });
    const reason = normalizeCommunityAdminReason(body.reason);

    const { data: before } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
    if (!before) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    const b = before as unknown as Record<string, unknown>;
    if (!sameUpdatedAtInstant(b.updated_at, expected)) {
      return NextResponse.json({ ok: false, error: "conflict", post: before }, { status: 409 });
    }
    if (b.status !== "active") return NextResponse.json({ ok: false, error: "not_active" }, { status: 400 });
    const live = b.is_notice === true && (!b.notice_ends_at || Date.parse(String(b.notice_ends_at)) > Date.now());
    if (live) return NextResponse.json({ ok: false, error: "already_notice" }, { status: 400 });

    const patch = {
      is_notice: true,
      notice_starts_at: win.startsAt,
      notice_ends_at: win.endsAt,
      updated_at: new Date().toISOString(),
    };
    const { data: after, error } = await sb
      .from("community_posts")
      .update(patch)
      .eq("id", id)
      .eq("updated_at", String(b.updated_at))
      .select(COMMUNITY_NOTICE_LIST_SELECT)
      .maybeSingle();
    if (error) return internalErrorResponse("save_failed", "[/api/admin/community/notices/[postId] PATCH]", error);
    if (!after) {
      const { data: fresh } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
      return NextResponse.json({ ok: false, error: "conflict", post: fresh ?? null }, { status: 409 });
    }
    invalidateCommunityFeedTopCandidatesCache();
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: admin.userId,
      targetType: "community_post",
      targetId: id,
      action: "community_notice.start",
      reason,
      before: {
        is_notice: b.is_notice ?? null,
        notice_starts_at: b.notice_starts_at ?? null,
        notice_ends_at: b.notice_ends_at ?? null,
      },
      after: patch,
    });
    invalidateCommunityPostDetailSharedCache([id]);
    return NextResponse.json({ ok: true, post: after, auditOk: audit.ok });
  }

  // ── 고정 범위·마감 (C8) — 본문 저장 **전에** 같은 요청의 고정 변경을 검증한다(한도·범위·마감·활성·주제).
  //    실패면 아무것도 저장하지 않는다(반만 저장 방지 · 3단계 재감사 5). 저장은 화면이 읽은 버전 조건부.
  const pinParsed = parseCommunityPinChange(body.pin, "pin" in body);
  if (!pinParsed.ok) return NextResponse.json({ ok: false, error: pinParsed.error }, { status: 400 });
  const pinReq = pinParsed.pin;
  const EDIT_KEYS = ["title", "content", "contentBlocks", "topicId", "topicSlug", "images", "status", "isReported", "noticeStartsAt", "noticeEndsAt", "locationLguId", "isQuestion"];
  const hasEdit = EDIT_KEYS.some((k) => k in body);
  const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
  if (!expected) return NextResponse.json({ ok: false, error: "expected_updated_at_required" }, { status: 400 });
  if (!hasEdit && pinReq === undefined) return NextResponse.json({ ok: false, error: "no_updates" }, { status: 400 });

  const { data: cur } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
  if (!cur) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const c = cur as unknown as Record<string, unknown>;
  if (c.is_notice !== true) return NextResponse.json({ ok: false, error: "not_notice" }, { status: 400 });
  if (!sameUpdatedAtInstant(c.updated_at, expected)) {
    return NextResponse.json({ ok: false, error: "conflict", post: cur }, { status: 409 });
  }
  if (pinReq !== undefined) {
    const nextStatus = body.status === "active" || body.status === "hidden" || body.status === "deleted" ? body.status : undefined;
    const nextTopicId = typeof body.topicId === "string" && body.topicId.trim() ? body.topicId.trim() : undefined;
    const pre = await precheckCommunityPinChange(sb, {
      postId: id,
      cur: c as CommunityPinState,
      pin: pinReq,
      next: { status: nextStatus, ...(nextTopicId !== undefined ? { topicId: nextTopicId } : {}) },
    });
    if (!pre.ok) {
      return NextResponse.json({ ok: false, error: pre.error, ...(pre.limit != null ? { limit: pre.limit } : {}) }, { status: pre.status });
    }
  }

  // ── 수정 (게시글 PATCH 와 같은 규칙)
  const extraPatch: Record<string, unknown> = {};
  if ("noticeStartsAt" in body || "noticeEndsAt" in body) {
    const win = parseNoticeWindow(
      "noticeStartsAt" in body ? body.noticeStartsAt : c.notice_starts_at,
      "noticeEndsAt" in body ? body.noticeEndsAt : c.notice_ends_at
    );
    if (!win.ok) return NextResponse.json({ ok: false, error: win.error }, { status: 400 });
    if ("noticeStartsAt" in body) extraPatch.notice_starts_at = win.startsAt;
    if ("noticeEndsAt" in body) extraPatch.notice_ends_at = win.endsAt;
  }

  let resBody: Record<string, unknown> = { ok: true, post: cur };
  /** 고정 변경이 기대할 글 버전 — 본문을 저장했으면 그 저장이 남긴 버전 */
  let versionForPin = String(c.updated_at ?? expected);
  if (hasEdit) {
    const res = await applyCommunityPostAdminPatch(sb, req, {
      actorId: admin.userId,
      postId: id,
      body: body as CommunityPostAdminPatchBody,
      extraPatch,
      requireNotice: true,
      editReasonOptional: true,
    });
    if (res.status !== 200) return NextResponse.json(res.body, { status: res.status });
    resBody = res.body;
    const saved = res.body.post as { updated_at?: string | null } | undefined;
    if (saved?.updated_at) versionForPin = String(saved.updated_at);
    // C5 — 공지 화면에서 숨김·삭제해도 그 글의 열린 신고를 함께 닫는다
    if (body.status === "hidden" || body.status === "deleted") {
      Object.assign(
        resBody,
        await closeOpenReportsAfterPostRemoval(sb, req, {
          postId: id,
          action: body.status === "deleted" ? "delete" : "hide",
          actorId: admin.userId,
          reason: normalizeCommunityAdminReason(body.reason),
        })
      );
    }
    if (pinReq === undefined) return NextResponse.json(resBody, { status: 200 });
  }

  const pinResult = await applyCommunityPinChange(sb, req, {
    actorId: admin.userId,
    postId: id,
    pin: pinReq ?? null,
    reason: normalizeCommunityAdminReason(body.reason),
    expectedUpdatedAt: versionForPin,
  });
  const { data: fresh } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
  if (!hasEdit && !pinResult.ok) {
    // 고정만 바꾸는 요청 — 실패면 실패로 (저장된 것 없음)
    return NextResponse.json({ ok: false, error: pinResult.error, ...(pinResult.limit != null ? { limit: pinResult.limit } : {}), post: fresh ?? null }, { status: pinResult.status });
  }
  return NextResponse.json({ ...resBody, post: fresh ?? resBody.post ?? null, pin: pinResult });
}
