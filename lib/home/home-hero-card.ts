/**
 * 홈 v2 흰 카드 응답 모양 (`GET /api/home/hero-card`) — 설계 §2-4.
 * 값마다 따로 실패할 수 있다: 실패한 값은 null 로 오고 화면은 「—」로 둔다(숫자를 지어내지 않음).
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

export type HomeHeroCardResponse = {
  ok: true;
  points: number | null;
  /** CREW REP 원값 (0~100, 마이페이지와 같은 규칙) */
  crewRep: number | null;
  /** 내 판매글 「관심」 합계 */
  itemLikes: number | null;
  /** 매장 조회 실패 = undefined 대신 "unavailable" */
  store: HomeHeroCardStore | null | "unavailable";
};
