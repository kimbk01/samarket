import type { BrowseStoreCommerceSnapshot } from "@/lib/stores/browse-store-commerce-snapshot";
import type { StoreDisplayStatus } from "@/lib/stores/store-display-status-label";

/** GET /api/stores/home-feed — 매장 탭 피드 카드 */
export type StoreHomeFeedItem = {
  id: string;
  slug: string;
  nameKo: string;
  tagline: string | null;
  primarySlug: string | null;
  primaryNameKo: string | null;
  regionLabel: string;
  /** S23 — 목록과 같은 4가지 (쉬는 시간 = resting) */
  status: StoreDisplayStatus;
  rating: number;
  reviewCount: number;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  /** 최소주문금액(페소) — 없으면 null */
  minOrderLabel: string | null;
  estPrepLabel: string;
  prepMinutes: number | null;
  rideMinutes: number | null;
  etaLabel: string;
  /** `배달비 …` 주 문구 — 없으면 null */
  deliveryFeeLabel: string | null;
  /** self_free_promo: 취소선용 원래 배달비(페소) */
  deliveryFeeStrikePhp: number | null;
  /** 매장 결제 안내 한 줄 */
  paymentMethodsLine: string;
  /** 카드 표시 거리(km): home-feed 는 haversine 직선만 */
  distanceKm: number | null;
  straightDistanceKm?: number | null;
  /** Admin 거리 정책 적용 여부 (serviceability) */
  distancePolicyApplied?: boolean;
  /** 배달 가능 거리 초과 (또는 매장 좌표 없음으로 판정 불가) */
  distanceOutOfRange?: boolean;
  maxDeliveryDistanceKm?: number | null;
  /** @deprecated home-feed 응답에서 미포함. 주문·상세 전용. */
  routeDistanceKm?: number | null;
  featuredItems: { productId: string; name: string; price: number; imageUrl?: string | null }[];
  /** P1-B — platform popular product metrics joined to active catalog (≠ owner representative) */
  platformPopularProducts?: Array<{
    productId: string;
    name: string;
    price: number;
    imageUrl: string | null;
    totalQty: number;
    popularRank: number;
    windowDays: number;
  }>;
  profileImageUrl: string | null;
  isFeatured: boolean;
  /** 묶음3-A S-03 — 샘플 매장(실제 주문 불가) 배지. 생략 = false */
  isSampleStore?: boolean;
  commerce: BrowseStoreCommerceSnapshot;
  /** P1-A — completed orders created within STORE_POPULARITY_WINDOW_DAYS */
  completedOrderCount30d?: number;
  /** P0 eligibility rank for home popular shelf sort */
  discoveryEligibilityRank?: number;
  /**
   * P1-C1/C2 — first customer-list publication time.
   * NULL ⇒ never stamped (legacy visible) ⇒ not eligible for new-store shelf.
   */
  firstListedAt?: string | null;
  /**
   * P1-D B2 — optional period campaign authority (Cut B).
   * null/absent ⇒ no campaign shelf entry. Does not overwrite featured/popular/strike.
   */
  discoveryCampaign?: {
    id: string;
    campaignType: "event" | "promo";
    title: string;
    bodyCopy: string | null;
    startAt: string;
    endAt: string;
  } | null;
};

