import { TRADE_FEED_LIST_WRAP_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { TRADE_CARD_ROWS_CLASS, TRADE_FEED_THUMB_BOX_CLASS } from "@/lib/posts/trade-feed-layout-classes";
import { HUB_SKELETON_BLOCK } from "@/components/layout/hub-skeleton-parts";

/**
 * 칸별 보임 — 실제 격자(`TRADE_FEED_PRODUCT_GRID_CLASS`) 열 수와 같은 기준점, CSS 만(화면 폭을 JS 로 재지 않음 → 서버·첫 그림 일치).
 * 휴대폰 2열 × 3줄(6칸, 예전과 같음 — 첫 화면을 채움) · sm 3열 × 2줄(6) · lg 4열 × 2줄(8) · xl 5열 × 2줄(10) · 2xl 6열 × 2줄(12).
 * 예전 6칸 고정은 xl(5열)에서 둘째 줄이 1칸만 차 실제 목록과 칸 배치가 달랐다(감사 L5).
 */
const CELL_VISIBILITY: readonly string[] = [
  "",
  "",
  "",
  "",
  "",
  "",
  "hidden lg:block",
  "hidden lg:block",
  "hidden xl:block",
  "hidden xl:block",
  "hidden 2xl:block",
  "hidden 2xl:block",
];

/**
 * 마켓(`/market`·`/market?category=…`) 사진 격자 대기 — 실제 목록과 같은 틀(`TRADE_FEED_LIST_WRAP_CLASS`·카드 3줄 규격).
 * 하단 탭 뼈대(`MarketHubFirstFold`)·`HomeProductList` 대기·카테고리 목록 대기(`PostListByCategory`)가 함께 쓴다
 * (예전: 격자 뼈대 → 흰 스피너 → 카드 · 감사 L7).
 */
export function MarketListPendingGrid({ marker = "1" }: { marker?: string }) {
  return (
    <ul className={TRADE_FEED_LIST_WRAP_CLASS} data-bottom-nav-hub-skeleton-market={marker} aria-hidden>
      {CELL_VISIBILITY.map((visibility, i) => (
        <li key={i} className={visibility || undefined}>
          <div className={TRADE_FEED_THUMB_BOX_CLASS} />
          <div className={TRADE_CARD_ROWS_CLASS}>
            <div className={`h-4 w-1/2 ${HUB_SKELETON_BLOCK}`} />
            <div className={`h-3.5 w-5/6 ${HUB_SKELETON_BLOCK}`} />
            <div className={`h-3 w-2/5 ${HUB_SKELETON_BLOCK}`} />
          </div>
        </li>
      ))}
    </ul>
  );
}
