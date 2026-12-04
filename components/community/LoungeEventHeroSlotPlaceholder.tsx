import {
  DELIVERY_AD_BANNER_CONTENT_MAX_CLASS,
  deliveryAdBannerAspectStyle,
  inventoryViewFromKey,
} from "@/lib/stores/advertising/delivery-ad-banner-contract";

/**
 * 이벤트 배너 자리 — 실제 배너(`EventPromotionHeroBanner` → `DeliveryAdBanner` STORES_HOME_HERO)와 같은 최대 폭·비율·모서리.
 * 배너 부품도 첫 받기 중 이 자리를 그린다(그 파일 연결 시) → 뼈대 → 받기 중 → 배너가 같은 칸이다.
 */
export function LoungeEventHeroSlotPlaceholder() {
  return (
    <div
      className={`${DELIVERY_AD_BANNER_CONTENT_MAX_CLASS} relative w-full overflow-hidden rounded-[var(--delivery-radius)] bg-sam-surface-muted`}
      style={deliveryAdBannerAspectStyle(inventoryViewFromKey("STORES_HOME_HERO"))}
      data-lounge-event-hero-placeholder=""
      aria-hidden
    />
  );
}
