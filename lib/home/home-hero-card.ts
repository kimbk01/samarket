/**
 * 홈 v2 회원 카드 응답 모양 (`GET /api/home/hero-card`) — 설계 `docs/design/home-v2-redo-design-2026-12-05.md` §3-3.
 * 1행 포인트 · CREW REP / 2행 통화(승인 전: 친구 요청) · 마켓 판매|구매 · 배달 진행 중 주문.
 * 값마다 따로 실패할 수 있다: 실패한 값은 null 로 오고 화면은 「—」로 둔다(0 으로 지어내지 않음).
 */
export type HomeHeroCardStore = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  /** 영업 중 여부 — 승인된 매장만 의미가 있다 */
  isOpen: boolean;
  /** 손님 화면에 보이는지 */
  isVisible: boolean;
  approved: boolean;
  /** 승인 상태 원값 (pending·under_review·revision_requested·rejected·suspended …) — 승인 전 문구용 */
  approvalStatus: string;
};

/** CREW REP 원값 — 내정보와 같은 `buildMemberTrustSurface` 입력 */
export type HomeHeroCardTrust = { trust_score: number | null; manner_score: number | null };

export type HomeHeroCardResponse = {
  ok: true;
  /** 포인트 잔액 = 내정보 요약 `pointsBalance` */
  points: number | null;
  trust: HomeHeroCardTrust | null;
  /** 판매중 = 내정보 요약 `salesActiveCount` (`/mypage/products` 판매중 탭) */
  salesActive: number | null;
  /** 구매 거래중 = 구매 내역 「거래중」 탭 */
  purchasesTrading: number | null;
  /** 진행 중 주문 = 내정보 요약 `storeOrdersActiveCount` */
  ordersActive: number | null;
  /** 받은 친구 요청(대기) = 메신저 친구 요청 받은 목록 */
  friendRequests: number | null;
  /** 매장 조회 실패 = "unavailable" */
  store: HomeHeroCardStore | null | "unavailable";
};
