"use client";

/**
 * 광고 쓰기 권한 확인 — 하나뿐인 정의 (광고 상세 · 전체 광고 목록 공용).
 * 쓰기 권한 = ads 키 (접근표 `/admin/advertising/ads` action). DIPICK 배너·매장 홍보·매장 팝업 = business 키 —
 * 서버 처리기와 같은 키를 화면에서도 먼저 본다 (접근표 `/admin/delivery-ads` · 매장 팝업 `/admin/platform-popup/requests` · 둘 다 business).
 * 상위노출은 옛 화면 접근표(같은 ads 키) · 이벤트 배너는 옛 이벤트 배너 화면 접근표(같은 ads 키).
 */
import { useCallback } from "react";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";

export function adsConsoleIsBusinessKind(kind: AdsConsoleKind): boolean {
  return (
    kind === "delivery_banner" ||
    kind === "delivery_sponsored" ||
    kind === "popup_owner"
  );
}

/** 종류 → 쓰기 가능 여부 (막히면 안내를 띄우고 false) */
export function useAdsConsoleWriteGuard(): (kind: AdsConsoleKind) => boolean {
  const adsGuard = useAdminWriteGuard("/admin/advertising/ads");
  const tradeBoostGuard = useAdminWriteGuard("/admin/trade/promotions");
  const communityBoostGuard = useAdminWriteGuard("/admin/community/promotions");
  const eventBannerGuard = useAdminWriteGuard(
    "/admin/platform-promotion/banners"
  );
  const deliveryGuard = useAdminWriteGuard("/admin/delivery-ads");
  const ownerPopupGuard = useAdminWriteGuard("/admin/platform-popup/requests");
  return useCallback(
    (kind: AdsConsoleKind) => {
      const g =
        kind === "delivery_banner" || kind === "delivery_sponsored"
          ? deliveryGuard
          : kind === "popup_owner"
          ? ownerPopupGuard
          : kind === "trade_promotion"
          ? tradeBoostGuard
          : kind === "community_promotion"
          ? communityBoostGuard
          : kind === "event_hero" || kind === "feed_event"
          ? eventBannerGuard
          : adsGuard;
      return g.guard();
    },
    [
      adsGuard,
      tradeBoostGuard,
      communityBoostGuard,
      eventBannerGuard,
      deliveryGuard,
      ownerPopupGuard,
    ]
  );
}
