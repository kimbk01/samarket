import type { SupabaseClient } from "@supabase/supabase-js";
import { getPhilifeNeighborhoodSectionSlugServer } from "@/lib/community-feed/philife-neighborhood-section";
import { isPhilifeNeighborhoodWriteEligibleRow } from "@/lib/neighborhood/philife-topic-slug-rules";

/**
 * 동네 일반 글 — `community_topics` SSOT + `buildPhilifeWriteTopicOptionsFromTopics`.
 * Requires is_active + is_visible; excludes sort-slot rows only.
 * `allowQuestion` = 주제 「질문 허용」(`community_topics.allow_question`) — 정보 공유 6단계 F1 · 예전 slug `question` 비교 대체.
 * 뜻은 경로마다 다르다 (재감사 2026-12-03 결정):
 *  - 앱 글쓰기·글 수정(주제 변경) = 「이 주제 글은 질문 글」 — 앱에는 글마다 켜고 끄는 칸이 없어 켜진 주제의 글은 모두 질문 글.
 *  - 어드민 글 쓰기·수정 = 「질문으로 표시 허용」 — 켜진 주제일 때만 관리자가 글마다 켜고 끌 수 있다
 *    (`community-admin-post-create.ts`·`community-post-admin-patch.ts`).
 */
export async function resolveTopicForNeighborhoodCategory(
  sb: SupabaseClient<any>,
  categorySlug: string,
  opts?: { sectionId?: string }
): Promise<{ topicId: string; topicSlug: string; allowQuestion: boolean } | null> {
  const slug = String(categorySlug ?? "")
    .trim()
    .toLowerCase();
  if (!slug) return null;

  let sid = opts?.sectionId?.trim();
  if (!sid) {
    const sectionSlug = await getPhilifeNeighborhoodSectionSlugServer(sb);
    const { data: sec } = await sb
      .from("community_sections")
      .select("id")
      .eq("slug", sectionSlug)
      .eq("is_active", true)
      .maybeSingle();
    sid = (sec as { id?: string } | null)?.id;
  }
  if (!sid) return null;

  const { data: topic } = await sb
    .from("community_topics")
    .select("id, slug, is_feed_sort, allow_question")
    .eq("section_id", sid)
    .eq("slug", slug)
    .eq("is_active", true)
    .eq("is_visible", true)
    .maybeSingle();
  const t = topic as {
    id?: string;
    slug?: string;
    is_feed_sort?: boolean;
    allow_question?: boolean | null;
  } | null;
  if (!t?.id) return null;
  const fs = Boolean(t.is_feed_sort);
  if (!isPhilifeNeighborhoodWriteEligibleRow(fs, t.slug ?? slug)) return null;
  return { topicId: String(t.id), topicSlug: String(t.slug ?? slug), allowQuestion: t.allow_question === true };
}
