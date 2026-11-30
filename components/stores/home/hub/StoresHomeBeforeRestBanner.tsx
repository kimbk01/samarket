"use client";

import { useLayoutEffect, useState } from "react";
import { DeliveryAdBannerCarousel } from "@/components/stores/advertising/DeliveryAdBannerCarousel";
import { BANNER_PLACEMENT_CAPACITY_SSOT } from "@/lib/ads/banner-placement-capacity-ssot";
import { inventoryViewFromKey } from "@/lib/stores/advertising/delivery-ad-banner-contract";
import type { PhysicalBannerResolvedSlide } from "@/lib/stores/load-delivery-ad-physical-banners";
import {
  fetchStoresHomeBannersDeduped,
  peekStoresHomeBannersClientCache,
  type StoresHomeBannersResponse,
} from "@/lib/stores/stores-home-banners-client";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";

const BEFORE_REST_BANNERS_API = "/api/stores/home-before-rest-banners" as const;

/** 넘김 간격 — 이 자리에 따로 정한 값이 없으면 홈 상단 배너와 같은 간격 */
const AUTO_MS =
  BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_INLINE_1.rotationIntervalMs ??
  BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_HERO.rotationIntervalMs;

/**
 * Stage 2 — HOME Banner before rest_stores.
 * Composition slot `homeBannerBeforeRest` owns enable; 판 최대 3개 넘김 (설계 §6 · 2026-12-01).
 * Does not use native rest_stores insertion planner.
 */
export function StoresHomeBeforeRestBanner({ refreshKey = 0 }: { refreshKey?: number }) {
  const [banners, setBanners] = useState<PhysicalBannerResolvedSlide[] | null>(null);

  /**
   * 묶음4 F-06 — 허브 진입 시 prewarm 으로 home-feed 와 병렬 비행이 이미 시작돼 있다.
   * 슬롯 마운트 시 같은 single-flight·30초 캐시에 합류 (home-feed 뒤 순차 fetch 제거).
   * refreshKey(B-08) 변경 = 허브가 시작한 force 비행에 합류.
   */
  /** D1 §4 — 허브 화면 보관대에서 다시 보일 때 60초 안이면 다시 받지 않음 */
  const revisitGate = useHubDataRevisitGate();

  useLayoutEffect(() => {
    const gateKey = String(refreshKey);
    if (revisitGate.isFresh(gateKey)) return;
    let cancelled = false;
    const apply = (json: StoresHomeBannersResponse | null) => {
      if (cancelled) return;
      /** 실패 응답(`{}`·ok=false)은 기록하지 않는다 — 다시 보일 때 다시 받게 (PR #150 Bugbot) */
      if (json?.ok === true) revisitGate.markLoaded(gateKey);
      if (!json?.physicalEnabled) {
        setBanners([]);
        return;
      }
      const list = Array.isArray(json.banners) ? (json.banners as PhysicalBannerResolvedSlide[]) : [];
      setBanners(list.filter((b) => String(b.imageUrl ?? "").trim().length > 0));
    };
    const cached = peekStoresHomeBannersClientCache(BEFORE_REST_BANNERS_API);
    if (cached) {
      apply(cached);
    } else {
      void fetchStoresHomeBannersDeduped(BEFORE_REST_BANNERS_API)
        .then(apply)
        .catch(() => apply(null));
    }
    return () => {
      cancelled = true;
    };
    /** B-08 — 홈 당겨서 새로고침 시 다시 조회 */
  }, [refreshKey, revisitGate]);

  if (banners === null) {
    return (
      <div
        className="hidden"
        data-stores-home-before-rest-banner="loading"
        aria-hidden
      />
    );
  }

  if (banners.length === 0) {
    return <div className="hidden" data-stores-home-before-rest-banner="empty" aria-hidden />;
  }

  const inventory = inventoryViewFromKey("STORES_HOME_INLINE_1");

  return (
    <div
      className="relative w-full"
      data-stores-home-before-rest-banner="banner"
      data-stage2-banner-slot="HOME_BEFORE_REST"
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
