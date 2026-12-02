import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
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
import {
  COMMUNITY_POST_PIN_CLEAR_PATCH,
  parseCommunityPinScope,
  setCommunityPostPin,
} from "@/lib/admin/community-admin/community-post-pin";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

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
 *   + pin?: { scope:'feed'|'topic', until?: ISO|null } | null — 고정 범위·마감 변경 / 새로 고정 / 해제 (C8, 고정 DB 함수 그대로 · 순서 유지)
 * → 200 { ok, post, pin? } · 409 { error:'conflict', post } · 400 not_notice …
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
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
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
    return NextResponse.json({ ok: true, post: after, auditOk: audit.ok });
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
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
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

  // ── 고정 범위·마감 (C8) — 같은 요청의 본문 수정 뒤에 고정 DB 함수(한도 검사) 그대로
  let pinReq: { scope: "feed" | "topic"; until: string | null } | null | undefined;
  if ("pin" in body) {
    if (body.pin === null) pinReq = null;
    else if (body.pin && typeof body.pin === "object") {
      const pin = body.pin as Record<string, unknown>;
      const scope = parseCommunityPinScope(pin.scope);
      if (!scope) return NextResponse.json({ ok: false, error: "invalid_scope" }, { status: 400 });
      let until: string | null = null;
      if (typeof pin.until === "string" && pin.until.trim()) {
        const t = Date.parse(pin.until);
        if (Number.isNaN(t)) return NextResponse.json({ ok: false, error: "invalid_until" }, { status: 400 });
        until = new Date(t).toISOString();
      }
      pinReq = { scope, until };
    } else return NextResponse.json({ ok: false, error: "invalid_pin" }, { status: 400 });
  }
  const EDIT_KEYS = ["title", "content", "contentBlocks", "topicId", "topicSlug", "images", "status", "isReported", "noticeStartsAt", "noticeEndsAt"];
  const hasEdit = EDIT_KEYS.some((k) => k in body);

  // ── 수정 (게시글 PATCH 와 같은 규칙)
  const extraPatch: Record<string, unknown> = {};
  if ("noticeStartsAt" in body || "noticeEndsAt" in body) {
    const { data: cur } = await sb
      .from("community_posts")
      .select("notice_starts_at, notice_ends_at")
      .eq("id", id)
      .maybeSingle();
    const c = (cur ?? {}) as { notice_starts_at?: string | null; notice_ends_at?: string | null };
    const win = parseNoticeWindow(
      "noticeStartsAt" in body ? body.noticeStartsAt : c.notice_starts_at,
      "noticeEndsAt" in body ? body.noticeEndsAt : c.notice_ends_at
    );
    if (!win.ok) return NextResponse.json({ ok: false, error: win.error }, { status: 400 });
    if ("noticeStartsAt" in body) extraPatch.notice_starts_at = win.startsAt;
    if ("noticeEndsAt" in body) extraPatch.notice_ends_at = win.endsAt;
  }

  let resBody: Record<string, unknown>;
  if (hasEdit) {
    const res = await applyCommunityPostAdminPatch(sb, req, {
      actorId: admin.userId,
      postId: id,
      body: body as CommunityPostAdminPatchBody,
      extraPatch,
      requireNotice: true,
      editReasonOptional: true,
    });
    if (res.status !== 200 || pinReq === undefined) return NextResponse.json(res.body, { status: res.status });
    resBody = res.body;
  } else {
    if (pinReq === undefined) return NextResponse.json({ ok: false, error: "no_updates" }, { status: 400 });
    // 고정만 바꿀 때도 화면이 읽은 버전으로 CAS 확인 (다른 관리자 선처리 → 409)
    const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
    if (!expected) return NextResponse.json({ ok: false, error: "expected_updated_at_required" }, { status: 400 });
    const { data: cur } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
    if (!cur) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    const c = cur as unknown as Record<string, unknown>;
    if (c.is_notice !== true) return NextResponse.json({ ok: false, error: "not_notice" }, { status: 400 });
    if (!sameUpdatedAtInstant(c.updated_at, expected)) {
      return NextResponse.json({ ok: false, error: "conflict", post: cur }, { status: 409 });
    }
    resBody = { ok: true, post: cur };
  }

  const pinResult = await applyNoticePinChange(sb, req, { actorId: admin.userId, postId: id, pin: pinReq, reason: normalizeCommunityAdminReason(body.reason) });
  const { data: fresh } = await sb.from("community_posts").select(COMMUNITY_NOTICE_LIST_SELECT).eq("id", id).maybeSingle();
  return NextResponse.json({ ...resBody, post: fresh ?? resBody.post ?? null, pin: pinResult });
}

/** 공지 고정 변경 — 새로 고정·범위/마감 변경은 고정 DB 함수(한도 검사 · 지금 순서 유지), null 은 해제 */
async function applyNoticePinChange(
  sb: SupabaseClient,
  req: NextRequest,
  input: { actorId: string; postId: string; pin: { scope: "feed" | "topic"; until: string | null } | null; reason: string | null }
): Promise<Record<string, unknown>> {
  const { data: cur } = await sb
    .from("community_posts")
    .select("pinned_at, pinned_until, pin_scope, pin_rank, pin_reason")
    .eq("id", input.postId)
    .maybeSingle();
  const c = (cur ?? {}) as Record<string, unknown>;
  if (input.pin === null) {
    if (!c.pinned_at) return { ok: true, unchanged: true };
    const { error } = await sb.from("community_posts").update({ ...COMMUNITY_POST_PIN_CLEAR_PATCH }).eq("id", input.postId);
    if (error) return { ok: false, error: "unpin_failed" };
    invalidateCommunityFeedTopCandidatesCache();
    invalidateCommunityPostDetailSharedCache([input.postId]);
    await appendCommunityAdminAudit(sb, req, {
      actorId: input.actorId,
      targetType: "community_post",
      targetId: input.postId,
      action: "community_post.unpin",
      reason: input.reason,
      before: { pinned_at: c.pinned_at ?? null, pinned_until: c.pinned_until ?? null, pin_scope: c.pin_scope ?? null, pin_rank: c.pin_rank ?? 0 },
      after: { ...COMMUNITY_POST_PIN_CLEAR_PATCH },
    });
    return { ok: true };
  }
  const pinnedNow = Boolean(c.pinned_at) && (!c.pinned_until || Date.parse(String(c.pinned_until)) > Date.now());
  const sameUntil =
    c.pinned_until == null || input.pin.until == null
      ? (c.pinned_until ?? null) === input.pin.until
      : Date.parse(String(c.pinned_until)) === Date.parse(input.pin.until);
  if (pinnedNow && c.pin_scope === input.pin.scope && sameUntil) {
    return { ok: true, unchanged: true };
  }
  const rank = pinnedNow && c.pin_scope === input.pin.scope ? Number(c.pin_rank ?? 0) || 0 : 0;
  const r = await setCommunityPostPin(sb, {
    postId: input.postId,
    actorId: input.actorId,
    scope: input.pin.scope,
    until: input.pin.until,
    rank,
    reason: input.reason ?? String(c.pin_reason ?? ""),
  });
  if (!r.ok) return { ok: false, error: r.error, ...(r.limit != null ? { limit: r.limit } : {}) };
  await appendCommunityAdminAudit(sb, req, {
    actorId: input.actorId,
    targetType: "community_post",
    targetId: input.postId,
    action: "community_post.pin",
    reason: input.reason,
    before: { pinned_at: c.pinned_at ?? null, pinned_until: c.pinned_until ?? null, pin_scope: c.pin_scope ?? null, pin_rank: c.pin_rank ?? 0 },
    after: { scope: input.pin.scope, until: input.pin.until, rank, limit: r.limit, count: r.count },
  });
  return { ok: true, limit: r.limit, count: r.count };
}
