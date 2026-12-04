import { PHILIFE_FEED_INSET_X_CLASS } from "@/lib/philife/philife-flat-ui-classes";

/**
 * LOUNGE 이벤트 배너 칸 클래스 — 실제 화면 칸과 첫 화면 자리(`LoungeHubFirstFold`)가 같은 값을 쓴다(감사 L4).
 * 가벼운 모듈 — 거래 목록(`HomeProductList`)이 자리 부품 묶음을 끌어오지 않게.
 */
/** 정보 공유 피드(`CommunityFeed`)의 이벤트 배너 칸 */
export const COMMUNITY_EVENT_HERO_HOST_CLASS = "px-4 pb-2 empty:hidden";
/** 마켓 목록(`HomeProductList`)의 이벤트 배너 칸 */
export const MARKET_EVENT_HERO_HOST_CLASS = `${PHILIFE_FEED_INSET_X_CLASS} pb-2 empty:hidden`;
