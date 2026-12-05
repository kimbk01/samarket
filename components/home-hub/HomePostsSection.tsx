"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { untilLaunchDestinationSettled } from "@/lib/startup/launch-push-destination-pending";
import { useRouter } from "next/navigation";
import { Eye, MessageSquare } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { resolveCommunityTopicUILabel } from "@/lib/i18n/community-topic-label-i18n";
import { communityRegionLabelText } from "@/lib/community/community-display-fallbacks";
import { openCommunityPost } from "@/lib/community/open-community-post";
import { communityPostSeedFromFeedPost } from "@/lib/community/community-feed-card-model";
import { homePostCardImageSrc } from "@/lib/home/home-feed-image";
import { buildPhilifeNeighborhoodFeedClientUrl } from "@/lib/philife/neighborhood-feed-client-url";
import { fetchNeighborhoodFeedShortTtl } from "@/lib/philife/fetch-neighborhood-feed-short-ttl";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import type { HomePostsConfig } from "@/lib/home/home-layout-contract";
import { useHomeReloadWaiters } from "@/components/home-hub/use-home-reload-waiters";

/**
 * 홈 피드의 정보 공유 글 (홈 시안 v4) — 데이터 = 정보 공유 전체 피드(어드민 정렬, 기본 인기순 — 라운지 최신순과 겹치지 않게), 공지 제외.
 * 새로고침 때 다시 받는다.
 */
export function useHomePosts({
  config,
  refreshSeq,
}: {
  config: HomePostsConfig;
  refreshSeq: number;
}): {
  posts: NeighborhoodFeedPostDTO[] | null;
  /** 내용 없이 실패 — 보이던 글이 있으면 다시 받기가 실패해도 false 이고 글을 그대로 둔다 (설계 network-error-ui-ssot §7 16번) */
  failed: boolean;
  /** 같은 조건 다시 받기 — 끝나면(성공·실패) 풀리는 Promise (§7 20번) */
  retry: () => Promise<void>;
} {
  const [posts, setPosts] = useState<NeighborhoodFeedPostDTO[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  /** 지금 보이는 글을 받은 주소(정렬·개수·주제) — 조건이 바뀐 뒤 실패하면 예전 조건 글을 남기지 않는다 */
  const loadedUrlRef = useRef<string | null>(null);
  const waiters = useHomeReloadWaiters();

  /** D1 §4 — 허브 보관대에서 다시 보일 때 같은 조건·60초 안이면 다시 받지 않음 */
  const revisitGate = useHubDataRevisitGate();

  useEffect(() => {
    let alive = true;
    const url = buildPhilifeNeighborhoodFeedClientUrl({
      globalFeed: true,
      sort: config.sort,
      limit: config.count + 3,
      ...(config.topicSlug ? { category: config.topicSlug } : {}),
    });
    const gateKey = `${url}|${refreshSeq}|${retryKey}`;
    if (revisitGate.isFresh(gateKey)) {
      waiters.settle();
      return;
    }
    // 같은 조건으로 받아 둔 글은 실패해도 지우지 않는다 (§7 16번 · 안내는 하단 상태 띠)
    const fail = () => {
      if (loadedUrlRef.current !== url) {
        loadedUrlRef.current = null;
        setPosts(null);
      }
      setFailed(true);
    };
    // 설계 §24 D1-웹: 알림으로 켠 실행이면 덮개가 걷힐 때까지(목적지 그림) 홈 전용 요청을 미룬다 · 그 밖에는 바로
    void untilLaunchDestinationSettled()
      .then(() => (alive ? fetchNeighborhoodFeedShortTtl(url, { credentials: "include" }) : null))
      .then(async (res) => {
        if (!res) return;
        const data = (res.ok ? await res.json() : null) as { posts?: NeighborhoodFeedPostDTO[] } | null;
        if (!alive) return;
        // 실패는 「글 없음」이 아니라 오류로 보인다 (감사 E8)
        if (!data || !Array.isArray(data.posts)) {
          fail();
          return;
        }
        setFailed(false);
        loadedUrlRef.current = url;
        setPosts(data.posts.filter((p) => !p.is_notice).slice(0, config.count));
        revisitGate.markLoaded(gateKey);
      })
      .catch(() => {
        if (alive) fail();
      })
      .finally(() => {
        // 끝난 실행만 다시 시도 Promise 를 푼다 — 끊긴 실행은 뒤 실행이 푼다
        if (alive) waiters.settle();
      });
    return () => {
      alive = false;
    };
  }, [config.count, config.sort, config.topicSlug, refreshSeq, retryKey, revisitGate, waiters]);

  const failedWithoutContent = failed && posts == null;
  const retry = useCallback(() => {
    setFailed(false);
    setRetryKey((n) => n + 1);
    return waiters.wait();
  }, [waiters]);
  /** 복귀 조정자는 기다리지 않는다(예전과 같음) — 다시 읽기가 오래 걸려도 조정자 줄을 막지 않는다 */
  const retryOnReconnect = useCallback(() => {
    void retry();
  }, [retry]);
  /** 내용 없이 실패일 때만 — 연결이 돌아오거나 앱이 다시 보이면 같은 「다시 시도」 1회 (설계 resume-network-recovery-2026-12-03 §5-2 D3) */
  useRetryOnReconnect("home-posts", failedWithoutContent, retryOnReconnect);

  return { posts, failed: failedWithoutContent, retry };
}

/**
 * 정보 공유 글 카드 — 시안 R3 (계획서 E · 이전 「라운지 게시판과 같은 카드」 2026-11-09 대체):
 * 휴대폰 = 글 왼쪽·사진 오른쪽 / 태블릿·PC = 사진(16:10) 위·글 아래. 크기·열은 `.home-mag` (2열 · PC 4열).
 */
export function HomePostMagCard({ post }: { post: NeighborhoodFeedPostDTO }) {
  const { language, t } = useI18n();
  /** 공개 지역(시) — 서버가 공개 단계로 만든 값, 저장 호환값 「동네」는 화면 언어 키로 (주소 단일 정의 2단계) */
  const regionLabel = communityRegionLabelText(post.location_label, t);
  const router = useRouter();
  const img = post.images?.[0] ? homePostCardImageSrc(post.images[0]) : "";
  /** 재감사 2026-11-27: 서버가 주제 이름을 비워 보내도(옛 행·영어) 화면 언어 주제 이름으로 — 빈칸 0 */
  const topic = resolveCommunityTopicUILabel(language, post.category_label, post.category_name_en, post.category);
  return (
    <button
      type="button"
      onClick={() =>
        /** 글 열기 단일 함수 — ‹ 가 홈으로(N7)·누른 프레임에 첫 화면 (라운지 목록 카드 SSOT §6 12번) */
        openCommunityPost({
          postId: post.id,
          router,
          seed: communityPostSeedFromFeedPost(post, { t, language, untitledLabel: t("community_no_title") }),
        })
      }
      className={`home-mag-card${img ? "" : " home-mag-card--noimg"}`}
      data-home-feed-post={post.id}
    >
      {img ? (
        <span className="home-mag-img">
          {/* eslint-disable-next-line @next/next/no-img-element -- 정보 공유 글 사진 */}
          <img src={img} alt="" className="home-sq-img" />
        </span>
      ) : null}
      <span className="home-mag-text">
        {topic ? <span className="home-mag-topic">{topic}</span> : null}
        <span className="home-mag-title">{post.title}</span>
        <span className="home-mag-meta">
          <span className="inline-flex items-center gap-1">
            <Eye className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            {post.view_count}
          </span>
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            {post.comment_count}
          </span>
          {regionLabel ? <span className="truncate">{regionLabel}</span> : null}
        </span>
      </span>
    </button>
  );
}
