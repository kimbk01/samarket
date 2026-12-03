"use client";

import { memo } from "react";
import { philifeAppPaths } from "@domain/philife/paths";
import { formatTimeAgo } from "@/lib/utils/format";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import { extractHashtagPreview } from "@/lib/community-feed/topic-feed-skin";
import { resolveNeighborhoodFeedListThumbnail } from "@/lib/community-feed/feed-list-thumbnail";
import { stripMarkdownImageSyntaxForFeedPreview } from "@/lib/philife/interleaved-body-markdown";
import { communityPostPublicDisplayClock } from "@/lib/community/community-publication-time";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AppLanguageCode } from "@/lib/i18n/config";
import type { ApiErrorTranslate } from "@/lib/i18n/api-error-text";
import {
  communityAuthorNameText,
  communityRegionLabelText,
  localizeImportedPostBody,
} from "@/lib/community/community-display-fallbacks";
import { resolveCommunityTopicUILabel } from "@/lib/i18n/community-topic-label-i18n";
import {
  FeedListLayoutThumbLeft,
  FeedListLayoutThumbRight,
  FeedListLayoutPlace,
  FeedListLayoutTags,
  FeedListLayoutTextOnly,
  normalizeFeedListBodyPreview,
  type FeedListCardViewModel,
} from "./feed-list-layouts";

function buildNeighborhoodFeedListViewModel(
  post: NeighborhoodFeedPostDTO,
  untitledLabel: string,
  language: AppLanguageCode,
  t: ApiErrorTranslate,
  /** 「N분 전」은 지금 시각에 따라 달라 서버 첫 렌더와 hydration 이 다를 수 있다 → hydration 뒤에만 (손님 문서 시드 설계 §2 G4) */
  showTime: boolean
): FeedListCardViewModel {
  const clockIso = communityPostPublicDisplayClock({
    origin_kind: post.origin_kind,
    display_date: post.display_date,
    published_at: post.published_at,
    created_at: post.created_at,
  });
  const time =
    showTime && clockIso && !Number.isNaN(Date.parse(clockIso)) ? formatTimeAgo(clockIso, language) : "";
  const skin = post.feed_list_skin;
  const thumbnailUrl = resolveNeighborhoodFeedListThumbnail(post);
  const previewSource = (post.summary ?? "").trim() || post.content;
  const contentForTags = stripMarkdownImageSyntaxForFeedPreview(previewSource);
  /** 재감사 2026-11-27: 저장 기본값 「동네」·빈 작성자 이름은 화면 언어로 (`community-display-fallbacks`) */
  const regionLabel = communityRegionLabelText(post.location_label, t);
  const placeLineRaw = skin === "location_pin" ? regionLabel : "";
  const hashtagTags = skin === "hashtags_below" ? extractHashtagPreview(`${post.title}\n${contentForTags}`, 3) : [];
  /** 요약이 없으면 본문 — 가져온 글의 옛 「출처:」 줄·「원문 링크만」 줄은 상세와 같이 화면 언어로 (재감사 2026-11-27) */
  const summaryBase =
    (post.summary ?? "").trim() ||
    (post.origin_kind === "imported"
      ? localizeImportedPostBody(post.content ?? "", null, t)
      : (post.content ?? ""));
  const imageUrls = Array.isArray(post.images) ? post.images.filter((u) => (u ?? "").trim()) : [];
  const imageCount = imageUrls.length;

  return {
    href: philifeAppPaths.post(post.id),
    topicLabel: resolveCommunityTopicUILabel(
      language,
      post.category_label,
      post.category_name_en,
      post.category
    ),
    topicColor: post.topic_color,
    title: post.title?.trim() || untitledLabel,
    summary: normalizeFeedListBodyPreview(summaryBase),
    timeLabel: time,
    authorName: communityAuthorNameText(post.author_name, t),
    secondaryMeta: regionLabel,
    likeCount: post.like_count,
    commentCount: post.comment_count,
    viewCount: post.view_count,
    isQuestion: post.is_question,
    thumbnailUrl,
    imageCount,
    placeLine: placeLineRaw ? placeLineRaw : null,
    hashtagTags,
    topBadge: post.is_notice ? "notice" : post.is_pinned ? "pinned" : null,
  };
}

function isSameCommunityCardPost(prev: NeighborhoodFeedPostDTO, next: NeighborhoodFeedPostDTO): boolean {
  if (prev === next) return true;
  return (
    prev.id === next.id &&
    prev.feed_list_skin === next.feed_list_skin &&
    prev.created_at === next.created_at &&
    prev.display_date === next.display_date &&
    prev.origin_kind === next.origin_kind &&
    prev.title === next.title &&
    prev.summary === next.summary &&
    prev.content === next.content &&
    prev.author_name === next.author_name &&
    prev.category === next.category &&
    prev.category_label === next.category_label &&
    prev.category_name_en === next.category_name_en &&
    prev.topic_color === next.topic_color &&
    prev.location_label === next.location_label &&
    prev.like_count === next.like_count &&
    prev.comment_count === next.comment_count &&
    prev.view_count === next.view_count &&
    prev.is_question === next.is_question &&
    prev.is_notice === next.is_notice &&
    prev.is_pinned === next.is_pinned &&
    /** 썸네일 = 첫 사진 — 장수만 같고 사진이 바뀐 경우도 다시 그린다 */
    (prev.images ?? []).join("\n") === (next.images ?? []).join("\n")
  );
}

export const CommunityCard = memo(function CommunityCard({
  post,
  priorityThumb = false,
  isAd = false,
}: {
  post: NeighborhoodFeedPostDTO;
  priorityThumb?: boolean;
  /** Owner 결정 O-2: 광고 중이지만 위쪽 고정 3개 밖이라 일반 자리에 나온 글 */
  isAd?: boolean;
}) {
  const { t, language } = useI18n();
  const hydrated = useShellHydrated();
  const skin = post.feed_list_skin;
  const base = buildNeighborhoodFeedListViewModel(post, t("community_no_title"), language, t, hydrated);
  /** 광고 ② DS-1 (2026-11-04): 상위노출 카드도 글 상세로 보낸다. */
  const vm = { ...base, isAd };
  const hasThumb = Boolean(vm.thumbnailUrl);
  /** `text_primary` 는 일반 주제용 「썸네일 숨김」 */
  const useTextOnlySkin = skin === "text_primary";

  if (useTextOnlySkin) {
    return <FeedListLayoutTextOnly vm={vm} />;
  }
  if (skin === "location_pin") {
    return (
      <FeedListLayoutPlace vm={vm} thumbColumn={hasThumb ? "right" : "none"} priorityThumb={priorityThumb} />
    );
  }
  if (skin === "hashtags_below") {
    return (
      <FeedListLayoutTags vm={vm} thumbColumn={hasThumb ? "right" : "none"} priorityThumb={priorityThumb} />
    );
  }
  if (skin === "compact_media_left") {
    if (!hasThumb) return <FeedListLayoutTextOnly vm={vm} />;
    return <FeedListLayoutThumbLeft vm={vm} priorityThumb={priorityThumb} />;
  }
  if (!hasThumb) return <FeedListLayoutTextOnly vm={vm} />;
  return <FeedListLayoutThumbRight vm={vm} priorityThumb={priorityThumb} />;
}, (prev, next) => prev.isAd === next.isAd && isSameCommunityCardPost(prev.post, next.post));
