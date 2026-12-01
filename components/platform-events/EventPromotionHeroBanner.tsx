"use client";

import { useEffect, useMemo, useState } from "react";
import { DeliveryAdBanner } from "@/components/stores/advertising/DeliveryAdBanner";
import { inventoryViewFromKey } from "@/lib/stores/advertising/delivery-ad-banner-contract";
import {
  EVENT_HERO_BANNER_MAX,
  EVENT_HERO_BANNER_ROTATE_MS,
  type EventHeroBannerRuntimeItem,
} from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { recordPromotionContentVisitClient } from "@/lib/platform-promotion-lifecycle/client-record-content-visit";

type Props = {
  placement: "TRADE_HOME" | "COMMUNITY_HOME";
};

/**
 * Event-owned HERO banner host.
 * Geometry: DeliveryAdBanner STORES_HOME_HERO (39:16).
 * Data: Distribution SSOT only. No Delivery billing / exposureToken.
 * 광고 설계 v4 결정 10-4 (2026-12-01): 켜진 배너 최대 3개를 4초마다 넘긴다. 1개면 예전과 같은 한 장 그림(넘김·점 없음).
 */
export function EventPromotionHeroBanner({ placement }: Props) {
  const [items, setItems] = useState<EventHeroBannerRuntimeItem[]>([]);
  const inventory = useMemo(() => inventoryViewFromKey("STORES_HOME_HERO"), []);

  /** D1 §4 — 허브 화면 보관대에서 다시 보일 때 60초 안이면 다시 받지 않음 */
  const revisitGate = useHubDataRevisitGate();

  useEffect(() => {
    if (revisitGate.isFresh(placement)) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/platform-events/hero-banners?placement=${encodeURIComponent(placement)}`,
          { credentials: "same-origin" }
        );
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          items?: EventHeroBannerRuntimeItem[];
        };
        if (!cancelled && json.ok) {
          setItems(json.items ?? []);
          revisitGate.markLoaded(placement);
        }
      } catch {
        if (!cancelled) setItems([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [placement, revisitGate]);

  const slides = useMemo(() => items.filter((x) => Boolean(x.imageUrl)).slice(0, EVENT_HERO_BANNER_MAX), [items]);
  const slideCount = slides.length;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  /** 넘김은 화면이 보일 때 · 동작 줄이기 꺼짐일 때만 (DIPICK 배너 넘김과 같은 조건) */
  useEffect(() => {
    if (slideCount <= 1 || typeof document === "undefined") return;
    const reduce =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const apply = () => setPaused(document.visibilityState !== "visible" || Boolean(reduce?.matches));
    apply();
    document.addEventListener("visibilitychange", apply);
    return () => document.removeEventListener("visibilitychange", apply);
  }, [slideCount]);

  useEffect(() => {
    if (slideCount <= 1 || paused) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % slideCount), EVENT_HERO_BANNER_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [slideCount, paused]);

  const item = slideCount > 0 ? slides[index % slideCount] : undefined;
  if (!item?.imageUrl) return null;

  return (
    <div
      className={slideCount > 1 ? "relative w-full" : "w-full"}
      data-event-promotion-hero-banner="1"
      data-presentation="HERO_BANNER"
      data-placement={placement}
      data-paid-side-effect="0"
      data-event-hero-count={slideCount > 1 ? slideCount : undefined}
    >
      <DeliveryAdBanner
        // 판마다 새 인스턴스 — 누름 기록이 그 판(배포) 단위로 남는다
        key={item.distributionId}
        inventory={inventory}
        creative={{
          assetUrl: item.imageUrl,
          headline: item.headline,
          alt: item.headline,
        }}
        destination={{ href: item.href, ctaLabel: null }}
        adLabel="dibaY"
        renderContext="customer"
        campaignId={item.distributionId}
        exposureToken={null}
        onBeforeNavigate={() => {
          recordPromotionContentVisitClient({
            hrefOrEventId: item.href,
            sourceChannel: "BANNER",
            distributionId: item.distributionId,
          });
        }}
      />
      {slideCount > 1 ? (
        <div
          className="pointer-events-none absolute bottom-2 left-0 right-0 flex justify-center gap-1.5"
          data-event-hero-dots="1"
          aria-hidden
        >
          {slides.map((s, i) => (
            <span
              key={s.distributionId}
              className={`block h-2 w-2 rounded-full ${i === index % slideCount ? "bg-white shadow" : "bg-white/50"}`}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
