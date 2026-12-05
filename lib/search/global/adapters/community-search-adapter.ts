import { buildPhilifeNeighborhoodFeedClientUrl } from "@/lib/philife/neighborhood-feed-client-url";
import { sanitizeCommunityKeywordQuery, communityPostTextMatchesKeyword } from "@/lib/community-feed/hashtag-discovery";
import { isSearchableGlobalQuery } from "@/lib/search/global/semantics/is-searchable-query";
/**
 * 전체 검색 라운지 결과 = 동네 피드 API(`/api/philife/neighborhood-feed`) 응답 그대로 → 타입도 동네 피드 글(C23).
 * 예전 `CommunityFeedPostDTO`(섹션 피드 모양)로 적어 두어 검색 카드가 없는 열(`region_label`·`topic_name`)을 읽었다.
 */
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";

export type CommunitySearchAdapterResult =
  | { ok: true; posts: NeighborhoodFeedPostDTO[] }
  | { ok: false };

export async function searchCommunityForGlobal(
  q: string,
  signal: AbortSignal
): Promise<CommunitySearchAdapterResult> {
  const keyword = sanitizeCommunityKeywordQuery(q);
  if (!keyword || !isSearchableGlobalQuery(keyword)) return { ok: true, posts: [] };
  try {
    const url = buildPhilifeNeighborhoodFeedClientUrl({
      globalFeed: true,
      q: keyword,
      limit: 10,
      sort: "latest",
    });
    const res = await fetch(url, { cache: "no-store", credentials: "include", signal });
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as { ok?: boolean; posts?: NeighborhoodFeedPostDTO[] };
    if (json.ok === false) return { ok: false };
    const posts = Array.isArray(json.posts) ? json.posts : [];
    return {
      ok: true,
      posts: posts.filter((post) => communityPostTextMatchesKeyword(post, keyword)),
    };
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    return { ok: false };
  }
}
