import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { buildCommunityPostSearchCanonicalUrl, buildCommunityPostSearchTitle } from "@/lib/seo/seo-post-search";
import type { Metadata } from "next";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import {
  buildCommunityPostExcerpt,
  resolveCommunityPostShareOgImageUrl,
} from "./community-share-payload";
import { buildCommunityPostCanonicalUrl, resolveCommunityShareSiteOrigin } from "./community-share-url";
import { communityAuthorDisplayName } from "@/lib/community/community-author-display";

export function buildCommunityPostPageMetadata(post: NeighborhoodFeedPostDTO): Metadata {
  const origin = resolveCommunityShareSiteOrigin();
  const title = post.title.trim() || post.category_label || "DIBAY";
  const description =
    buildCommunityPostExcerpt(post, 160) ||
    `${communityAuthorDisplayName(post.author_name, "")} · DIBAY`;
  const url = buildCommunityPostCanonicalUrl(post.id);
  const images = [resolveCommunityPostShareOgImageUrl(post, origin)];

  return {
    /** 검색 결과 제목만 꼬리말 (구글 상위 노출 1단계 · Owner 2026-12-03) — 링크 미리보기(OG) 제목은 글 제목 그대로 */
    title: buildCommunityPostSearchTitle(title),
    description,
    openGraph: {
      title,
      description,
      url,
      type: "article",
      images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images,
    },
    /**
     * 검색 정규 주소 = UTM 없는 글 주소 (구글 상위 노출 1단계 · 독립 감사 2026-12-03) — 사이트맵 주소와 같아야 색인된다.
     * 공유 링크·OG url 은 UTM 그대로(`buildCommunityPostCanonicalUrl`).
     */
    alternates: { canonical: buildCommunityPostSearchCanonicalUrl(DIBAY_PUBLIC_WEB_ORIGIN, post.id) },
  };
}
