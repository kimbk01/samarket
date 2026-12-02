/**
 * 17단계: 운영설정 기본값·섹션 키
 */

import type { AppSettings } from "@/lib/types/admin-settings";
import { APP_PRODUCT_DISPLAY_NAME } from "@/lib/brand/app-display-name";
import type { MessageKey } from "@/lib/i18n/message-key";
import { formatAdminLocalePriceExample } from "@/lib/admin/ui-standard/admin-format";

/**
 * 숫자 표시 형식 옵션 (기본: en-PH). 선택지 이름은 나라 이름이 아니라 실제로 보일 모양(예시 가격) — 감사 v3 6-3.
 * 화면은 `adminLocaleExampleLabel(value, currency)` 로 그린다.
 */
export const DEFAULT_LOCALE_OPTIONS: readonly { value: string }[] = [{ value: "en-PH" }, { value: "ko-KR" }];

/** 가격 표시 통화 옵션 (기본: PHP) — 이름은 카탈로그 키 (영어 화면은 영어) */
export const DEFAULT_CURRENCY_OPTIONS: readonly { value: string; labelKey: MessageKey }[] = [
  { value: "PHP", labelKey: "admin_settings_currency_php" },
  { value: "KRW", labelKey: "admin_settings_currency_krw" },
];

/** 숫자 표시 형식 선택지 이름 — 그 형식으로 그린 예시 가격 (예: ₱1,234.56). 포맷은 관리자 포맷 단일 정의 */
export function adminLocaleExampleLabel(locale: string, currency: string): string {
  return formatAdminLocalePriceExample(locale, currency);
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  siteName: APP_PRODUCT_DISPLAY_NAME,
  defaultCurrency: "PHP",
  defaultLocale: "en-PH",
  alarmSoundDataUrl: "",
  productAutoExpireDays: 90,
  maxProductImages: 10,
  allowPriceOffer: true,
  allowProductBoost: true,
  boostCooldownHours: 24,
  chatEnabled: true,
  allowChatAfterSold: false,
  maxMessageLength: 1000,
  reportEnabled: true,
  maxReportsPerTarget: 5,
  regionMultiSelectEnabled: true,
  maxSavedRegions: 2,
  homeRadiusKm: 5,
  tradeRadiusOptionsKm: [10, 20, 40],
  tradeDefaultRadiusKm: null,
  updatedAt: new Date().toISOString(),
};

/**
 * 시스템 › 설정관리 「표시 형식·공통 정책」 1장 (감사 v3 6-3 · Owner 2026-12-02) — 저장 버튼 1개.
 * 앱이 읽지 않는 칸(사이트명·알람 MP3·자동 만료·가격 제안·끌올·대상당 최대 신고 수·홈 반경·여러 동네 선택·최대 저장 동네 수)은
 * 감사 v2 에서 화면에서 뺐다 — 타입·기본값은 옛 저장값 호환으로 남김.
 */
export const SYSTEM_DISPLAY_SETTINGS_KEYS: readonly (keyof AppSettings)[] = [
  "defaultCurrency",
  "defaultLocale",
  "maxMessageLength",
  "reportEnabled",
];

/** 마켓 › 거래 정책 「상품 등록」「거래 채팅」「거래 반경」 (감사 v3 6-3 — 시스템 설정관리에서 옮김, 같은 저장 API) */
export const TRADE_APP_SETTINGS_KEYS: readonly (keyof AppSettings)[] = [
  "maxProductImages",
  "chatEnabled",
  "allowChatAfterSold",
  "tradeRadiusOptionsKm",
  "tradeDefaultRadiusKm",
];
