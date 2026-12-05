"use client";

import { CM_FEED_CARD_CLASS } from "@/lib/community/community-ui-classes";
import { COMMUNITY_FEED_GRID_WRAP_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import {
  COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS,
  COMMUNITY_FEED_LIST_THUMB_BOX_CLASS,
} from "@/components/community/feed-list-geometry";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

const BAR = "rounded-ui-rect bg-[var(--cm-primary-soft)]";

/**
 * 실제 카드(`feed-list-layouts` `FeedListCard` — 라운지 목록 카드 SSOT §3)와 같은 3줄 모양·높이 (C18).
 * ① 배지 줄 26.5px(11px×1.5 + 위아래 4 + 선 1) + 아래 6: 왼쪽 주제 칸 · 오른쪽 지역 칸
 * ② 가운데 줄 = 썸네일(72 → sm 80 → md 88): 제목 2줄 · 요약 1줄 | 썸네일
 * ③ 메타 줄 위 8 + 18.5px: 왼쪽 이름·시간 칸 · 오른쪽 숫자 3칸
 * → 휴대폰 165px · sm(640~767) 173px · md(768+) 181px = 실제 카드·광고 칸 — 뼈대 → 카드 교체 때 자리가 움직이지 않는다.
 */
function SkeletonCard() {
  return (
    <article className={CM_FEED_CARD_CLASS} aria-hidden>
      <div className="mb-1.5 flex h-[26.5px] w-full min-w-0 items-center justify-between gap-2">
        <div className={`h-[22px] w-16 ${BAR}`} />
        <div className={`h-3 w-20 ${BAR}`} />
      </div>
      <div className={`flex min-w-0 items-start gap-2.5 sm:gap-3 ${COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS}`}>
        <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
          <div className={`h-4 w-[92%] max-w-md ${BAR}`} />
          <div className={`h-4 w-[64%] max-w-md ${BAR}`} />
          <div className={`h-3 w-[86%] ${BAR}`} />
        </div>
        <div className={`${COMMUNITY_FEED_LIST_THUMB_BOX_CLASS} bg-[var(--cm-primary-soft)]`} />
      </div>
      <div className="mt-2 flex h-[18.5px] w-full min-w-0 items-center justify-between gap-2">
        <div className={`h-3 w-2/5 ${BAR}`} />
        <div className="flex shrink-0 items-center gap-2.5">
          <div className={`h-3 w-8 ${BAR}`} />
          <div className={`h-3 w-6 ${BAR}`} />
          <div className={`h-3 w-6 ${BAR}`} />
        </div>
      </div>
    </article>
  );
}

/**
 * 정보 공유 피드 대기 — 하단 탭 뼈대(`PhilifeHubFirstFold`) → `loading.tsx` → 피드 첫 데이터 대기가 같은 그림으로 이어진다.
 * - 실제 목록 틀(`COMMUNITY_FEED_GRID_WRAP_CLASS`, `li[data-feed-grid-item]`)을 그대로 쓴다 → 휴대폰 1열 · 넓으면 최대 3열이 실제와 같다
 *   (예전 1열 고정 → 태블릿에서 실제 3열로 바뀜 · 감사 L3).
 * - 칸 수 = `rows` 를 6(1·2·3열 공배수)의 배수로 올림 → 1·2·3열 어느 쪽이든 마지막 줄이 꽉 찬다.
 * - 정지 그림(깜빡임 없음). 글자 없음.
 */
export function CommunityFeedSkeleton({ rows = 6 }: { rows?: number }) {
  const { t } = useI18n();
  const count = Math.max(6, Math.ceil(rows / 6) * 6);
  return (
    <ul
      className={COMMUNITY_FEED_GRID_WRAP_CLASS}
      aria-busy
      aria-label={t("community_feed_loading_aria")}
      data-community-feed-skeleton=""
    >
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="list-none" data-feed-grid-item="">
          <SkeletonCard />
        </li>
      ))}
    </ul>
  );
}
