import type { CommunityTopicDTO } from "@/lib/community-feed/types";

/**
 * 「전체」 탭 숨김 주제 거름 (정보 공유 6단계 F5 · 설계 §4-6 F5).
 * 주제를 숨기거나 사용 중지하면 그 주제 칩은 사라지지만 「전체」 목록에는 글이 계속 나왔다.
 *
 * - 거를 slug = 숨김·사용 중지 주제 slug − 지금 앱에 보이는 주제 slug (다른 섹션의 같은 slug 가 숨겨져도 보이는 주제는 거르지 않는다)
 * - 주제 없는 글(`topic_slug` 비어 있음)은 거르지 않는다 — 지금처럼 보인다
 * 순수 함수 — 피드 조회·시험 공용.
 */
export function buildHiddenTopicSlugSet(
  hiddenSlugs: readonly string[],
  visibleTopics: readonly Pick<CommunityTopicDTO, "slug">[]
): Set<string> {
  const visible = new Set(visibleTopics.map((t) => String(t.slug ?? "").trim().toLowerCase()).filter(Boolean));
  const out = new Set<string>();
  for (const raw of hiddenSlugs) {
    const s = String(raw ?? "").trim().toLowerCase();
    if (s && !visible.has(s)) out.add(s);
  }
  return out;
}

export function isFeedRowInHiddenTopic(row: { topic_slug?: unknown }, hidden: ReadonlySet<string>): boolean {
  if (hidden.size === 0) return false;
  const s = typeof row.topic_slug === "string" ? row.topic_slug.trim().toLowerCase() : "";
  return Boolean(s) && hidden.has(s);
}
