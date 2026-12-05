"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ThumbsUp, MessageCircle } from "lucide-react";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import { formatTimeAgo } from "@/lib/utils/format";
import { philifeAppPaths } from "@domain/philife/paths";
import { useRouter } from "next/navigation";
import {
  communityPostSeedFromFeedPost,
  normalizeFeedListBodyPreview,
} from "@/lib/community/community-feed-card-model";
import { openCommunityPost } from "@/lib/community/open-community-post";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { communityRegionLabelText } from "@/lib/community/community-display-fallbacks";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";

type Props = {
  currentPostId: string;
  /** 지금 글 주제 이름(화면 언어) — 「{주제} 인기글」 */
  topicLabel: string;
  posts: NeighborhoodFeedPostDTO[];
};

/**
 * 댓글 아래 「같은 주제 인기글」 5개 — 레거시 「○○동 근처 동네생활 인기글」 (info-share-read-audit-2026-12-05 §4 P1 · §6 ⑨).
 * 목록은 서버가 상세와 함께 실어 온다(`topic_popular_posts`, 공유 캐시 · 추가 요청 없음).
 */
export function CommunitySimilarPostsSection({ currentPostId, topicLabel, posts }: Props) {
  const { t, language } = useI18n();
  const router = useRouter();
  /** 「2일 전」은 지금 시각 기준 — hydration 뒤에만 (작성자 줄과 같은 규칙) */
  const hydrated = useShellHydrated();
  const rows = useMemo(
    () =>
      posts
        .filter((p) => p.id !== currentPostId)
        .slice(0, 5)
        .map((p) => ({
          post: p,
          timeLabel:
            hydrated && p.created_at && !Number.isNaN(Date.parse(p.created_at)) ? formatTimeAgo(p.created_at, language) : "",
          preview: normalizeFeedListBodyPreview(p.summary || ""),
          /** 공개 지역(시) — 저장 호환값 「동네」는 화면 언어 키로 (주소 단일 정의 2단계) */
          region: communityRegionLabelText(p.location_label, t),
        })),
    [posts, currentPostId, language, hydrated, t]
  );
  if (rows.length === 0) return null;

  return (
    <section className="mt-4 rounded-[var(--cm-radius-card)] border border-[var(--cm-border)] bg-[var(--cm-card-bg)] px-4 py-4" data-testid="community-topic-popular">
      <h2 className="m-0 text-[16px] font-bold leading-[1.35] text-[var(--cm-text)]">
        {t("community_topic_popular_posts", { topic: topicLabel })}
      </h2>
      <ul className="m-0 mt-1 list-none divide-y divide-[var(--cm-border)] p-0">
        {rows.map(({ post: p, timeLabel, preview, region }) => (
          <li key={p.id}>
            <Link
              href={philifeAppPaths.post(p.id)}
              /** 글 열기 단일 함수 — ‹ 가 지금 글로(N10)·누른 프레임에 첫 화면 (라운지 목록 카드 SSOT §6 12번) */
              onClick={(e) =>
                openCommunityPost({
                  postId: p.id,
                  router,
                  event: e,
                  seed: communityPostSeedFromFeedPost(p, { t, language, untitledLabel: t("community_no_title") }),
                })
              }
              className="block min-w-0 py-3 active:opacity-80"
            >
              <p className="m-0 line-clamp-1 text-[16px] font-semibold leading-[1.4] text-[var(--cm-text)]">
                {p.title || t("community_no_title")}
              </p>
              {preview ? (
                <p className="m-0 mt-0.5 line-clamp-1 text-[14px] leading-[1.45] text-[var(--cm-text-secondary)]">{preview}</p>
              ) : null}
              <p className="m-0 mt-1 flex min-w-0 items-center gap-1 text-[13px] text-[var(--cm-text-muted)]">
                <span className="min-w-0 truncate">
                  {region}
                  {region && timeLabel ? " · " : null}
                  {timeLabel}
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5">
                  {region || timeLabel ? " · " : null}
                  <ThumbsUp className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
                  {p.like_count}
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5">
                  <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
                  {p.comment_count}
                </span>
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
