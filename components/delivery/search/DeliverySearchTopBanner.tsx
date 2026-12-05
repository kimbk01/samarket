"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DeliveryAdBanner } from "@/components/stores/advertising/DeliveryAdBanner";
import { inventoryViewFromKey } from "@/lib/stores/advertising/delivery-ad-banner-contract";
import { deliveryAdTagLabelKey } from "@/lib/stores/advertising/delivery-ad-tag-label";
import type { SearchTopBannerSlide } from "@/lib/stores/load-store-search-top-banners";

/**
 * 배달 검색 상단 광고 배너 (`STORES_SEARCH_TOP`) — 통합 검색 배달 구역 첫 매장 위 (디픽 재감사 2026-12-06 D1).
 * 지운 배달 검색 화면(`DeliverySearchResults`)의 배너 블록을 그대로 옮겼다:
 * 같은 `DeliveryAdBanner`·「광고」/「샘플 광고」(`deliveryAdTagLabelKey`)·서버가 준 노출 토큰으로 노출·클릭 기록.
 * 배너가 없거나 매장 결과가 없으면 그리지 않는다.
 */
export function DeliverySearchTopBanner({
  banner,
  storeCount,
}: {
  banner: SearchTopBannerSlide | null | undefined;
  storeCount: number;
}) {
  const { t } = useI18n();
  if (!banner || storeCount <= 0) return null;
  const adLabel = t(deliveryAdTagLabelKey(banner.isSampleStore));
  return (
    <div className="w-full overflow-hidden" data-delivery-ad-inventory="STORES_SEARCH_TOP">
      <DeliveryAdBanner
        inventory={inventoryViewFromKey("STORES_SEARCH_TOP")}
        creative={{
          assetUrl: banner.imageUrl,
          headline: banner.headline,
          subcopy: banner.subcopy,
          alt: adLabel,
        }}
        destination={{ href: banner.href }}
        adLabel={adLabel}
        renderContext="customer"
        campaignId={banner.campaignId}
        exposureToken={banner.exposureToken}
      />
    </div>
  );
}
