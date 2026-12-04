import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { getOptionalAuthenticatedUserId } from "@/lib/auth/api-session";
import { CommunityPostDetailPageBody } from "@/components/community/CommunityPostDetailPage";
import { communityAuthorDisplayName } from "@/lib/community/community-author-display";
import { buildCommunityPostPageMetadata } from "@/lib/community/share/community-post-metadata";
import { resolveCommunityPostDetailAccess } from "@/lib/community/share/community-post-access";
import { buildCommunityPostExcerpt } from "@/lib/community/share/community-share-payload";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { buildCommunityPostSearchCanonicalUrl } from "@/lib/seo/seo-post-search";
import { buildCommunityPostJsonLd, serializeJsonLd } from "@/lib/seo/seo-structured-data";
import { isUuidString } from "@/lib/shared/uuid-string";

interface Props {
  params: Promise<{ postId: string }>;
}

/**
 * 글 공개 판정 1회 — 링크 미리보기(generateMetadata)와 검색 구조화 정보가 같은 요청에서 같은 결과를 쓴다
 * (React `cache` · 2026-12-04 검색 감사: 구조화 정보 추가로 DB 조회를 늘리지 않는다).
 */
const loadPostAccessForRequest = cache(async (postId: string) => {
  const viewerId = await getOptionalAuthenticatedUserId();
  return resolveCommunityPostDetailAccess(postId, viewerId);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { postId } = await params;
  const seg = postId?.trim() ?? "";
  if (!isUuidString(seg)) return { title: "DIBAY" };

  const access = await loadPostAccessForRequest(seg);
  if (access.reason !== "ok" || !access.post) {
    return { title: "DIBAY", robots: { index: false, follow: false } };
  }
  return buildCommunityPostPageMetadata(access.post);
}

/**
 * 검색 구조화 정보 — 회원 글 = DiscussionForumPosting, 운영·가져온 글 = Article (구글 지침).
 * 공개 글만(비공개·숨김·차단은 아무것도 그리지 않음). 실패해도 화면에는 영향 없음.
 */
async function CommunityPostJsonLd({ postId }: { postId: string }) {
  let access: Awaited<ReturnType<typeof loadPostAccessForRequest>>;
  try {
    access = await loadPostAccessForRequest(postId);
  } catch {
    return null;
  }
  const post = access.reason === "ok" ? access.post : null;
  if (!post || !post.title.trim()) return null;
  const image = (post.images ?? []).find((u) => /^https:\/\//i.test(u ?? "")) ?? null;
  const data = buildCommunityPostJsonLd({
    url: buildCommunityPostSearchCanonicalUrl(DIBAY_PUBLIC_WEB_ORIGIN, post.id),
    headline: post.title.trim(),
    text: buildCommunityPostExcerpt(post, 500),
    authorName: communityAuthorDisplayName(post.author_name, ""),
    isMemberPost: (post.origin_kind ?? "member") === "member",
    datePublished: post.published_at ?? post.created_at ?? null,
    dateModified: null,
    image,
    commentCount: post.comment_count ?? 0,
    likeCount: post.like_count ?? 0,
    inLanguage: /[가-힣]/.test(post.title) ? "ko" : "en",
  });
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}

/** canonical 공유·OG 진입 — `/community/posts/:postId` */
export default async function CommunityPostsCanonicalPage({ params }: Props) {
  const { postId } = await params;
  const seg = postId?.trim() ?? "";
  if (!isUuidString(seg)) notFound();
  return (
    <>
      {/* 본문을 막지 않게 자기 경계 안에서만 기다린다 */}
      <Suspense fallback={null}>
        <CommunityPostJsonLd postId={seg} />
      </Suspense>
      <CommunityPostDetailPageBody postId={seg} />
    </>
  );
}
