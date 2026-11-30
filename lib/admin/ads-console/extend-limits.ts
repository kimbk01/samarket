/**
 * 연장 최대 일수 — 처리 함수가 실제로 받는 상한 (화면 입력 최대 = 서버 검사 값 · 설계 v3 §6 「무료 연장 입력 최대 = 상품 연장 최대 일수」).
 * - 피드 배너 무료 연장: `adminCompensateExtendFeedAdCampaign` 가 1~이 값만 받는다 (피드 상품 표에 연장 최대 칸이 없다).
 * - DIPICK 배너·매장 홍보: 연장 정책 표 `maximum_extension_days` (상품·가격 화면에서 수정).
 * 설계 표(8-5)의 피드 배너 「30일」과 코드 값이 다르다 — Owner 결정 전까지 코드 값을 그대로 보인다(화면·서버 일치).
 */
export const FEED_AD_FREE_EXTEND_MAX_DAYS = 90;
