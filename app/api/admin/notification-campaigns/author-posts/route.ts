import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { escapeAdminIlike } from "@/lib/admin/pagination/parse-admin-list-page";
import { resolveCommunityPostAuthorTarget } from "@/lib/admin/notification-campaigns/campaign-post-author.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PostOut = { id: string; title: string; user_id: string; origin_kind: "member"; author_label: string | null };

async function authorLabels(
  svc: NonNullable<ReturnType<typeof tryCreateSupabaseServiceClient>>,
  userIds: string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (userIds.length === 0) return out;
  const { data } = await svc.from("profiles").select("id, nickname, username").in("id", userIds);
  for (const p of (data ?? []) as { id: string; nickname?: string | null; username?: string | null }[]) {
    const label = String(p.nickname ?? "").trim() || String(p.username ?? "").trim();
    if (label) out.set(p.id, label);
  }
  return out;
}

/**
 * GET /api/admin/notification-campaigns/author-posts — 알림 「이 글 작성자」 글 고르기 전용 조회 (정보 공유 5단계 D7 정리).
 * 알림 작성 화면(조회 = 활성 관리자 전원)과 같은 가드. 예전에는 게시글 운영 API(정보 공유 content 키)를 불러
 * 알림 화면은 열리는데 글 검색만 403 이 났다(메뉴 leaf API 가드 계약).
 * - `?postId=` → 그 글이 회원 글이면 `{ post }` (보낼 때 서버가 같은 함수로 받는 사람을 다시 정한다)
 * - `?q=&limit=` → 삭제 안 된 회원 글 최근순(최대 20) `{ posts }` — 제목만 돌려준다(본문 없음)
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const svc = tryCreateSupabaseServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });

  const sp = req.nextUrl.searchParams;
  const postId = sp.get("postId")?.trim() ?? "";
  if (postId) {
    const r = await resolveCommunityPostAuthorTarget(svc, postId);
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
    const labels = await authorLabels(svc, [r.userId]);
    const post: PostOut = {
      id: r.postId,
      title: r.title,
      user_id: r.userId,
      origin_kind: "member",
      author_label: labels.get(r.userId) ?? null,
    };
    return NextResponse.json({ ok: true, post });
  }

  const limit = Math.min(Math.max(parseInt(sp.get("limit") ?? "10", 10) || 10, 1), 20);
  const q = (sp.get("q") ?? "").trim().slice(0, 100);
  let query = svc
    .from("community_posts")
    .select("id, title, user_id")
    .eq("origin_kind", "member")
    .neq("status", "deleted")
    .not("user_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (q) query = query.ilike("title", `%${escapeAdminIlike(q)}%`);
  const { data, error } = await query;
  if (error) return NextResponse.json({ ok: false, error: "author_post_lookup_failed" }, { status: 500 });
  const rows = ((data ?? []) as { id: string; title?: string | null; user_id?: string | null }[]).filter(
    (r) => typeof r.user_id === "string" && r.user_id
  );
  const labels = await authorLabels(svc, [...new Set(rows.map((r) => r.user_id as string))]);
  const posts: PostOut[] = rows.map((r) => ({
    id: r.id,
    title: String(r.title ?? ""),
    user_id: r.user_id as string,
    origin_kind: "member",
    author_label: labels.get(r.user_id as string) ?? null,
  }));
  return NextResponse.json({ ok: true, posts });
}
