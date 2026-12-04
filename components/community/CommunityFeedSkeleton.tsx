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
 * 가장 흔한 실제 카드(`feed-list-layouts` `ListTextStack` — 말머리 줄 + 제목·요약 | 썸네일 + 작성자 줄)와 같은 높이.
 * 말머리 알약 = 11px×1.5 + 위아래 4 + 선 1 = 26.5px, 아래 6 · 가운데 줄 = 썸네일(72 → sm 80 → md 88) ·
 * 작성자 줄 = 위 8 + 18px(12px×1.5) · 카드 위아래 16 + 선 1.
 * → 휴대폰 164.5px · sm(640~767) 172.5px · md(768+) 180.5px — `content-visibility` 기본 높이(165px)와도 맞다.
 */
function SkeletonCard() {
  return (
    <article className={CM_FEED_CARD_CLASS} aria-hidden>
      <div className="mb-1.5 flex h-[26.5px] w-full min-w-0 items-center">
        <div className={`h-[22px] w-16 ${BAR}`} />
      </div>
      <div className={`flex min-w-0 items-start gap-2.5 sm:gap-3 ${COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS}`}>
        <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
          <div className={`h-4 w-[82%] max-w-md ${BAR}`} />
          <div className={`h-3 w-[94%] ${BAR}`} />
          <div className={`h-3 w-[66%] ${BAR}`} />
        </div>
        <div className={`${COMMUNITY_FEED_LIST_THUMB_BOX_CLASS} bg-[var(--cm-primary-soft)]`} />
      </div>
      <div className="mt-2 flex h-[18px] w-full min-w-0 items-center justify-between gap-2">
        <div className={`h-3 w-2/5 ${BAR}`} />
        <div className={`h-3 w-14 ${BAR}`} />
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
