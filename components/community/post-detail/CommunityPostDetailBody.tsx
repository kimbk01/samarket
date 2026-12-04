"use client";

import {
  extractImageUrlsFromInterleavedContent,
  hasInterleavedMarkdownImageSyntax,
} from "@/lib/philife/interleaved-body-markdown";
import { NeighborhoodInterleavedContent } from "@/components/community/NeighborhoodInterleavedContent";
import { ImportedRichContent } from "@/components/community/post-detail/ImportedRichContent";
import { richBlocksImageUrls } from "@/lib/community/imported-content-blocks";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import { CM_BODY_CLASS, CM_TITLE_CLASS } from "@/lib/community/community-ui-classes";
import { PostImageGrid } from "@/components/community/post-detail/PostImageGrid";
import { useDibayImageViewer } from "@/components/common/media/DibayImageViewer";
import { communityViewerDisplayUrl } from "@/lib/community/post-image-display";
import { PostTextWithVideos } from "@/components/community/post-detail/PostTextWithVideos";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { localizeImportedPostBody } from "@/lib/community/community-display-fallbacks";
import { usePostTranslation } from "@/lib/post-translation/use-post-translation.client";
import { PostTranslationToggle } from "@/components/post-translation/PostTranslationToggle";

type Props = {
  post: NeighborhoodFeedPostDTO;
};

export function CommunityPostDetailBody({ post }: Props) {
  const { t } = useI18n();
  /** 「번역 보기」(2026-12-04) — 번역됨이면 제목·본문만 번역 값으로. 사진·링크 주소·글 모양은 원문과 같다 */
  const translation = usePostTranslation({ domain: "community", postId: post.id, title: post.title, content: post.content });
  const translated = translation.translation;
  const displayTitle = translated ? translated.title : post.title;
  const displayContent = translated ? translated.content : post.content;
  /** 가져온 글 — 옛 행의 고정 출처 줄·「원문 링크만」 안내를 화면 언어로 (재감사 2026-11-27). 회원 글은 그대로 */
  const bodyText =
    post.origin_kind === "imported"
      ? localizeImportedPostBody(displayContent, post.source_attribution, t)
      : displayContent;
  /** 서식 본문: 가져온 글 원문 구조 + 회원 서식 글(Owner 승인 ①) */
  const richBlocks = post.content_blocks?.length ? (translated?.contentBlocks ?? post.content_blocks) : null;
  const richBodyImageUrls = richBlocks ? new Set(richBlocksImageUrls(richBlocks)) : null;
  const isInterleavedBody = !richBlocks && hasInterleavedMarkdownImageSyntax(post.content);
  /**
   * 교차 본문(native)이어도 본문에 없는 사진(구 첨부 줄)은 아래 갤러리로 보여 준다 — 사진 누락 방지 (CM-P1-02).
   * imported 교차 본문은 기존 정책(갤러리 숨김) 유지.
   */
  const bodyImageUrls = isInterleavedBody ? new Set(extractImageUrlsFromInterleavedContent(post.content)) : null;
  /** 본문(서식 블록·교차 본문)에 넣은 사진은 그 자리에서, 나머지 첨부 사진만 아래 격자로 — 한 사진은 한 곳에만 */
  const galleryUrls = richBlocks
    ? post.origin_kind === "imported"
      ? []
      : post.images.filter((u) => Boolean(u) && !richBodyImageUrls?.has(u))
    : !isInterleavedBody
      ? post.images.filter(Boolean)
      : post.origin_kind === "imported"
        ? []
        : post.images.filter((u) => Boolean(u) && !bodyImageUrls?.has(u));
  const showImageGallery = galleryUrls.length > 0;
  const { openAt, viewer } = useDibayImageViewer({ displayUrlFor: communityViewerDisplayUrl });

  return (
    <div className="mt-4" data-user-content="">
      <h1 className={CM_TITLE_CLASS}>{displayTitle}</h1>
      {richBlocks ? (
        <ImportedRichContent blocks={richBlocks} />
      ) : isInterleavedBody ? (
        <div className="mt-3">
          <NeighborhoodInterleavedContent content={bodyText} />
        </div>
      ) : (
        <PostTextWithVideos text={bodyText} className={CM_BODY_CLASS} />
      )}
      <PostTranslationToggle translation={translation} className="mt-2" />

      {showImageGallery ? (
        <div className="mt-4">
          <PostImageGrid
            urls={galleryUrls}
            onOpen={(i) => openAt(galleryUrls, i)}
            labelFor={(i) => t("community_image_open_n", { n: i + 1 })}
          />
        </div>
      ) : null}
      {viewer}
    </div>
  );
}
