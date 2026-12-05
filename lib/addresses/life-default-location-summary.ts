/** `/api/me/address-defaults`·마이페이지 동네 표시 공통 */
export type LifeDefaultLocationSummary = {
  /** 앱 지역·동네(app_region_id + app_city_id)가 목록과 일치 */
  complete: boolean;
  /** 한 줄 표시(완전하면 라벨, 아니면 동네명·광역만 등) */
  label: string;
};
