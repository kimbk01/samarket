import { POSTS_TABLE_WRITE } from "@/lib/posts/posts-db-tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/posts/[postId]/increment-view
 * 거래·통합 posts 조회수 +1 — service_role (클라이언트는 posts 직접 UPDATE 불가).
 * 실패해도 상세 UX는 유지 — 204 no-op.
 * 글쓴이 본인이 연 것은 세지 않는다(2026-10-28 실기: 판매자가 자기 글을 열 때마다 「조회」·판매 성과가 올라감).
 */
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { getOptionalAuthenticatedUserId } from "@/lib/auth/api-session";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const { postId } = await params;
  const id = typeof postId === "string" ? postId.trim() : "";
  if (!id || !UUID_RE.test(id)) {
    return new NextResponse(null, { status: 204 });
  }

  try {
    const sb = getSupabaseServer();
    const sbAny = sb as import("@supabase/supabase-js").SupabaseClient;

    const { data: row, error: readErr } = await sbAny
      .from(POSTS_TABLE_WRITE)
      .select("view_count, favorite_count, user_id")
      .eq("id", id)
      .maybeSingle();

    if (readErr || !row) {
      return new NextResponse(null, { status: 204 });
    }
    const viewerId = await getOptionalAuthenticatedUserId().catch(() => null);
    const favoriteCount = Number((row as { favorite_count?: number | null }).favorite_count ?? 0) | 0;
    /** 상세 첫 화면 글 행은 공유 캐시(최대 60초) — 지금 숫자를 응답으로 돌려준다(추가 조회 없음 · 설계 2026-12-01 §6) */
    if (viewerId && String((row as { user_id?: string | null }).user_id ?? "") === viewerId) {
      return NextResponse.json({ view_count: ((row as { view_count?: number | null }).view_count ?? 0) | 0, favorite_count: favoriteCount });
    }

    const next = ((row as { view_count?: number | null }).view_count ?? 0) | 0;
    /**
     * T3 1단계 (Owner 「T3 1단계 승인」 2026-11-09): 조회수만 바꾸고 `updated_at` 은 건드리지 않는다.
     * 조회가 글 수정 시각을 바꾸면 판매완료 노출 기간(`sold_at` 없을 때 `updated_at` 대체,
     * services/trade/trade-related.service.ts:52-54) 이 늘고, 상세 화면 동기화가 다시 돈다.
     * 원자적 증가·집계 규칙은 2단계(DB 함수, 별도 승인).
     */
    const { error: updErr } = await sbAny
      .from(POSTS_TABLE_WRITE)
      .update({ view_count: next + 1 })
      .eq("id", id);

    if (updErr) {
      return new NextResponse(null, { status: 204 });
    }

    return NextResponse.json({ view_count: next + 1, favorite_count: favoriteCount });
  } catch {
    return new NextResponse(null, { status: 204 });
  }
}
