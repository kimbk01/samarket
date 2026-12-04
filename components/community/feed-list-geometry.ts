/** 피드 카드 규격 상수 — 가벼운 모듈(뼈대가 카드 본체를 끌어오지 않게). `feed-list-layouts` 가 다시 내보낸다. */

/**
 * 커뮤니티 `ListThumb` · 거래 `PostCard` 공통 — 카테고리·주제와 무관 단일 규격.
 * 반응형: 72px → sm 80px (`h-20`) → md 88px 정사각형.
 */
export const COMMUNITY_FEED_LIST_THUMB_BOX_CLASS =
  "relative h-[72px] w-[72px] shrink-0 self-start overflow-hidden rounded-2xl sm:h-20 sm:w-20 md:h-[88px] md:w-[88px]";

/**
 * v4 (Owner 2026-11-16 「라운지 게시물 썸네일이 있든 없든 카드의 높이가 동일해야」) — 카드 가운데 줄(제목·요약 | 썸네일)의
 * 최소 높이 = 썸네일 크기(위 상자와 같은 72 → sm 80 → md 88). 제목 1줄 + 요약 최대 2줄(62)은 썸네일보다 낮으므로
 * 썸네일이 없어도 같은 높이가 되고, 작성자·좋아요 줄은 늘 그 아래 같은 자리.
 */
export const COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS = "min-h-[72px] sm:min-h-20 md:min-h-[88px]";
