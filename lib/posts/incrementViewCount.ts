"use client";

/**
 * 상세 조회 시 조회수 증가 (비동기, 실패해도 무시)
 * - `POST /api/posts/[postId]/increment-view` (service_role UPDATE)
 */
export type PostViewCounts = { view_count?: number; favorite_count?: number };

/** 응답(200)에 지금 조회수·관심 수가 오면 돌려준다 — 상세 첫 화면 숫자를 맞추는 데 쓴다 */
export async function incrementPostViewCount(postId: string): Promise<PostViewCounts | null> {
  const id = postId?.trim();
  if (!id || typeof window === "undefined") return null;

  try {
    const res = await fetch(`/api/posts/${encodeURIComponent(id)}/increment-view`, {
      method: "POST",
      credentials: "include",
    });
    if (res.status !== 200) return null;
    const body = (await res.json()) as PostViewCounts | null;
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}
