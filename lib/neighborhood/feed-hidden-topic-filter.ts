import type { CommunityTopicDTO } from "@/lib/community-feed/types";
import { NEIGHBORHOOD_CATEGORY_SLUGS } from "@/lib/neighborhood/categories";

const LEGACY_CATEGORY_SLUGS: ReadonlySet<string> = new Set(NEIGHBORHOOD_CATEGORY_SLUGS);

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

/**
 * 「전체」 탭 보이는 주제 기준 (2026-12-03 실기 결함 — 숨김 주제를 다시 보이게 한 뒤 글 배지가 「golf」 slug 로 나옴).
 * 숨김 slug 목록과 보이는 주제 목록은 캐시가 따로라(서버 인스턴스 메모리 45초 · 공유 캐시 5분) 잠시 서로 다를 수 있다.
 * 글 배지 이름·주제 칩은 보이는 주제 목록으로 만든다 → 「전체」 목록도 같은 목록에 있는 주제의 글만 보여
 * 이름 없는(slug 그대로) 배지 글이 나오지 않게 한다. 목록이 비면(조회 실패) null — 이 기준은 쓰지 않는다.
 */
export function buildVisibleTopicSlugSet(
  topics: readonly Pick<CommunityTopicDTO, "slug" | "is_visible">[]
): Set<string> | null {
  const out = new Set<string>();
  for (const t of topics) {
    if (!t.is_visible) continue;
    const s = String(t.slug ?? "").trim().toLowerCase();
    if (s) out.add(s);
  }
  return out.size > 0 ? out : null;
}

/**
 * 주제가 있는 글인데 보이는 주제 목록에 없으면 true.
 * 거르지 않는 것: 주제 없는 글 · 옛 분류 slug(질문·공지 등 — 배지 이름을 따로 가진다).
 * 상단 공지·고정 후보에는 쓰지 않는다(queries.ts — 일반 목록 줄만).
 */
export function isFeedRowOutsideVisibleTopics(
  row: { topic_slug?: unknown },
  visible: ReadonlySet<string> | null
): boolean {
  if (!visible) return false;
  const s = typeof row.topic_slug === "string" ? row.topic_slug.trim().toLowerCase() : "";
  return Boolean(s) && !visible.has(s) && !LEGACY_CATEGORY_SLUGS.has(s);
}
