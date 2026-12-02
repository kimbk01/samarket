import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 정보 공유 알림 「이 글 작성자」 (설계 §5-3 S12 · 시안 §4-9) — 받는 사람은 서버가 글에서 정한다.
 * 저장은 기존 `selected_users` + 작성자 1명 (새 대상 종류·DB 변경 없음).
 * 정보 공유 글(`community_posts`)이고, 삭제되지 않았고, 회원이 쓴 글(origin_kind member)이어야 한다.
 */
export type CommunityPostAuthorTarget =
  | { ok: true; userId: string; postId: string; title: string }
  | { ok: false; status: number; error: "author_post_not_found" | "author_post_no_member_author" | "author_post_lookup_failed" };

export async function resolveCommunityPostAuthorTarget(
  svc: SupabaseClient,
  postIdRaw: unknown
): Promise<CommunityPostAuthorTarget> {
  const postId = typeof postIdRaw === "string" ? postIdRaw.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(postId)) return { ok: false, status: 400, error: "author_post_not_found" };
  const { data, error } = await svc
    .from("community_posts")
    .select("id, user_id, origin_kind, status, title")
    .eq("id", postId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: "author_post_lookup_failed" };
  const row = (data ?? null) as { id?: string; user_id?: string | null; origin_kind?: string | null; status?: string | null; title?: string | null } | null;
  if (!row?.id || row.status === "deleted") return { ok: false, status: 404, error: "author_post_not_found" };
  const userId = typeof row.user_id === "string" ? row.user_id.trim() : "";
  if (!userId || (row.origin_kind ?? "member") !== "member") {
    return { ok: false, status: 400, error: "author_post_no_member_author" };
  }
  return { ok: true, userId, postId: row.id, title: String(row.title ?? "") };
}
