import type { SupabaseClient } from "@supabase/supabase-js";
import { getPhilifeNeighborhoodSectionSlugServer } from "@/lib/community-feed/philife-neighborhood-section";
import { isPhilifeNeighborhoodWriteEligibleRow } from "@/lib/neighborhood/philife-topic-slug-rules";

/**
 * 동네 일반 글 — `community_topics` SSOT + `buildPhilifeWriteTopicOptionsFromTopics`.
 * Requires is_active + is_visible; excludes sort-slot rows only.
 * `allowQuestion` = 주제 「질문 허용」(`community_topics.allow_question`) — 앱 글쓰기의 질문 글 판정 단일 기준
 * (정보 공유 6단계 F1 · 예전 slug `question` 비교 대체).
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
