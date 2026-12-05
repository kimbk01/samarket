/**
 * 정보 공유 게시글 조회수·공감 「더하기」 (docs/audit/info-share-read-audit-2026-12-05.md §8 · Owner 2026-12-05).
 *
 * Owner 지시: 숫자를 직접 정하지 않는다 — 글을 골라 랜덤(또는 같은 수)으로 **기존 수에 더한다**.
 * 실제 조회·공감(view_count·like_count)은 그대로 계속 오르고, 더한 수는 *_added 에 따로 쌓인다(앱 표시 = 실제 + 더함).
 * 빼기는 더한 수 안에서만(실제 수 아래로 안 내려감) — DB 함수가 강제.
 *
 * POST { items: [{ post_id, view_delta, like_delta }], reason } — 화면 미리보기 숫자 그대로 한 트랜잭션 적용
 *   → { ok, items: [{ post_id, view_delta, like_delta, display_view_count, display_like_count }] }
 * GET ?postId= — 그 글의 더한 기록(최근 50건)
 */
import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import {
  COMMUNITY_POST_COUNT_ADD_MAX_DELTA,
  COMMUNITY_POST_COUNT_ADD_MAX_ITEMS,
} from "@/lib/admin/community-admin/community-post-count-add";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function intOrZero(v: unknown): number | null {
  if (v === undefined || v === null) return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || Math.abs(n) > COMMUNITY_POST_COUNT_ADD_MAX_DELTA) return null;
  return n;
}

export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb, userId: actorId } = admin;

  const body = (await req.json().catch(() => null)) as { items?: unknown; reason?: unknown } | null;
  const reason = normalizeCommunityAdminReason(body?.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  if (!Array.isArray(body?.items) || body!.items.length === 0) {
    return NextResponse.json({ ok: false, error: "items_required" }, { status: 400 });
  }
  if (body!.items.length > COMMUNITY_POST_COUNT_ADD_MAX_ITEMS) {
    return NextResponse.json({ ok: false, error: "too_many", max: COMMUNITY_POST_COUNT_ADD_MAX_ITEMS }, { status: 400 });
  }
  const items: Array<{ post_id: string; view_delta: number; like_delta: number }> = [];
  const seen = new Set<string>();
  for (const raw of body!.items as unknown[]) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const id = typeof r.post_id === "string" ? r.post_id.trim() : "";
    const vd = intOrZero(r.view_delta);
    const ld = intOrZero(r.like_delta);
    if (!UUID_RE.test(id) || vd === null || ld === null || seen.has(id)) {
      return NextResponse.json({ ok: false, error: "invalid_items" }, { status: 400 });
    }
    seen.add(id);
    items.push({ post_id: id, view_delta: vd, like_delta: ld });
  }

  const { data, error } = await sb.rpc("admin_add_community_post_counts", {
    p_actor_id: actorId,
    p_items: items,
    p_reason: reason,
  });
  if (error) {
    const msg = String(error.message ?? "");
    if (msg.includes("post_not_found")) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    if (msg.includes("admin_add_community_post_counts") || msg.includes("view_count_added")) {
      return NextResponse.json({ ok: false, error: "migration_required" }, { status: 503 });
    }
    console.error("[admin community counts add]", msg);
    return NextResponse.json({ ok: false, error: "update_failed" }, { status: 500 });
  }

  invalidateCommunityPostDetailSharedCache(items.map((i) => i.post_id));
  invalidateCommunityFeedTopCandidatesCache();
  const out = (data ?? {}) as { items?: unknown };
  return NextResponse.json({ ok: true, items: Array.isArray(out.items) ? out.items : [] });
}

export async function GET(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const postId = req.nextUrl.searchParams.get("postId")?.trim() ?? "";
  if (!UUID_RE.test(postId)) return NextResponse.json({ ok: false, error: "invalid_post_id" }, { status: 400 });
  const { data, error } = await admin.sb
    .from("community_post_count_adjustments")
    .select("id, actor_id, view_delta, like_delta, view_added_after, like_added_after, reason, created_at")
    .eq("post_id", postId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return NextResponse.json({ ok: true, items: [], migration_required: true });
  const rows = (data ?? []) as Array<{ actor_id: string | null }>;
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: profs } = await admin.sb.from("profiles").select("id, nickname").in("id", actorIds);
    for (const p of (profs ?? []) as Array<{ id: string; nickname: string | null }>) names.set(p.id, p.nickname ?? "");
  }
  return NextResponse.json({
    ok: true,
    items: rows.map((r) => ({ ...r, actor_name: r.actor_id ? names.get(r.actor_id) ?? "" : "" })),
  });
}
