"use client";

/**
 * 라운지 배너 = 글 카드 1칸 — 고객 화면·어드민 미리보기 공용 겉모양 (2026-11-30 설계).
 * 단일 정의: `lib/ads/feed-ad-community-card.ts`
 * - 겉: 글 카드와 같은 칸·모서리·테두리·높이(165/173/181)
 * - 그림: 칸을 꽉 채움(잘라 채우기). 칸 비율로 모바일형/와이드형을 고른다.
 * - 왼쪽 위 「광고 · 광고주 이름」, 오른쪽 위 순서 점 (신고 버튼 없음 — Owner 「신고 부분은 빼줘」 2026-11-30)
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  FEED_AD_COMMUNITY_CARD_HEIGHT_CLASS,
  FEED_AD_COMMUNITY_CARD_SHELL_CLASS,
  feedAdCommunityImageForCell,
  type FeedAdCommunityCellImage,
} from "@/lib/ads/feed-ad-community-card";

/** 칸의 실제 크기를 읽는다 (창 크기·열 수가 바뀌면 다시 읽음) */
export function useFeedAdCellSize<T extends HTMLElement>(): [RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      setSize((prev) =>
        Math.round(prev.width) === Math.round(r.width) && Math.round(prev.height) === Math.round(r.height)
          ? prev
          : { width: r.width, height: r.height }
      );
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/**
 * 칸 크기 → 그림 주소·자르기 위치 (크기를 아직 못 읽었으면 2:1 전체).
 * v4 §4: 넓은 칸 = 넓은 그림 > 2:1 그림의 안전 띠(위치 = wideAnchor) — `objectPosition` 을 img 에 그대로 쓴다.
 */
export function pickFeedAdCommunityImage(
  slide: { imageUrl: string; imageUrlWide?: string | null; wideAnchor?: string | null },
  size: { width: number; height: number }
): FeedAdCommunityCellImage {
  return feedAdCommunityImageForCell(slide, size.width, size.height);
}

/** 그림 위 표시 — 왼쪽 위 「광고 · 이름」 · 오른쪽 위 점·신고 */
export function FeedAdCommunityCardOverlay({
  adLabel,
  advertiserName,
  dots,
  right,
}: {
  adLabel: string;
  advertiserName: string;
  dots?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <>
      <span
        className="pointer-events-none absolute left-2 top-2 z-[1] inline-flex max-w-[70%] items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[12px] font-medium leading-4 text-white"
        data-feed-ad-advertiser=""
      >
        <span className="shrink-0">{adLabel}</span>
        {advertiserName ? (
          <>
            <span aria-hidden className="shrink-0">
              ·
            </span>
            <span className="min-w-0 truncate" data-feed-ad-advertiser-name="">
              {advertiserName}
            </span>
          </>
        ) : null}
      </span>
      {dots || right ? (
        <span className="absolute right-1 top-2 z-[1] inline-flex items-center gap-0.5 rounded bg-black/40 pl-1 leading-4">
          {dots}
          {right}
        </span>
      ) : null}
    </>
  );
}

/** 칸 껍데기 — 글 카드와 같은 겉모양·높이 */
export function feedAdCommunityCardShellClass(extra = ""): string {
  return `${FEED_AD_COMMUNITY_CARD_SHELL_CLASS} ${FEED_AD_COMMUNITY_CARD_HEIGHT_CLASS} ${extra}`.trim();
}
