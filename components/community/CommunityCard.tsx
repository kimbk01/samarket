"use client";

import { memo } from "react";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  buildCommunityFeedCardViewModel,
  isSameCommunityFeedCardPost,
} from "@/lib/community/community-feed-card-model";
import { FeedListCard } from "./feed-list-layouts";

/**
 * 라운지 목록 카드 — 라운지 피드(전체·주제)·관심이웃 글 목록·전체 검색 결과가 모두 이 카드 하나 (라운지 목록 카드 SSOT §3).
 * 예전 검색 전용 `CommunityPostCard` 는 시간 기준·배지가 달라 삭제(C7~C10).
 */
export const CommunityCard = memo(function CommunityCard({
  post,
  priorityThumb = false,
  isAd = false,
  highlightQuery,
}: {
  post: NeighborhoodFeedPostDTO;
  priorityThumb?: boolean;
  /** Owner 결정 O-2: 광고 중이지만 위쪽 고정 3개 밖이라 일반 자리에 나온 글 */
  isAd?: boolean;
  /** 전체 검색 — 제목·요약에서 찾은 낱말 강조 */
  highlightQuery?: string;
}) {
  const { t, language } = useI18n();
  /** 「N분 전」은 지금 시각 기준 — 서버 첫 렌더와 다를 수 있어 화면 준비(hydration) 뒤에만 (C10) */
  const hydrated = useShellHydrated();
  const vm = buildCommunityFeedCardViewModel(post, {
    t,
    language,
    untitledLabel: t("community_no_title"),
    showTime: hydrated,
    isAd,
    highlightQuery,
  });
  return <FeedListCard vm={vm} priorityThumb={priorityThumb} />;
}, (prev, next) =>
  prev.isAd === next.isAd &&
  prev.priorityThumb === next.priorityThumb &&
  prev.highlightQuery === next.highlightQuery &&
  isSameCommunityFeedCardPost(prev.post, next.post)
);
