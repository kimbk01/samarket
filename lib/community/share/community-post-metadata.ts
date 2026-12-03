import { safeTranslate } from "@/lib/i18n/safe-translate";
import type { Metadata } from "next";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import {
  buildCommunityPostExcerpt,
  resolveCommunityPostShareOgImageUrl,
} from "./community-share-payload";
import {
  buildCommunityPostCanonicalUrl,
  buildCommunityPostSharePath,
  resolveCommunityShareSiteOrigin,
} from "./community-share-url";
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
    alternates: { canonical: `${origin}${buildCommunityPostSharePath(post.id)}` },
  };
}

/** 한글이 든 글 = 한국어 꼬리말, 아니면 영어 — 글 언어를 따른다(화면 언어 아님: 검색 로봇은 영어로 들어온다) */
export function buildCommunityPostSearchTitle(postTitle: string): string {
  const lang = /[\uAC00-\uD7A3]/.test(postTitle) ? "ko" : "en";
  return `${postTitle} | ${safeTranslate(lang, "seo_post_title_suffix")}`;
}
