/**
 * 광고 요금 안내 — 화면(클라이언트)도 쓰는 타입·상수 (서버 조회 없음).
 * `ad-pricing-guide.ts`(서버 조회)에서 분리: 클라이언트 화면이 서버 전용 모듈(배달 모집 설정 등)을 끌어오지 않게 (2026-11-30).
 */
import type { MessageKey } from "@/lib/i18n/messages";

export type AdPricingOption = { days: number; amount: number };

export type AdPricingGroup = {
  id: string;
  nameKey: MessageKey;
  whereKey: MessageKey;
  /** 시작 시점 배지 — 결제 즉시 / 운영 승인 후 */
  startKey: MessageKey;
  /** 「신청하기 ›」 — 실제 결제 화면 (재감사 G-2) */
  applyHref: string;
  options: AdPricingOption[];
};

/** 로그인 회원의 잔액 (재감사 G-6) — 조회 실패 = null (0 으로 바꾸지 않음) */
export type AdPricingMine = {
  points: number | null;
  /** 승인된 내 매장이 있으면 그 매장 비즈 캐시(센타보) */
  store: { storeId: string; businessCashMinor: number | null } | null;
};

/** 앱에서 바로 결제하지 않는 광고 — 운영팀 문의 (재감사 G-4) */
export type AdPricingInquiryAd = { id: string; nameKey: MessageKey; whereKey: MessageKey };

export const AD_PRICING_INQUIRY_ADS: readonly AdPricingInquiryAd[] = [
  { id: "app_popup", nameKey: "ad_guide_name_app_popup", whereKey: "ad_guide_where_app_popup" },
  { id: "pull_down", nameKey: "ad_guide_name_pull_down", whereKey: "ad_guide_where_pull_down" },
];

export type AdPricingGuide = {
  /** 회원 광고 — 금액 단위 포인트 */
  member: AdPricingGroup[];
  /** 매장 광고 — 금액 단위 페소 최소 단위(센타보) */
  store: AdPricingGroup[];
  /** 광고 파트너(30일 회비 · 매장 광고 할인) — 받지 않으면 null */
  partner: { feeMinor: number; discountPercent: number; days: number; applyHref: string } | null;
  /** 배달 홈 목록 매장 홍보를 지금 팔지 않음(노출 자리 꺼짐) — 매장 탭에 한 줄 안내 (재감사 G-8) */
  storeHomeFeedOff: boolean;
  /** 읽은 시각(ISO) — 화면은 PHT 로 표시 */
  at: string;
};
