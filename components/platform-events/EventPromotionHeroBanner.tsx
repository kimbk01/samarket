"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent } from "react";
import { DeliveryAdBanner } from "@/components/stores/advertising/DeliveryAdBanner";
import { inventoryViewFromKey } from "@/lib/stores/advertising/delivery-ad-banner-contract";
import {
  EVENT_HERO_BANNER_MAX,
  EVENT_HERO_BANNER_ROTATE_MS,
  type EventHeroBannerRuntimeItem,
} from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { recordPromotionContentVisitClient } from "@/lib/platform-promotion-lifecycle/client-record-content-visit";
import { FEED_AD_SWIPE_THRESHOLD_PX } from "@/components/ads/FeedAdBannerCarousel";
import { feedAdPoolRefreshDelayMs } from "@/lib/ads/feed-ad-public-projection";
import { FEED_AD_POOL_RESUME_MIN_HIDDEN_MS } from "@/lib/ads/use-feed-ad-pool";
import { registerAppResumeTask } from "@/lib/app-resume/app-resume-coordinator.client";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { rememberLoungeEventHeroSlot, useLoungeEventHeroSlot } from "@/lib/lounge/lounge-first-fold-memory";
import { LoungeEventHeroSlotPlaceholder } from "@/components/community/LoungeEventHeroSlotPlaceholder";

type Props = {
  placement: "TRADE_HOME" | "COMMUNITY_HOME";
  /** 화면의 당겨서 새로고침 차례 — 바뀌면 다시 받는다(피드 배너와 같은 규칙 · 광고 감사 2026-12-01) */
  refreshSignal?: number;
};

/**
 * Event-owned HERO banner host.
 * Geometry: DeliveryAdBanner STORES_HOME_HERO (39:16).
 * Data: Distribution SSOT only. No Delivery billing / exposureToken.
 * 광고 설계 v4 결정 10-4 (2026-12-01): 켜진 배너 최대 3개를 4초마다 넘긴다. 1개면 예전과 같은 한 장 그림(넘김·점 없음).
 */
export function EventPromotionHeroBanner({ placement, refreshSignal = 0 }: Props) {
  const [items, setItems] = useState<EventHeroBannerRuntimeItem[]>([]);
  /** 첫 응답(또는 실패)을 받았나 — 그 전에는 지난번 배너가 있었으면 같은 비율 칸을 잡아 둔다(감사 L4) */
  const [loaded, setLoaded] = useState(false);
  const rememberedSlot = useLoungeEventHeroSlot(placement);
  const inventory = useMemo(() => inventoryViewFromKey("STORES_HOME_HERO"), []);

  /** D1 §4 — 허브 화면 보관대에서 다시 보일 때 60초 안이면 다시 받지 않음 */
  const revisitGate = useHubDataRevisitGate();
  /**
   * 광고 감사 2026-12-01: 다시 받기 차례 — 이벤트 종료 시각(validUntil) · 앱 60초 이상 숨김 뒤 복귀 · 당겨서 새로고침.
   * 예전에는 처음 그릴 때 1번만 받아, 끝난·꺼진 이벤트 배너가 열린 화면에 남고 누르면 끝난 이벤트 상세로 갔다.
   */
  const [reloadTick, setReloadTick] = useState(0);
  const forceReload = useCallback(() => {
    revisitGate.reset();
    setReloadTick((n) => n + 1);
  }, [revisitGate]);
  const lastRefreshSignalRef = useRef(refreshSignal);
  useEffect(() => {
    if (lastRefreshSignalRef.current === refreshSignal) return;
    lastRefreshSignalRef.current = refreshSignal;
    forceReload();
  }, [refreshSignal, forceReload]);
  useEffect(
    () =>
      registerAppResumeTask({
        id: `event-hero-banners-resume:${placement}`,
        lane: "background",
        auth: "none",
        minHiddenMs: FEED_AD_POOL_RESUME_MIN_HIDDEN_MS,
        run: () => forceReload(),
      }),
    [placement, forceReload]
  );

  useEffect(() => {
    const force = reloadTick > 0;
    if (!force && revisitGate.isFresh(placement)) {
      setLoaded(true);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    void (async () => {
      try {
        // 같은 위치 요청이 겹치면(앱 복귀 작업 + 당김·섞기 차례가 한꺼번에 올 때) 하나만 나간다(재감사)
        const json = await runSingleFlight(
          `event-hero-banners:${placement}${force ? ":reload" : ""}`,
          async () => {
            const res = await fetch(`/api/platform-events/hero-banners?placement=${encodeURIComponent(placement)}`, {
              credentials: "same-origin",
              ...(force ? { cache: "reload" as RequestCache } : {}),
            });
            return (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              items?: EventHeroBannerRuntimeItem[];
              validUntil?: string | null;
            };
          }
        );
        if (!cancelled && !json.ok) setLoaded(true);
        if (!cancelled && json.ok) {
          setItems(json.items ?? []);
          setLoaded(true);
          rememberLoungeEventHeroSlot(placement, (json.items ?? []).some((x) => Boolean(x.imageUrl)));
          revisitGate.markLoaded(placement);
          const delay = feedAdPoolRefreshDelayMs(json.validUntil);
          if (delay != null) timer = setTimeout(() => setReloadTick((n) => n + 1), delay);
        }
      } catch {
        if (!cancelled) {
          setItems([]);
          setLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [placement, revisitGate, reloadTick]);

  const slides = useMemo(() => items.filter((x) => Boolean(x.imageUrl)).slice(0, EVENT_HERO_BANNER_MAX), [items]);
  const slideCount = slides.length;
  const [index, setIndex] = useState(0);
  const [pageVisible, setPageVisible] = useState(true);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [inView, setInView] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const touchStartX = useRef<number | null>(null);

  /**
   * 마스터 SSOT §3 「캐러셀」(광고 감사 2026-12-01): 손으로 넘길 수 있고, 자동 넘김은 화면 밖·앱 뒤·동작 줄이기에서 멈춘다.
   * 예전에는 화면 밖에서도 넘어가고, 손으로 넘길 수 없고, 동작 줄이기 변경은 화면이 다시 보일 때까지 반영되지 않았다.
   * 조건 값은 피드 배너 넘김(`FeedAdBannerCarousel`)과 같다(화면 안 35% · 손 넘김 40px).
   */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduceMotion(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [slideCount]);

  const paused = !pageVisible || reduceMotion || !inView;
  useEffect(() => {
    if (slideCount <= 1 || paused) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % slideCount), EVENT_HERO_BANNER_ROTATE_MS);
    return () => window.clearInterval(id);
    // index 를 넣어 손으로 넘긴 직후 곧바로 또 넘어가지 않게 간격을 다시 센다
  }, [slideCount, paused, index]);

  const onTouchStart = useCallback((e: ReactTouchEvent) => {
    touchStartX.current = e.changedTouches[0]?.clientX ?? null;
  }, []);
  const onTouchEnd = useCallback(
    (e: ReactTouchEvent) => {
      const startX = touchStartX.current;
      touchStartX.current = null;
      const endX = e.changedTouches[0]?.clientX;
      if (slideCount <= 1 || startX == null || endX == null) return;
      const dx = endX - startX;
      if (Math.abs(dx) < FEED_AD_SWIPE_THRESHOLD_PX) return;
      setIndex((i) => (dx < 0 ? (i + 1) % slideCount : (i - 1 + slideCount) % slideCount));
    },
    [slideCount]
  );

  const item = slideCount > 0 ? slides[index % slideCount] : undefined;
  if (!item?.imageUrl) return !loaded && rememberedSlot ? <LoungeEventHeroSlotPlaceholder /> : null;

  return (
    <div
      ref={rootRef}
      onTouchStart={slideCount > 1 ? onTouchStart : undefined}
      onTouchEnd={slideCount > 1 ? onTouchEnd : undefined}
      onTouchCancel={
        slideCount > 1
          ? () => {
              touchStartX.current = null;
            }
          : undefined
      }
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
