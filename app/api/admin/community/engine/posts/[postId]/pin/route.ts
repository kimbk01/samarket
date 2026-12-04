import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  COMMUNITY_POST_PIN_CLEAR_PATCH,
  parseCommunityPinScope,
  setCommunityPostPin,
} from "@/lib/admin/community-admin/community-post-pin";
import {
  applyCommunityPinChange,
  loadCommunityPinState,
  parseCommunityPinChange,
  precheckCommunityPinChange,
  type CommunityPinChange,
} from "@/lib/admin/community-admin/community-post-pin-change";
import { sameUpdatedAtInstant } from "@/lib/admin/community-admin/community-post-admin-patch";
import { notifyCommunityPostPinned } from "@/lib/notifications/notify-community-moderation";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PIN_ROW_SELECT =
  "id, user_id, origin_kind, status, topic_id, is_notice, pinned_at, pinned_until, pinned_by, pin_scope, pin_rank, pin_reason, updated_at";

type Ctx = { params: Promise<{ postId: string }> };

async function readJson(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const j = (await req.json()) as unknown;
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * POST /api/admin/community/engine/posts/:postId/pin
 * body: { scope: 'feed'|'topic', until?: ISO|null, rank?: number, reason: string }
 * → 200 { ok, limit, count, post } · 409 { error:'pin_limit', limit } · 409 not_active · 400 no_topic|invalid_until|reason_required
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;
  const { postId } = await ctx.params;
  const id = postId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  const body = await readJson(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const scope = parseCommunityPinScope(body.scope);
  if (!scope) return NextResponse.json({ ok: false, error: "invalid_scope" }, { status: 400 });
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  let until: string | null = null;
  if (typeof body.until === "string" && body.until.trim()) {
    const t = Date.parse(body.until);
    if (Number.isNaN(t)) return NextResponse.json({ ok: false, error: "invalid_until" }, { status: 400 });
    until = new Date(t).toISOString();
  }
  const rankRaw = Number(body.rank ?? 0);
  const rank = Number.isFinite(rankRaw) ? Math.max(0, Math.min(100, Math.floor(rankRaw))) : 0;

  const { data: before } = await sb.from("community_posts").select(PIN_ROW_SELECT).eq("id", id).maybeSingle();
  if (!before) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const res = await setCommunityPostPin(sb, { postId: id, actorId: admin.userId, scope, until, rank, reason });
  if (!res.ok) {
    return adminErrorResponse(res.error, res.httpStatus, undefined, {
      extra: res.limit != null ? { limit: res.limit } : undefined,
    });
  }

  const { data: after } = await sb.from("community_posts").select(PIN_ROW_SELECT).eq("id", id).maybeSingle();
  const b = before as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: admin.userId,
    targetType: "community_post",
    targetId: id,
    action: "community_post.pin",
    reason,
    before: {
      pinned_at: b.pinned_at ?? null,
      pinned_until: b.pinned_until ?? null,
      pin_scope: b.pin_scope ?? null,
      pin_rank: b.pin_rank ?? 0,
    },
    after: { scope, until, rank, limit: res.limit, count: res.count, pinned_at: a.pinned_at ?? null },
  });

  if (b.origin_kind !== "imported" && b.origin_kind !== "admin" && b.is_notice !== true) {
    try {
      await notifyCommunityPostPinned(sb, {
        userId: String(b.user_id ?? ""),
        postId: id,
        pinnedAt: String(a.pinned_at ?? new Date().toISOString()),
      });
    } catch (e) {
      console.error("[admin post pin] notify", e);
    }
  }

  invalidateCommunityPostDetailSharedCache([id]);
  return NextResponse.json({ ok: true, limit: res.limit, count: res.count, post: after ?? null, auditOk: audit.ok });
}

/**
 * DELETE /api/admin/community/engine/posts/:postId/pin
 * body: { reason?: string, expectedUpdatedAt?: string } → 200 { ok, post, unchanged? } · 409 { error:'stale', post }
 * `expectedUpdatedAt`(화면이 읽은 글 버전)이 오면 조건부 UPDATE 로 해제하고 버전을 전진시킨다 — 0행이면 409 `stale`
 * (정보 공유 설계 §4-5 E9). 안 보내는 화면(게시글 상세)은 기존 동작 그대로.
 */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;
  const { postId } = await ctx.params;
  const id = postId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  const body = (await readJson(req)) ?? {};
  const reason = normalizeCommunityAdminReason(body.reason);
  const expectedUpdatedAt =
    typeof body.expectedUpdatedAt === "string" && body.expectedUpdatedAt.trim() ? body.expectedUpdatedAt.trim() : null;

  const { data: before } = await sb.from("community_posts").select(PIN_ROW_SELECT).eq("id", id).maybeSingle();
  if (!before) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const b = before as Record<string, unknown>;
  invalidateCommunityPostDetailSharedCache([id]);
  if (!b.pinned_at && !expectedUpdatedAt) return NextResponse.json({ ok: true, post: before, unchanged: true });

  // 조건부 UPDATE — 화면 버전이 왔으면 그 버전일 때만 해제하고 버전을 전진시킨다 (community_posts 는 상태 변경 때만 트리거가 갱신).
  let q = sb
    .from("community_posts")
    .update(expectedUpdatedAt ? { ...COMMUNITY_POST_PIN_CLEAR_PATCH, updated_at: new Date().toISOString() } : { ...COMMUNITY_POST_PIN_CLEAR_PATCH })
    .eq("id", id)
    .not("pinned_at", "is", null);
  if (expectedUpdatedAt) q = q.eq("updated_at", expectedUpdatedAt);
  const { data: after, error } = await q.select(PIN_ROW_SELECT).maybeSingle();
  if (error) return internalErrorResponse("save_failed", "[/api/admin/community/engine/posts/[postId]/pin DELETE]", error);
  if (!after) {
    const { data: fresh } = await sb.from("community_posts").select(PIN_ROW_SELECT).eq("id", id).maybeSingle();
    invalidateCommunityPostDetailSharedCache([id]);
    if (expectedUpdatedAt) return NextResponse.json({ ok: false, error: "stale", post: fresh ?? null }, { status: 409 });
    return NextResponse.json({ ok: true, post: fresh ?? null, unchanged: true });
  }

  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: admin.userId,
    targetType: "community_post",
    targetId: id,
    action: "community_post.unpin",
    reason,
    before: {
      pinned_at: b.pinned_at ?? null,
      pinned_until: b.pinned_until ?? null,
      pinned_by: b.pinned_by ?? null,
      pin_scope: b.pin_scope ?? null,
      pin_rank: b.pin_rank ?? 0,
      pin_reason: b.pin_reason ?? null,
    },
    after: { ...COMMUNITY_POST_PIN_CLEAR_PATCH },
  });

  invalidateCommunityPostDetailSharedCache([id]);
  return NextResponse.json({ ok: true, post: after, auditOk: audit.ok });
}

/**
 * PATCH /api/admin/community/engine/posts/:postId/pin — 이미 고정된 글의 고정 범위·마감 수정 (게시글 상세 「고정 수정」 L1 ·
 * 정보 공유 설계 §5-3 S3 · 3단계 재감사 13). 공지 편집기의 고정 변경과 **같은 함수**(`precheckCommunityPinChange` →
 * `applyCommunityPinChange`): 한도·범위·마감·활성·주제 검증, 화면이 읽은 글 버전일 때만 저장, 같은 범위면 순서 유지.
 * body: { scope: 'feed'|'topic', until?: ISO|null, expectedUpdatedAt: string, reason?: string }
 * → 200 { ok, post, unchanged? } · 400 not_pinned|invalid_scope|invalid_until|no_topic · 409 stale|pin_limit|not_active
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;
  const { postId } = await ctx.params;
  const id = postId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  const body = await readJson(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const parsed = parseCommunityPinChange({ scope: body.scope, until: body.until }, true);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const pin = parsed.pin as Exclude<CommunityPinChange, null>;
  const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
  if (!expected) return NextResponse.json({ ok: false, error: "expected_updated_at_required" }, { status: 400 });
  const reason = normalizeCommunityAdminReason(body.reason);

  const cur = await loadCommunityPinState(sb, id);
  if (!cur) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!sameUpdatedAtInstant(cur.updated_at, expected)) {
    const { data: fresh } = await sb.from("community_posts").select(PIN_ROW_SELECT).eq("id", id).maybeSingle();
    return NextResponse.json({ ok: false, error: "stale", post: fresh ?? null }, { status: 409 });
  }
  const pinnedNow = Boolean(cur.pinned_at) && (!cur.pinned_until || Date.parse(String(cur.pinned_until)) > Date.now());
  if (!pinnedNow) return NextResponse.json({ ok: false, error: "not_pinned" }, { status: 400 });

  const pre = await precheckCommunityPinChange(sb, { postId: id, cur, pin });
  if (!pre.ok) {
    return NextResponse.json({ ok: false, error: pre.error, ...(pre.limit != null ? { limit: pre.limit } : {}) }, { status: pre.status });
  }
  if (pre.unchanged) return NextResponse.json({ ok: true, unchanged: true, post: cur });

  const r = await applyCommunityPinChange(sb, req, { actorId: admin.userId, postId: id, pin, reason, expectedUpdatedAt: expected });
  const { data: after } = await sb.from("community_posts").select(PIN_ROW_SELECT).eq("id", id).maybeSingle();
  if (!r.ok) {
    return NextResponse.json({ ok: false, error: r.error, ...(r.limit != null ? { limit: r.limit } : {}), post: after ?? null }, { status: r.status });
  }
  invalidateCommunityPostDetailSharedCache([id]);
  return NextResponse.json({ ok: true, post: after ?? null, limit: r.limit, count: r.count });
}
