/**
 * 17단계: 운영설정 기본값·섹션 키
 */

import type { AppSettings } from "@/lib/types/admin-settings";
import { APP_PRODUCT_DISPLAY_NAME } from "@/lib/brand/app-display-name";

/** 기본 로케일 옵션: 필리핀 / 한국 (기본: 필리핀) */
export const DEFAULT_LOCALE_OPTIONS: { value: string; label: string }[] = [
  { value: "en-PH", label: "필리핀" },
  { value: "ko-KR", label: "한국" },
];

/** 기본 통화 옵션: 페소 / 원화 (기본: 페소) */
export const DEFAULT_CURRENCY_OPTIONS: { value: string; label: string }[] = [
  { value: "PHP", label: "페소" },
  { value: "KRW", label: "원화" },
];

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

export type SettingsSectionKey =
  | "general"
  | "product"
  | "chat"
  | "report"
  | "trust"
  | "region";

export const SETTINGS_SECTIONS: { key: SettingsSectionKey; label: string }[] = [
  { key: "general", label: "일반 설정" },
  { key: "product", label: "상품 정책" },
  { key: "chat", label: "채팅 정책" },
  { key: "report", label: "신고 정책" },
  { key: "trust", label: "CREW REP 정책" },
  { key: "region", label: "지역/노출 정책" },
];

/**
 * 섹션별 설정 키 (저장/초기화 시 사용).
 * 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01): 앱이 읽지 않는 칸(사이트명·알람 MP3·자동 만료·가격 제안·끌올·끌올 쿨다운·
 * 대상당 최대 신고 수·홈 반경·여러 동네 선택·최대 저장 동네 수)은 화면에서 뺐다 — 타입·기본값은 옛 저장값 호환으로 남김.
 * 「카테고리 관리」 탭은 거래 › 마켓 카테고리(/admin/menus/trade)와 같은 화면이라 뺐다 (원래 메뉴 한 곳).
 */
export const SECTION_KEYS: Record<SettingsSectionKey, (keyof AppSettings)[]> = {
  general: ["defaultCurrency", "defaultLocale"],
  product: ["maxProductImages"],
  chat: ["chatEnabled", "allowChatAfterSold", "maxMessageLength"],
  report: ["reportEnabled"],
  /** CREW REP 정책은 코드 단일 정의 — 저장할 설정 없음 (S7, D10 정리) */
  trust: [],
  region: ["tradeRadiusOptionsKm", "tradeDefaultRadiusKm"],
};
