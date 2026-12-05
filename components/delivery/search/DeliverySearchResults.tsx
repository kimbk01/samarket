/**
 * 배달 검색 결과 타입 — 통합 검색(`GlobalSearchView`·`delivery-search-adapter`)이 쓴다.
 * 옛 배달 검색 결과 화면은 렌더 0곳이라 지웠다(디픽 S13). 검색 상단 광고 배너는
 * `DeliverySearchTopBanner` 로 옮겨 통합 검색 배달 구역에서 그린다(디픽 재감사 2026-12-06 D1).
 */

export type DeliverySearchStore = {
  id: string;
  slug: string;
  store_name: string;
  description: string | null;
  profile_image_url: string | null;
  rating_avg: number | null;
  review_count: number | null;
  district: string | null;
  city: string | null;
  region: string | null;
  /** CUT 11 — search-delivery serviceability */
  distanceOutOfRange?: boolean;
  maxDeliveryDistanceKm?: number | null;
  distanceKm?: number | null;
  /** 묶음3-A S-03 */
  isSampleStore?: boolean;
};

export type DeliverySearchMenu = {
  id: string;
  store_id: string;
  store_slug: string;
  store_name: string;
  title: string;
  summary: string | null;
  price: number;
  discount_price: number | null;
  thumbnail_url: string | null;
  /** 묶음3-A S-03 — 부모 매장이 샘플 */
  isSampleStore?: boolean;
};
