"use client";

/**
 * 광고 쓰기 권한 확인 — 하나뿐인 정의 (광고 상세 · 전체 광고 목록 공용).
 * 쓰기 권한 = ads 키 (접근표 `/admin/advertising/ads` action). 배달 광고·매장 팝업은 business 키를 처리기가 판정한다(여기서는 통과).
 * 상위노출은 옛 화면 접근표(같은 ads 키) · 이벤트 배너는 옛 이벤트 배너 화면 접근표(같은 ads 키).
 */
import { useCallback } from "react";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";

export function adsConsoleIsBusinessKind(kind: AdsConsoleKind): boolean {
  return kind === "delivery_banner" || kind === "delivery_sponsored" || kind === "popup_owner";
}

/** 종류 → 쓰기 가능 여부 (막히면 안내를 띄우고 false) */
export function useAdsConsoleWriteGuard(): (kind: AdsConsoleKind) => boolean {
  const adsGuard = useAdminWriteGuard("/admin/advertising/ads");
  const tradeBoostGuard = useAdminWriteGuard("/admin/trade/promotions");
  const communityBoostGuard = useAdminWriteGuard("/admin/community/promotions");
  const eventBannerGuard = useAdminWriteGuard("/admin/platform-promotion/banners");
  return useCallback(
    (kind: AdsConsoleKind) => {
      if (adsConsoleIsBusinessKind(kind)) return true;
      const g =
        kind === "trade_promotion"
          ? tradeBoostGuard
          : kind === "community_promotion"
            ? communityBoostGuard
            : kind === "event_hero" || kind === "feed_event"
              ? eventBannerGuard
              : adsGuard;
      return g.guard();
    },
    [adsGuard, tradeBoostGuard, communityBoostGuard, eventBannerGuard]
  );
}
