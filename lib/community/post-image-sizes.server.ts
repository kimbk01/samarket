import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "crypto";
import { COMMUNITY_POST_DETAIL_ALL_TAG, readPostDetailShared } from "@/lib/posts/post-detail-shared-cache.server";
import type { PostImageSizes } from "@/lib/community/post-image-sizes";

/**
 * 글 사진 크기 저장·조회 (마이그레이션 20271205140000_community_post_image_sizes.sql).
 * 저장 경로는 매번 새 uuid·덮어쓰기 없음 → 한 번 잰 크기는 바뀌지 않는다.
 */

/** 올리기 성공 직후 — 실패해도 올리기는 그대로(사진 자리만 예전처럼 4:3) */
export async function recordCommunityPostImageSize(
  sb: SupabaseClient,
  path: string,
  width: number | null | undefined,
  height: number | null | undefined
): Promise<void> {
  const w = Math.floor(Number(width ?? 0));
  const h = Math.floor(Number(height ?? 0));
  if (!path || !(w > 0) || !(h > 0)) return;
  try {
    const { error } = await sb
      .from("community_post_image_sizes")
      .upsert({ path, width: w, height: h }, { onConflict: "path", ignoreDuplicates: true });
    if (error) console.warn("[community post image size] save failed", { code: error.code });
  } catch (e) {
    /** 크기 저장 실패가 올리기 실패(이미 저장된 사진 고아)로 번지지 않게 */
    console.warn("[community post image size] save threw", e instanceof Error ? e.message : e);
  }
}

/** 글 상세 — 사진 크기 한 번에 (공유 캐시 · 같은 사진 묶음이면 다시 읽지 않음) */
export async function loadCommunityPostImageSizes(
  sb: SupabaseClient,
  postId: string,
  keys: readonly string[]
): Promise<PostImageSizes> {
  if (!keys.length) return {};
  const load = async (): Promise<PostImageSizes> => {
    const { data, error } = await sb.from("community_post_image_sizes").select("path, width, height").in("path", [...keys]);
    if (error) throw new Error(String(error.message ?? "community_post_image_sizes_read_failed"));
    const out: Record<string, readonly [number, number]> = {};
    for (const r of (data ?? []) as Array<{ path: string; width: number; height: number }>) {
      if (r.path && r.width > 0 && r.height > 0) out[r.path] = [r.width, r.height];
    }
    return out;
  };
  const shared = await readPostDetailShared(
    ["community-post-image-sizes:v1", postId, createHash("sha1").update(keys.join("|")).digest("hex")],
    [COMMUNITY_POST_DETAIL_ALL_TAG],
    load
  );
  if (shared) return shared;
  try {
    return await load();
  } catch {
    return {};
  }
}
