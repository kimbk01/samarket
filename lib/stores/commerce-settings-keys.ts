/** admin_settings.key — value_json: { "value": number } */
export const COMMERCE_SETTING_KEYS = {
  autoCompleteDays: "store_auto_complete_days",
  settlementFeeBp: "store_settlement_fee_bp",
  settlementDelayDays: "store_settlement_delay_days",
  /** 인기 메뉴 집계 기간(일) — 기본 30 */
  popularMenuWindowDays: "popular_menu_window_days",
  /** 인기 메뉴 섹션 노출 최소 누적 수량 — 기본 1 */
  popularMenuMinQty: "popular_menu_min_qty",
  /** 인기 메뉴 TOP N — 기본 5 */
  popularMenuTopN: "popular_menu_top_n",
  /** 사장님 추천 섹션 최대 개수 — 기본 10 */
  popularMenuRecommendedMax: "popular_menu_recommended_max",
} as const;

export type CommerceSettingKey =
  (typeof COMMERCE_SETTING_KEYS)[keyof typeof COMMERCE_SETTING_KEYS];

/**
 * 어드민 「주문 기본값」 인기 메뉴 4칸 (연동-3 · DIPICK 감사 v2 2026-12-02) — 요청 필드 이름 = admin_settings.key.
 * 범위는 앱 읽기(`loadCommerceSettings` readNumericValue)와 같다. 저장은 이 범위 안 정수만.
 */
export const POPULAR_MENU_FIELDS = [
  "popular_menu_window_days",
  "popular_menu_min_qty",
  "popular_menu_top_n",
  "popular_menu_recommended_max",
] as const satisfies readonly CommerceSettingKey[];

export type PopularMenuField = (typeof POPULAR_MENU_FIELDS)[number];

export const POPULAR_MENU_FIELD_RANGE: Record<PopularMenuField, { min: number; max: number; defaultValue: number }> = {
  popular_menu_window_days: { min: 1, max: 365, defaultValue: 30 },
  popular_menu_min_qty: { min: 1, max: 10_000, defaultValue: 1 },
  popular_menu_top_n: { min: 1, max: 50, defaultValue: 5 },
  popular_menu_recommended_max: { min: 0, max: 30, defaultValue: 10 },
};
