"use client";

import { useEffect, useState } from "react";
import { DeliveryAdBannerCarousel } from "@/components/stores/advertising/DeliveryAdBannerCarousel";
import { BANNER_PLACEMENT_CAPACITY_SSOT } from "@/lib/ads/banner-placement-capacity-ssot";
import { inventoryViewFromKey } from "@/lib/stores/advertising/delivery-ad-banner-contract";
import type { PhysicalBannerResolvedSlide } from "@/lib/stores/load-delivery-ad-physical-banners";
import {
  buildStoresBrowseTopBannersPath,
  fetchStoresBrowseTopBannersDeduped,
  peekStoresBrowseTopBannersClientCache,
  type StoresBrowseTopBannersResponse,
} from "@/lib/stores/stores-browse-top-banners-client";

function resolveBrowseTopBannerSlides(
  json: StoresBrowseTopBannersResponse | null
): PhysicalBannerResolvedSlide[] {
  if (!json?.physicalEnabled) return [];
  const list = Array.isArray(json.banners) ? json.banners : [];
  return list.filter((b) => String(b.imageUrl ?? "").trim().length > 0);
}

/** 넘김 간격 — 이 자리에 따로 정한 값이 없으면 홈 상단 배너와 같은 간격 */
const AUTO_MS =
  BANNER_PLACEMENT_CAPACITY_SSOT.STORES_CATEGORY_TOP.rotationIntervalMs ??
  BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_HERO.rotationIntervalMs;

/**
 * Stage 2 — BROWSE top_context Banner (PRIMARY/SECONDARY).
 * Category policy `bannerAds` owns enable (separate from native `adEnabled`).
 * Fixed once per surface — does not repeat on organic continuation. 판 최대 3개 넘김 (설계 §6 · 2026-12-01).
 */
export function StoresBrowseTopBanner({
  primarySlug,
  subSlug,
}: {
  primarySlug: string;
  subSlug: string | null;
}) {
  const path = buildStoresBrowseTopBannersPath(primarySlug, subSlug);
  /** v4 W3 PERF-14 — TTL 캐시가 있으면 첫 렌더에 바로 그린다 */
  const [banners, setBanners] = useState<PhysicalBannerResolvedSlide[] | null>(() => {
    const cached = peekStoresBrowseTopBannersClientCache(path);
    return cached ? resolveBrowseTopBannerSlides(cached) : null;
  });

  useEffect(() => {
    let cancelled = false;
    const cached = peekStoresBrowseTopBannersClientCache(path);
    if (cached) {
      setBanners(resolveBrowseTopBannerSlides(cached));
      return;
    }
    void fetchStoresBrowseTopBannersDeduped(path)
      .then((json) => {
        if (!cancelled) setBanners(resolveBrowseTopBannerSlides(json));
      })
      .catch(() => {
        if (!cancelled) setBanners([]);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  if (banners === null) {
    return (
      <div className="hidden" data-stores-browse-top-banner="loading" aria-hidden />
    );
  }

  if (banners.length === 0) {
    return <div className="hidden" data-stores-browse-top-banner="empty" aria-hidden />;
  }

  const inventory = inventoryViewFromKey("STORES_CATEGORY_TOP");

  return (
    <div
      className="relative w-full px-[var(--delivery-page-x)]"
      data-stores-browse-top-banner="banner"
      data-stage2-banner-slot="BROWSE_TOP"
      data-stage2-banner-aspect="2/1"
      data-stage2-banner-continuation="fixed_once_per_surface"
      data-stage2-banner-count={banners.length}
    >
      {/* 광고 어드민 통합 설계 §6 (2026-12-01): 판 개수(최대 3)만큼 넘김 — 홈 상단 배너와 같은 넘김 */}
      <DeliveryAdBannerCarousel
        slides={banners}
        inventory={inventory}
        autoMs={AUTO_MS}
        onAssetError={(failedId) => {
          // ADC-09: 이미지가 깨진 배너는 슬롯에서 제외 (대체 이미지 + 「광고」 라벨 노출 금지)
          setBanners((prev) => (prev ? prev.filter((b) => b.id !== failedId) : prev));
        }}
      />
    </div>
  );
}
