"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DeliveryAdBanner } from "@/components/stores/advertising/DeliveryAdBanner";
import type { DeliveryAdBannerInventoryView } from "@/lib/stores/advertising/delivery-ad-banner-contract";

/** 배너 한 판 — 홈 상단·홈 중간·업종 상단 응답 슬라이드의 공통 칸 */
export type DeliveryAdBannerCarouselSlide = {
  id: string;
  imageUrl: string;
  title: string | null;
  subtitle: string | null;
  ctaHref: string;
  exposureToken?: string | null;
  isSampleStore?: boolean;
};

/** 한 자리에 넘기는 판 최대 수 (광고 어드민 통합 설계 §6 — DIPICK 홈 중간·업종 상단 최대 3) */
export const DELIVERY_AD_BANNER_CAROUSEL_MAX = 3;

/** 손으로 넘기기 임계 — 홈 상단 배너(`StoresHomeHeroBanner`)와 같은 40px */
const SWIPE_THRESHOLD_PX = 40;

/**
 * DIPICK 배너 넘김 — 홈 상단 배너(`StoresHomeHeroBanner`)와 같은 동작(자동 넘김·손으로 넘기기·점·우→좌 360ms 효과)을
 * 홈 중간(`STORES_HOME_INLINE_1`)·업종 상단(`STORES_CATEGORY_TOP`)에 쓴다 (광고 어드민 통합 설계 §6 · 2026-12-01:
 * 「판 개수(최대 3)만큼 넘김 — 지금 1장만 그려 돈 낸 2·3번째가 안 나오는 결함 수정」).
 *
 * - 광고 인스턴스는 지금 판 1개만 (ADC-03 노출 세션 분리) — 나가는 판은 집계 없는 그림으로만 밀려난다.
 * - 자동 넘김 = 화면 안 · 앱 앞 · 동작 줄이기 꺼짐일 때만.
 * - 판이 0개면 아무것도 그리지 않는다(호출처가 빈 자리 처리).
 */
export function DeliveryAdBannerCarousel({
  slides: slidesIn,
  inventory,
  autoMs,
  dotsRequired = true,
  onAssetError,
}: {
  slides: readonly DeliveryAdBannerCarouselSlide[];
  inventory: DeliveryAdBannerInventoryView;
  autoMs: number;
  dotsRequired?: boolean;
  /** ADC-09: 그림이 깨진 판은 호출처가 목록에서 뺀다 */
  onAssetError: (slideId: string) => void;
}) {
  const { t } = useI18n();
  const slides = slidesIn.slice(0, DELIVERY_AD_BANNER_CAROUSEL_MAX);
  const slideCount = slides.length;
  const [index, setIndex] = useState(0);
  const [transition, setTransition] = useState<{ fromId: string; fromUrl: string; dir: "next" | "prev"; seq: number } | null>(
    null
  );
  const touchStartX = useRef<number | null>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const [reduceMotion, setReduceMotion] = useState(false);

  const currentIndex = slideCount > 0 ? Math.min(index, slideCount - 1) : 0;
  const slide = slideCount > 0 ? slides[currentIndex]! : null;

  const goTo = useCallback(
    (nextIndex: number, dir: "next" | "prev") => {
      if (slideCount <= 1) return;
      const current = slides[currentIndex];
      const target = ((nextIndex % slideCount) + slideCount) % slideCount;
      if (!current || target === currentIndex) return;
      setTransition((prev) => ({ fromId: current.id, fromUrl: current.imageUrl, dir, seq: (prev?.seq ?? 0) + 1 }));
      setIndex(target);
    },
    [slides, currentIndex, slideCount]
  );

  const advance = useCallback(() => {
    goTo(currentIndex + 1, "next");
  }, [goTo, currentIndex]);

  useEffect(() => {
    if (!transition) return;
    const id = window.setTimeout(() => setTransition(null), 380);
    return () => window.clearTimeout(id);
  }, [transition]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduceMotion(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    if (!rootEl || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), {
      threshold: 0.35,
    });
    io.observe(rootEl);
    return () => io.disconnect();
  }, [rootEl]);

  useEffect(() => {
    if (slideCount <= 1 || !inView || !pageVisible || reduceMotion) return;
    const id = window.setInterval(advance, autoMs);
    return () => window.clearInterval(id);
  }, [advance, autoMs, slideCount, currentIndex, inView, pageVisible, reduceMotion]);

  if (!slide) return null;

  const sliding = transition != null && transition.fromId !== slide.id;

  return (
    <div
      ref={setRootEl}
      className="relative"
      data-delivery-ad-banner-carousel=""
      data-delivery-ad-banner-carousel-count={slideCount}
      onTouchStart={(e) => {
        touchStartX.current = e.changedTouches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (slideCount <= 1 || touchStartX.current == null) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const dx = endX - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return;
        if (dx < 0) goTo(currentIndex + 1, "next");
        else goTo(currentIndex - 1, "prev");
      }}
      onTouchCancel={() => {
        touchStartX.current = null;
      }}
    >
      <div className="relative overflow-hidden rounded-[var(--delivery-radius)]">
        {sliding ? (
          // eslint-disable-next-line @next/next/no-img-element -- 나가는 판 시각 효과 전용(집계·클릭 없음)
          <img
            key={`out-${transition.seq}`}
            src={transition.fromUrl}
            alt=""
            aria-hidden
            className={`pointer-events-none absolute inset-0 z-[1] h-full w-full object-cover ${
              transition.dir === "next" ? "stores-home-hero-slide-out-next" : "stores-home-hero-slide-out-prev"
            }`}
          />
        ) : null}
        <div
          key={`in-${slide.id}-${transition?.seq ?? 0}`}
          className={
            sliding
              ? transition.dir === "next"
                ? "stores-home-hero-slide-in-next"
                : "stores-home-hero-slide-in-prev"
              : undefined
          }
        >
          <DeliveryAdBanner
            // ADC-03: 판마다 새 인스턴스 — 노출 관찰·클릭 세션이 판(광고) 단위로 분리
            key={slide.id}
            inventory={inventory}
            creative={{
              assetUrl: slide.imageUrl,
              headline: slide.title,
              subcopy: slide.subtitle,
              alt: slide.title,
            }}
            destination={{ href: slide.ctaHref }}
            adLabel={slide.isSampleStore ? t("store_insertion_sample_ad") : t("store_insertion_sponsored")}
            renderContext="customer"
            campaignId={slide.id}
            exposureToken={slide.exposureToken}
            onAssetError={() => onAssetError(slide.id)}
          />
        </div>
      </div>
      {dotsRequired && slideCount > 1 ? (
        <div
          className="pointer-events-none absolute bottom-0 left-0 right-0 z-[2] flex justify-center"
          data-delivery-ad-banner-carousel-dots=""
          role="tablist"
          aria-label={t("ui_delivery_banner_slides_aria")}
        >
          {slides.map((b, i) => {
            const selected = i === currentIndex;
            return (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={t("ui_delivery_banner_slide_aria", { n: i + 1 })}
                className="pointer-events-auto group flex h-6 w-6 items-center justify-center"
                onClick={() => goTo(i, i > currentIndex ? "next" : "prev")}
              >
                <span
                  aria-hidden
                  className={`block h-2 w-2 rounded-full transition ${
                    selected ? "bg-white shadow" : "bg-white/50 group-hover:bg-white/80"
                  }`}
                />
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
