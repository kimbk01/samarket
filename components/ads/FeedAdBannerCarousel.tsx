"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type TouchEvent as ReactTouchEvent,
  type TransitionEvent,
} from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { feedAdRandomSlotAt, feedAdRandomSlotSeed } from "@/lib/ads/feed-ad-random-slots";
import type { FeedAdPublicCampaign, FeedAdPublicSlide } from "@/lib/ads/feed-ad-public-projection";
import {
  FEED_AD_SLIDE_INTERVAL_MS,
  FEED_AD_SLIDE_TRANSITION_MS,
  feedAdBodyClass,
  feedAdChromeBarClass,
  feedAdFrameClass,
  feedAdHeadlineClass,
  feedAdListItemClass,
  feedAdMediaClass,
  feedAdMediaViewportClass,
  type FeedAdHostDensity,
} from "@/lib/ads/feed-ad-geometry";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { recordPromotionContentVisitClient } from "@/lib/platform-promotion-lifecycle/client-record-content-visit";
import { DestinationLink } from "@/components/destination/DestinationLink";
import { FeedAdReportButton } from "@/components/ads/FeedAdReportButton";
import { FEED_AD_COMMUNITY_CREATIVES_PER_AD } from "@/lib/ads/feed-ad-community-card";
import {
  FeedAdCommunityCardOverlay,
  feedAdCommunityCardShellClass,
  pickFeedAdCommunityImage,
  useFeedAdCellSize,
} from "@/components/ads/FeedAdCommunityCard";
import { feedAdDestinationRef } from "@/lib/ads/feed-ad-destination";
import type { DestinationRef } from "@/lib/destination/destination-contract";
import {
  FEED_AD_IMPRESSION_DWELL_MS,
  FEED_AD_IMPRESSION_MIN_RATIO,
  feedAdCreativeIdOfSlide,
  sendFeedAdEvent,
} from "@/lib/ads/feed-ad-event-client";

/**
 * PV-3: 화면이 받는 캠페인 = 서버 공개 투영(`FeedAdPublicCampaign`). 기간·상태·원래 이름은 오지 않는다.
 * (호출처가 아직 `FeedAdCampaignView` 타입으로 들고 있어도 같은 칸만 읽는다 — 광고주 이름은 서버가 정한 `advertiserName` 만.)
 */
type FeedAdCreativeSlide = FeedAdPublicSlide;
export type FeedAdCarouselCampaign = Pick<
  FeedAdPublicCampaign,
  "id" | "placement" | "destinationType" | "destinationId" | "destinationUrl" | "slides"
> & { advertiserName?: string };

/** EVT-05: stored destination → DestinationRef (null = NONE / invalid → no navigation). */
function resolveDestination(c: FeedAdCarouselCampaign, slide?: FeedAdCreativeSlide): DestinationRef | null {
  return feedAdDestinationRef({
    destinationType: slide?.destinationType ?? c.destinationType,
    destinationId: slide?.destinationId || c.destinationId,
    destinationUrl: slide?.destinationUrl || c.destinationUrl,
  });
}

/** One slot item = one campaign's primary reachable creative. */
function primarySlide(c: FeedAdCarouselCampaign): FeedAdCreativeSlide | null {
  return c.slides.find((s) => s.imageUrl.trim()) ?? null;
}

/**
 * In-feed Advertisement sector.
 *
 * Slot contract (community SSOT connect):
 * - Up to 3 **distinct campaigns** left→right (feedAdRandomSlotAt — 정보공유·마켓 공통).
 * - Creative 1–3 on a single campaign ≠ multi-campaign slot items.
 * - Single campaign with multiple creatives keeps existing creative carousel.
 * Empty → null (no reserved height).
 */
export function FeedAdBannerCarousel({
  domain,
  placement,
  categoryId,
  topicSlug,
  slotOrdinal = 0,
  feedSessionId,
  surfaceKey,
  /** Feed-level eligible pool — when set, no per-slot HTTP (FIX-8). */
  campaignPool,
}: {
  domain: "trade" | "community";
  placement: string;
  categoryId?: string;
  topicSlug?: string;
  slotOrdinal?: number;
  feedSessionId?: string;
  surfaceKey?: string;
  campaignPool?: readonly FeedAdCarouselCampaign[] | null;
}) {
  const { t, safeT } = useI18n();
  const [fetchedCampaigns, setFetchedCampaigns] = useState<FeedAdCarouselCampaign[]>([]);
  /** PV-3: 서버가 정한 다음 재조회 시각 — 지나면 다시 부른다(화면이 기간을 판정하지 않음) */
  const [refetchTick, setRefetchTick] = useState(0);
  const density: FeedAdHostDensity = domain === "community" ? "community" : "trade";
  const usePool = Array.isArray(campaignPool);

  const selectedFromPool = useMemo(() => {
    if (!usePool) return null;
    // PV-3: 풀은 서버가 이미 「지금 노출 가능 · 이 위치」만 보냈다 → 자리별 배분만 한다(기간 재검사 없음)
    // 정보공유·마켓 공통 (광고 어드민 통합 설계 §6 · 2026-12-01): 자리 수 = 올림(광고 수 ÷ 3) · 한 자리 최대 3 ·
    // 같은 광고는 한 화면 세션에서 한 자리에만 · 남는 자리는 그리지 않음 — 섞는 시점 = 화면 세션(앱 열기·당겨 새로고침)
    return feedAdRandomSlotAt(
      campaignPool ?? [],
      feedAdRandomSlotSeed({ surfaceKey, placement, categoryId, topicSlug, feedSessionId }),
      slotOrdinal
    );
  }, [
    usePool,
    campaignPool,
    placement,
    categoryId,
    topicSlug,
    slotOrdinal,
    feedSessionId,
    surfaceKey,
  ]);

  useEffect(() => {
    if (usePool) return;
    let cancelled = false;
    const qs = new URLSearchParams({
      domain,
      placement,
      slotOrdinal: String(Math.max(0, Math.floor(slotOrdinal))),
    });
    if (categoryId) qs.set("categoryId", categoryId);
    if (topicSlug) qs.set("topicSlug", topicSlug);
    if (feedSessionId) qs.set("feedSessionId", feedSessionId);
    if (surfaceKey) qs.set("surfaceKey", surfaceKey);
    const key = `feed-ad-active:${qs.toString()}:${refetchTick}`;
    let timer: number | null = null;
    void runSingleFlight(key, async () => {
      const r = await fetch(`/api/feed-ads/active?${qs.toString()}`, {
        credentials: "include",
      });
      return (await r.json()) as {
        campaign?: FeedAdPublicCampaign | null;
        campaigns?: FeedAdPublicCampaign[];
        validUntil?: string | null;
      };
    })
      .then((j) => {
        if (cancelled) return;
        const list =
          Array.isArray(j.campaigns) && j.campaigns.length > 0
            ? j.campaigns
            : j.campaign
              ? [j.campaign]
              : [];
        setFetchedCampaigns(list);
        const until = j.validUntil ? Date.parse(j.validUntil) : NaN;
        if (Number.isFinite(until)) {
          const wait = Math.max(1000, Math.min(until - Date.now() + 500, 2_147_000_000));
          timer = window.setTimeout(() => setRefetchTick((n) => n + 1), wait);
        }
      })
      .catch(() => {
        if (!cancelled) setFetchedCampaigns([]);
      });
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [usePool, domain, placement, categoryId, topicSlug, slotOrdinal, feedSessionId, surfaceKey, refetchTick]);

  const campaigns = usePool ? (selectedFromPool ?? []) : fetchedCampaigns;
  // 광고가 없으면 아무것도 그리지 않는다 — 글 목록이 그대로 이어진다
  if (campaigns.length === 0) return null;

  /**
   * Multi-campaign slot: one primary slide per campaign (L→R).
   * Single campaign: keep creative-slide carousel when 2–3 creatives exist.
   */
  const multiCampaign = campaigns.length > 1;
  const slides: FeedAdCreativeSlide[] = (() => {
    if (multiCampaign) {
      const out: FeedAdCreativeSlide[] = [];
      for (const c of campaigns) {
        const s = primarySlide(c);
        if (!s) continue;
        out.push({
          ...s,
          id: `camp:${c.id}:${s.id}`,
          destinationType: s.destinationType ?? c.destinationType,
          destinationId: s.destinationId || c.destinationId,
          destinationUrl: s.destinationUrl || c.destinationUrl,
          headline: s.headline || (c.advertiserName ?? ""),
        });
      }
      return out;
    }
    const own = (campaigns[0]?.slides.filter((s: { imageUrl: string }) => s.imageUrl.trim()) ?? []).slice();
    // 라운지 광고 1개 = 그림 1장 (Owner 2026-11-30) — 한 자리의 넘김은 서로 다른 광고(최대 3개)로만
    return domain === "community" ? own.slice(0, FEED_AD_COMMUNITY_CREATIVES_PER_AD) : own;
  })();

  if (slides.length === 0) return null;

  const leadCampaign = campaigns[0]!;
  const campaignBySlide: FeedAdCarouselCampaign[] = multiCampaign
    ? campaigns.filter((c) => primarySlide(c) != null).slice(0, slides.length)
    : slides.map(() => leadCampaign);

  return (
    <FeedAdBannerCarouselView
      campaign={leadCampaign}
      campaigns={campaignBySlide}
      slides={slides}
      density={density}
      placement={placement}
      slotOrdinal={Math.max(0, Math.floor(slotOrdinal))}
      feedSessionId={feedSessionId}
      adLabel={safeT("ui_home_feed_ad_label")}
      altFallback={t("ui_home_feed_ad_label")}
    />
  );
}

function FeedAdBannerCarouselView({
  campaign,
  campaigns,
  slides,
  density,
  placement,
  slotOrdinal,
  feedSessionId,
  adLabel,
  altFallback,
}: {
  campaign: FeedAdCarouselCampaign;
  campaigns: FeedAdCarouselCampaign[];
  slides: FeedAdCreativeSlide[];
  density: FeedAdHostDensity;
  placement: string;
  slotOrdinal: number;
  feedSessionId?: string;
  adLabel: string;
  altFallback: string;
}) {
  const { t } = useI18n();
  const multi = slides.length > 1;
  const [trackIndex, setTrackIndex] = useState(0);
  const [transitionOn, setTransitionOn] = useState(true);
  const [inView, setInView] = useState(true);
  /** O-4 노출 기준 — 화면에 50% 이상 */
  const [halfVisible, setHalfVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [reduceMotion, setReduceMotion] = useState(false);
  const rootRef = useRef<HTMLLIElement>(null);
  /** 라운지 배너 칸 실제 크기 → 그림 종류 선택 */
  const [cellRef, cellSize] = useFeedAdCellSize<HTMLDivElement>();
  const loopingRef = useRef(false);
  /** CX-14: 손으로 넘기기 — 배달 히어로와 같은 방식(가로 40px 이상) */
  const touchStartX = useRef<number | null>(null);

  const logicalIndex = multi
    ? trackIndex % slides.length
    : Math.min(trackIndex, slides.length - 1);
  const current = slides[logicalIndex]!;
  const currentCampaign = campaigns[logicalIndex] ?? campaign;
  /**
   * 「광고 · 광고주」 표시는 그림이 반 이상 넘어간 뒤에 바꾼다 — 넘기는 0.4초 동안 앞 광고 그림 위에
   * 다음 광고 이름이 먼저 뜨지 않게 (12-01 태블릿 실기). 노출 기록은 그대로 `currentCampaign` 기준.
   */
  const [labelIndex, setLabelIndex] = useState(logicalIndex);
  /** PV-3 · FB-C17: 광고주 이름은 서버가 정한 표시 이름만 (빈 값 = 「광고」만) */
  const labelCampaign = campaigns[Math.min(labelIndex, campaigns.length - 1)] ?? currentCampaign;
  const advertiserName = (labelCampaign.advertiserName ?? "").trim();
  const labelSlide = slides[Math.min(labelIndex, slides.length - 1)] ?? current;

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduceMotion(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setInView(Boolean(entry?.isIntersecting)),
      { threshold: 0.35 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setHalfVisible(Boolean(entry && entry.intersectionRatio >= FEED_AD_IMPRESSION_MIN_RATIO)),
      { threshold: [0, FEED_AD_IMPRESSION_MIN_RATIO] }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  /** Owner 결정 O-4: 지금 보이는 슬라이드가 50% 이상 · 1초 이어지면 노출 1회 (서버가 1시간 단위로 중복 제거) */
  const currentCampaignId = currentCampaign.id;
  const currentCreativeId = feedAdCreativeIdOfSlide(current.id, currentCampaignId);
  useEffect(() => {
    if (!halfVisible || !pageVisible) return;
    const id = window.setTimeout(() => {
      sendFeedAdEvent({
        eventType: "impression",
        campaignId: currentCampaignId,
        creativeId: currentCreativeId,
        placement,
        feedSessionId,
        slotOrdinal,
      });
    }, FEED_AD_IMPRESSION_DWELL_MS);
    return () => window.clearTimeout(id);
  }, [halfVisible, pageVisible, currentCampaignId, currentCreativeId, placement, feedSessionId, slotOrdinal]);

  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const goToLogical = useCallback(
    (i: number) => {
      if (!multi) return;
      loopingRef.current = false;
      setTransitionOn(!reduceMotion);
      setTrackIndex(((i % slides.length) + slides.length) % slides.length);
    },
    [multi, reduceMotion, slides.length]
  );

  const advance = useCallback(() => {
    if (!multi) return;
    setTransitionOn(!reduceMotion);
    setTrackIndex((prev) => {
      if (reduceMotion) return (prev + 1) % slides.length;
      if (prev >= slides.length) return slides.length;
      return prev + 1;
    });
  }, [multi, reduceMotion, slides.length]);

  /**
   * 자동 넘김 = 화면 안 · 앱 앞 · 동작 줄이기 꺼짐일 때만 (캐러셀 공통 정본).
   * trackIndex 를 넣어 손으로 넘긴 직후 곧바로 또 넘어가지 않게 간격을 다시 센다.
   */
  useEffect(() => {
    if (!multi || !inView || !pageVisible || reduceMotion) return;
    const id = window.setInterval(advance, FEED_AD_SLIDE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [advance, inView, multi, pageVisible, reduceMotion, trackIndex]);

  const onSwipeEnd = useCallback(
    (endX: number | undefined) => {
      const startX = touchStartX.current;
      touchStartX.current = null;
      if (!multi || startX == null || endX == null) return;
      const dx = endX - startX;
      if (Math.abs(dx) < FEED_AD_SWIPE_THRESHOLD_PX) return;
      if (dx < 0) advance();
      else goToLogical(logicalIndex - 1);
    },
    [advance, goToLogical, logicalIndex, multi]
  );

  const onTrackTransitionEnd = useCallback(
    (e: TransitionEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.propertyName !== "transform") return;
      if (!multi || reduceMotion) return;
      if (trackIndex < slides.length) return;
      loopingRef.current = true;
      setTransitionOn(false);
      setTrackIndex(0);
    },
    [multi, reduceMotion, slides.length, trackIndex]
  );

  useEffect(() => {
    if (!transitionOn) {
      setLabelIndex(logicalIndex);
      return;
    }
    const id = window.setTimeout(() => setLabelIndex(logicalIndex), Math.round(FEED_AD_SLIDE_TRANSITION_MS / 2));
    return () => window.clearTimeout(id);
  }, [logicalIndex, transitionOn]);

  /**
   * 마지막 장 다음(맨 앞 복사본)에서 맨 앞으로 되돌리기는 넘김 끝 신호(transitionend)로 한다.
   * 넘기는 도중 탭 전환·화면 밖·앱 뒤로 가기 등으로 그 신호가 오지 않으면 복사본에 멈춘 채 다시 넘어가지 않았다
   * (12-01 Samsung 실기 — 최신순 탭 10초 이상 멈춤). 신호가 없어도 넘김 시간 뒤에 반드시 되돌린다.
   */
  useEffect(() => {
    if (!multi || reduceMotion || trackIndex < slides.length) return;
    const id = window.setTimeout(() => {
      loopingRef.current = true;
      setTransitionOn(false);
      setTrackIndex(0);
    }, FEED_AD_SLIDE_TRANSITION_MS + 80);
    return () => window.clearTimeout(id);
  }, [multi, reduceMotion, slides.length, trackIndex]);

  useLayoutEffect(() => {
    if (!loopingRef.current) return;
    loopingRef.current = false;
    const id = window.requestAnimationFrame(() => setTransitionOn(true));
    return () => window.cancelAnimationFrame(id);
  }, [trackIndex]);

  const translatePct = multi ? -(trackIndex * 100) : 0;
  const trackSlides = multi ? [...slides, slides[0]!] : slides;
  const trackCampaigns = multi ? [...campaigns, campaigns[0]!] : campaigns;

  const swipeHandlers = {
    onTouchStart: (e: ReactTouchEvent) => {
      touchStartX.current = e.changedTouches[0]?.clientX ?? null;
    },
    onTouchEnd: (e: ReactTouchEvent) => onSwipeEnd(e.changedTouches[0]?.clientX),
    onTouchCancel: () => {
      touchStartX.current = null;
    },
  };

  const renderSlideLink = (
    s: FeedAdCreativeSlide,
    i: number,
    imageSrc: string,
    roundedClassName: string,
    /** 라운지 넓은 칸 안전 띠 위치 (v4 §4) — 없으면 가운데 */
    objectPosition?: string
  ) => {
    const camp = trackCampaigns[i] ?? currentCampaign;
    const destination = resolveDestination(camp, s);
    const isClone = multi && i === trackSlides.length - 1 && i > 0;
    return (
      <DestinationLink
        key={isClone ? `${s.id}-loop` : s.id || `slide-${i}`}
        destination={destination}
        className="relative block h-full min-w-0 shrink-0 grow-0 basis-full"
        style={{ flex: "0 0 100%" }}
        tabIndex={i === trackIndex || (isClone && trackIndex === slides.length) ? 0 : -1}
        onNavigate={(ref) => {
          // O-4 클릭 1회 — 이동 전에 보낸다 (keepalive)
          sendFeedAdEvent({
            eventType: "click",
            campaignId: camp.id,
            creativeId: feedAdCreativeIdOfSlide(s.id, camp.id),
            placement,
            feedSessionId,
            slotOrdinal,
          });
          // BANNER TAP only — impression alone does not coordinate.
          if (ref.kind === "event") {
            recordPromotionContentVisitClient({
              hrefOrEventId: ref.eventId,
              sourceChannel: "BANNER",
            });
          }
        }}
      >
        <SamarketThumbnail
          src={imageSrc}
          fill
          roundedClassName={roundedClassName}
          className="!h-full !w-full bg-sam-app"
          objectPosition={objectPosition}
          alt={s.altText || (camp.advertiserName ?? "").trim() || altFallback}
        />
      </DestinationLink>
    );
  };

  const trackStyle = {
    transform: `translate3d(${translatePct}%, 0, 0)`,
    transition: transitionOn ? `transform ${FEED_AD_SLIDE_TRANSITION_MS}ms ease-out` : "none",
    willChange: "transform",
  } as const;

  const dots = multi
    ? slides.map((_, i) => (
        <button
          key={slides[i]!.id || i}
          type="button"
          role="tab"
          aria-selected={i === logicalIndex}
          aria-label={t("ui_delivery_banner_slide_aria", { n: i + 1 })}
          /**
           * 광고 감사 B-5 → 재감사 E-2: 누르는 영역 = 버튼 자체 24×24(서로 겹치지 않음), 점은 안의 6px.
           */
          className="flex h-6 w-6 items-center justify-center"
          onClick={() => goToLogical(i)}
          data-feed-ad-dot={i}
        >
          <span
            aria-hidden
            className={`block h-1.5 w-1.5 rounded-full ${
              density === "community"
                ? i === logicalIndex
                  ? "bg-white"
                  : "bg-white/50"
                : i === logicalIndex
                  ? "bg-sam-primary"
                  : "bg-sam-border"
            }`}
          />
        </button>
      ))
    : null;

  /**
   * 라운지 배너 = 글 카드 1칸 (Owner 「설계대로 구현」 2026-11-30 · `lib/ads/feed-ad-community-card.ts`).
   * 글 목록 격자의 한 칸(`data-feed-grid-item`) — 글 4~6개 다음 바로 다음 칸이라 여러 열 화면에서도 빈칸이 없다.
   * 그림은 칸 크기로 모바일형(2:1)/와이드형(3.6:1)을 골라 꽉 채운다.
   */
  if (density === "community") {
    return (
      <li
        ref={rootRef}
        className="list-none min-w-0 flow-root"
        data-feed-grid-item=""
        data-feed-ad-slot=""
        data-feed-ad-density={density}
        data-feed-ad-slides={String(slides.length)}
        data-feed-ad-campaigns={String(new Set(campaigns.map((c) => c.id)).size)}
        data-feed-ad-image-kind={pickFeedAdCommunityImage(current, cellSize).kind}
        data-feed-ad-image-source={pickFeedAdCommunityImage(current, cellSize).source}
      >
        <div ref={cellRef} className={feedAdCommunityCardShellClass()} data-feed-ad-card="">
          <div
            className="absolute inset-0"
            data-feed-ad-media=""
            data-feed-ad-swipe={multi ? "1" : undefined}
            {...swipeHandlers}
          >
            <div className="flex h-full w-full" data-feed-ad-track="" style={trackStyle} onTransitionEnd={onTrackTransitionEnd}>
              {trackSlides.map((s, i) => {
                const pick = pickFeedAdCommunityImage(s, cellSize);
                return renderSlideLink(s, i, pick.url, "rounded-none", pick.objectPosition);
              })}
            </div>
          </div>
          <FeedAdCommunityCardOverlay
            adLabel={adLabel}
            advertiserName={advertiserName}
            dots={
              dots ? (
                <span className="-my-[9px] flex" role="tablist" aria-label={adLabel}>
                  {dots}
                </span>
              ) : null
            }
          />
        </div>
      </li>
    );
  }

  return (
    <li
      ref={rootRef}
      className={feedAdListItemClass(density)}
      data-feed-ad-slot=""
      data-feed-ad-density={density}
      data-feed-ad-slides={String(slides.length)}
      data-feed-ad-campaigns={String(new Set(campaigns.map((c) => c.id)).size)}
    >
      <div className={feedAdFrameClass(density)}>
        <div className={feedAdChromeBarClass(density)}>
          <FeedAdAdvertiserHeader density={density} advertiserName={advertiserName} adLabel={adLabel} />
          {dots ? (
            <div className="-my-[9px] flex" role="tablist" aria-label={adLabel}>
              {dots}
            </div>
          ) : null}
          <FeedAdReportButton campaignId={labelCampaign.id} />
        </div>
        <div className={feedAdBodyClass(density)}>
          <div
            className={feedAdMediaViewportClass(density)}
            data-feed-ad-media=""
            data-feed-ad-swipe={multi ? "1" : undefined}
            {...swipeHandlers}
          >
            <div className="flex h-full w-full" data-feed-ad-track="" style={trackStyle} onTransitionEnd={onTrackTransitionEnd}>
              {trackSlides.map((s, i) => renderSlideLink(s, i, s.imageUrl, "rounded-ui-rect"))}
            </div>
          </div>
          {labelSlide.headline?.trim() ? (
            <p className={feedAdHeadlineClass(density)}>{labelSlide.headline.trim()}</p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** CX-14: 피드 배너 손으로 넘기기 임계 — 배달 히어로(`StoresHomeHeroBanner`)와 같은 40px */
export const FEED_AD_SWIPE_THRESHOLD_PX = 40;

/**
 * 피드 광고 머리줄 — 고객 화면·어드민 미리보기 공용 (FA-5 · 미리보기 = 고객 화면).
 * 거래: 광고주 첫 글자 동그라미 + 이름 + 「광고」 / 커뮤니티: 이름 + 「광고」 칩 (이름이 없으면 「광고」만).
 */
function FeedAdAdvertiserHeader({
  density,
  advertiserName,
  adLabel,
}: {
  density: FeedAdHostDensity;
  advertiserName: string;
  adLabel: string;
}) {
  return density === "trade" ? (
    /** v5 D4 거래 광고 머리: 광고주(캠페인 이름) 동그라미·이름 14px/700 · 「광고」 12px */
    <span className="flex min-w-0 flex-1 items-center gap-2" data-feed-ad-advertiser="">
      <span
        aria-hidden
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sam-primary-soft text-[14px] font-bold text-sam-primary"
      >
        {(advertiserName[0] ?? adLabel[0] ?? "").toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[14px] font-bold leading-[18px] text-sam-fg">
          {advertiserName || adLabel}
        </span>
        <span className="text-[12px] leading-4 text-sam-muted">{adLabel}</span>
      </span>
    </span>
  ) : (
    /** D-24 (2026-11-04): 커뮤니티도 거래와 같게 광고주 이름 + 「광고」 (이름이 없으면 「광고」만) */
    <span className="flex min-w-0 flex-1 items-center gap-1.5" data-feed-ad-advertiser="">
      {advertiserName ? (
        <span className="truncate sam-text-helper font-semibold text-sam-fg" data-feed-ad-advertiser-name="">
          {advertiserName}
        </span>
      ) : null}
      <span className="shrink-0 rounded bg-sam-app px-1.5 py-0.5 sam-text-helper font-medium text-sam-muted">
        {adLabel}
      </span>
    </span>
  );
}

/** Admin / docs Preview — same frame + media height tokens + 머리줄 as consumer (no fetch). */
export function FeedAdFramePreview({
  density,
  imageUrl,
  headline,
  alt,
  advertiserName,
}: {
  density: FeedAdHostDensity;
  imageUrl: string;
  headline?: string;
  alt?: string;
  /** FA-5: 고객 화면 머리줄에 보일 광고주 이름 (캠페인 이름 · 비면 「광고」만) */
  advertiserName?: string;
}) {
  const { safeT } = useI18n();
  if (!imageUrl.trim()) return null;
  return (
    <div className={feedAdFrameClass(density)} data-feed-ad-preview="" data-feed-ad-density={density}>
      <div className={feedAdChromeBarClass(density)}>
        <FeedAdAdvertiserHeader
          density={density}
          advertiserName={(advertiserName ?? "").trim()}
          adLabel={safeT("ui_home_feed_ad_label")}
        />
        {/* D-17: 고객 화면과 같은 머리줄 — 신고 버튼 자리까지 같게(미리보기는 누르지 않음) */}
        <FeedAdReportButton campaignId="" preview />
      </div>
      <div className={feedAdBodyClass(density)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- admin local/blob preview */}
        <img
          src={imageUrl}
          alt={alt || ""}
          className={`${feedAdMediaClass(density)} rounded-ui-rect`}
        />
        {headline?.trim() ? (
          <p className={feedAdHeadlineClass(density)}>{headline.trim()}</p>
        ) : null}
      </div>
    </div>
  );
}
