"use client";

/**
 * CATEGORY LIST presentation owner — `/stores/browse/[primary]?sub=...`
 * A-VIS SSOT: menu strip (WP5 가로 스크롤 최대 6장 + 더보기) → optional promo → identity → meta → badges.
 * Discovery/ranking/order unchanged; presentation only.
 */

import { storeDisplayStatusLabelKey } from "@/lib/stores/store-display-status-label";
import { deliveryAdTagLabelKey } from "@/lib/stores/advertising/delivery-ad-tag-label";
import { StoreSampleStoreBadge } from "@/components/stores/StoreSampleStoreBadge";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { formatBrowseStoreRowLabels } from "@/lib/stores/browse-store-row-labels";
import { buildBrowseCategoryPromoLine } from "@/lib/stores/build-browse-category-promo-line";
import { formatStoreCardOutOfRangeLabel, resolveStoreListCardBadges } from "@/lib/stores/presentation/resolve-store-list-card-badges";
import { STORES_BROWSE_CATEGORY_PRESENTATION } from "@/lib/stores/stores-browse-category-presentation-spec";
import { useRouter } from "next/navigation";
import { memo, useCallback, useMemo } from "react";
import { StoreBrowseFeaturedMenuSkeleton } from "@/components/stores/browse/StoreBrowseFeaturedMenuSkeleton";
import { FEED_UI } from "@/components/stores/store-feed-tokens";
import type { BrowseFeaturedMenuHydrationPhase } from "@/lib/stores/use-browse-featured-items-hydration";
import { StoreProductThumbnail } from "@/components/stores/common/StoreProductThumbnail";
import { DeliveryAdCustomerAdTag } from "@/components/stores/advertising/DeliveryAdCustomerAdTag";
import {
  deliveryShellEntryBeginNavigation,
  deliveryShellEntryMark,
  deliveryShellEntryScheduleRouterPushStart,
} from "@/lib/dibay/delivery-shell-entry-trace";
import {
  deliveryStoreDetailPrefetch,
  deliveryStoreDetailPrefetchForTap,
} from "@/lib/dibay/delivery-store-detail-prefetch";
import { useDeliveryStoreDetailViewportPrefetch } from "@/lib/dibay/use-delivery-store-detail-viewport-prefetch";
import { markStoreDetailListSeedNavigation } from "@/lib/dibay/store-detail-seed-patch-trace";
import { writeStoreDetailListSeed } from "@/lib/dibay/store-detail-list-seed";
import { storeDetailHrefFromSlug } from "@/lib/dibay/store-detail-href";
import { navigateToDeliveryStoreCard } from "@/lib/navigation/navigate-to-delivery-store-product";
import { buildBrowseCardMenuStrip } from "@/lib/stores/browse-card-menu-strip";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { deliveryMenuVisibleBeginNavSession } from "@/lib/dibay/delivery-menu-visible-trace";
import { deliveryStoreDetailPrewarmAll } from "@/lib/dibay/delivery-store-detail-prewarm";
import { dibayPerfRecordStoreCardNavigationIntent } from "@/lib/dibay/delivery-flow-perf";
import { useDeliverySurfaceLifecycle } from "@/components/delivery/presentation/DeliverySurfaceLifecycle";
import {
  DELIVERY_PERF_TAG_ROUTE_TRANSITION,
  deliveryPerfTraceLog,
} from "@/lib/dibay/delivery-perf-trace";
import { formatMoneyPhp } from "@/lib/utils/format";
import { storeBrowseDeliveryFeeShowsFreeBadge } from "@/lib/stores/store-commerce-extras";
import { commerceExtrasFromBrowseSnapshot } from "@/lib/stores/browse-store-commerce-snapshot";
import {
  storeRowCardDataEqual,
  type StoreRowCardData,
} from "@/components/stores/home/StoreDeliveryRowCard";

export type { StoreRowCardData };

export type StoreBrowseCampaignBenefit = {
  kind: "paid_ad" | "coupon";
  promoLine: string;
  sponsored?: boolean;
  onActivate?: () => void;
};

function reviewLabel(n: number) {
  if (n > 9999) return "9,999+";
  return n.toLocaleString("en-PH");
}

function distLabel(km: number | null | undefined) {
  if (km == null || !Number.isFinite(km)) return null;
  return km < 1 ? `${Math.round(km * 1000)}m` : `${km.toFixed(1)}km`;
}

function BrowseListStraightDistancePinIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 42" width={13} height={17} aria-hidden>
      <path
        d="M16 38C8 24 4 20 4 14a12 12 0 1 1 24 0c0 6-4 10-12 24z"
        fill="var(--sam-danger)"
        stroke="var(--sam-danger)"
        strokeWidth="0.7"
      />
      <circle cx="16" cy="14" r="4.2" fill="white" />
    </svg>
  );
}

function priceLabel(php: number) {
  const safe = Number.isFinite(php) ? Math.max(0, Math.round(php)) : 0;
  return `₱${safe.toLocaleString("en-PH")}`;
}

const SPEC = STORES_BROWSE_CATEGORY_PRESENTATION;
/** SSOT @390 — 사진 줄 기하는 `delivery-components.css` (`.stores-category-menu-strip*`) */
const PROMO_BAR_H = "h-[31.2px]";
const MENU_TILE_RADIUS = "rounded-[2.9px]";

function StoreBrowseCategoryRowCardInner({
  data,
  locale,
  deliveryRideTimeSource = "google",
  featuredMenuHydration = "idle",
  browseStoreId,
  registerBrowseListItem,
  campaignBenefit,
  couponBadgeTitle,
}: {
  data: StoreRowCardData;
  locale: AppLanguageCode;
  deliveryRideTimeSource?: string;
  featuredMenuHydration?: BrowseFeaturedMenuHydrationPhase;
  browseStoreId?: string;
  registerBrowseListItem?: (storeId: string, node: HTMLElement | null) => void;
  campaignBenefit?: StoreBrowseCampaignBenefit;
  couponBadgeTitle?: string | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const browseLifecycle = useDeliverySurfaceLifecycle("browse");
  const browseActive = browseLifecycle === "active";
  const viewportRef = useDeliveryStoreDetailViewportPrefetch(data.slug, browseActive);
  const setListItemRef = useCallback(
    (node: HTMLElement | null) => {
      viewportRef(node);
      const sid = browseStoreId ?? data.storeId;
      if (sid && registerBrowseListItem) {
        registerBrowseListItem(sid, node);
      }
    },
    [viewportRef, browseStoreId, data.storeId, registerBrowseListItem]
  );

  const prefetchStoreDetail = useCallback(
    (
      source: Parameters<typeof deliveryStoreDetailPrefetch>[2],
      opts?: { force?: boolean; focusProductId?: string | null }
    ) => {
      if (!browseActive) return;
      deliveryStoreDetailPrefetch(router, data.slug, source, opts);
    },
    [browseActive, router, data.slug]
  );

  /** WP5 — 사진·더보기 모두 매장 화면 맨 위로 가므로 메뉴 포커스 없이 매장 상세만 예열 */
  const warmFeaturedMenuNavigation = useCallback(
    (source: "pointer_enter" | "pointer_down" | "touch_start") => {
      if (!browseActive) return;
      deliveryStoreDetailPrewarmAll(data.slug, { force: true });
      prefetchStoreDetail(source, { force: true });
    },
    [browseActive, data.slug, prefetchStoreDetail]
  );

  const d = distLabel(data.distanceKm);
  const showBrowseStraightPin = data.showStraightLineMapPin === true && !!d;
  const showPinHaversine = !showBrowseStraightPin && d;
  const distanceOutOfRangeLabel = formatStoreCardOutOfRangeLabel({
    distanceOutOfRange: data.distanceOutOfRange === true,
    maxDeliveryDistanceKm: data.maxDeliveryDistanceKm,
    labelGeneric: t("store_delivery_distance_out_of_range"),
  });

  const rowLabels = useMemo(() => {
    if (!data.commerce) return null;
    return formatBrowseStoreRowLabels(locale, data.commerce, {
      deliveryAvailable: data.deliveryAvailable,
      rideMinutes: data.rideMinutes ?? null,
      routeContextPresent:
        data.straightDistanceKm != null ||
        data.distanceKm != null ||
        data.routeDistanceKm != null,
      deliveryRideTimeSource,
    });
  }, [
    locale,
    data.commerce,
    data.deliveryAvailable,
    data.rideMinutes,
    data.straightDistanceKm,
    data.distanceKm,
    data.routeDistanceKm,
    deliveryRideTimeSource,
  ]);

  const deliveryFeeUi = rowLabels?.deliveryFeeLabel ?? null;
  const deliveryFeeStrikePhp = rowLabels?.deliveryFeeStrikePhp ?? data.deliveryFeeStrikePhp;
  /** CUT 9 — OOR cards must not show ETA as an orderable delivery signal. */
  const timeLabel = distanceOutOfRangeLabel
    ? null
    : rowLabels?.etaLabel?.trim() || null;
  const minOrderLine = rowLabels?.minOrderLabel ?? null;
  const minOrderShort =
    minOrderLine?.includes(":") ? (minOrderLine.split(":").pop()?.trim() ?? null) : null;

  const commerceExtras = data.commerce ? commerceExtrasFromBrowseSnapshot(data.commerce) : null;
  const freeDeliveryProven =
    data.deliveryAvailable &&
    !data.distanceOutOfRange &&
    commerceExtras != null &&
    storeBrowseDeliveryFeeShowsFreeBadge(commerceExtras);

  const promoLine = useMemo(() => {
    if (campaignBenefit?.promoLine?.trim()) return campaignBenefit.promoLine.trim();
    return buildBrowseCategoryPromoLine(locale, data.commerce, rowLabels, {
      deliveryAvailable: data.deliveryAvailable,
    });
  }, [campaignBenefit?.promoLine, locale, data.commerce, rowLabels, data.deliveryAvailable]);

  const statusBadge =
    data.status === "open"
      ? { label: t(storeDisplayStatusLabelKey(data.status)), className: "bg-sam-success-soft text-sam-success" }
      : data.status === "resting"
        ? { label: t(storeDisplayStatusLabelKey(data.status)), className: "bg-sam-warning-soft text-sam-warning" }
        : data.status === "closed"
          ? { label: t(storeDisplayStatusLabelKey(data.status)), className: "bg-sam-surface-muted text-sam-muted" }
          : { label: t(storeDisplayStatusLabelKey(data.status)), className: "bg-sam-warning-soft text-sam-warning" };

  const badgeLabels = resolveStoreListCardBadges({
    statusLabel: statusBadge.label,
    statusClassName: statusBadge.className,
    isFeatured: data.isFeatured,
    recommendedLabel: t("store_badge_recommended"),
    pickupAvailable: data.pickupAvailable,
    pickupLabel: t("store_pickup_available"),
    freeDeliveryProven,
    freeDeliveryLabel: t("store_free_delivery_short"),
    outOfRangeLabel: distanceOutOfRangeLabel,
  });

  const menuStrip = useMemo(
    () => buildBrowseCardMenuStrip(data.featuredItems, SPEC.menuTileVisibleCount),
    [data.featuredItems]
  );

  const showFeaturedMenuSkeleton =
    featuredMenuHydration === "loading" && menuStrip.photos.length === 0;

  /** WP5 — 카드·사진·더보기 모두 매장 화면 맨 위(메뉴 포커스 없음). source 는 계측 구분용. */
  const navigateToStore = useCallback(
    (source: "card" | "featured_menu" | "see_more") => {
      const storeHref = storeDetailHrefFromSlug(data.slug);
      const href = storeHref;
      writeStoreDetailListSeed({
        slug: data.slug,
        store_name: data.nameKo,
        hero_image_url: data.heroBannerImageUrl,
        rating_avg: data.rating,
        review_count: data.reviewCount,
        delivery_available: data.deliveryAvailable,
        pickup_available: data.pickupAvailable,
        tagline: data.tagline,
        region_badge: data.regionBadge,
      });
      deliveryStoreDetailPrewarmAll(data.slug, { force: true });
      deliveryShellEntryBeginNavigation(data.slug);
      deliveryShellEntryScheduleRouterPushStart(data.slug, storeHref);
      navigateToDeliveryStoreCard(router, {
        storeSlug: data.slug,
        href: storeHref,
      });
      const prefetch = deliveryStoreDetailPrefetchForTap(router, data.slug, href);
      markStoreDetailListSeedNavigation(data.slug);
      dibayPerfRecordStoreCardNavigationIntent(data.slug);
      deliveryMenuVisibleBeginNavSession(data.slug);
      deliveryShellEntryMark("card_tap", {
        slug: data.slug,
        prefetch_age_ms: prefetch.age_ms,
        was_prefetched_request: prefetch.was_prefetched_request,
        was_prefetch_ready: prefetch.was_prefetch_ready,
        was_prefetch_inflight: prefetch.was_prefetch_inflight,
        prefetch_request_age_ms: prefetch.prefetch_request_age_ms,
        prefetch_ready_age_ms: prefetch.prefetch_ready_age_ms,
        prefetch_duration_ms: prefetch.prefetch_duration_ms,
        seed_saved: true,
        ...{ tap_surface: source },
      });
      deliveryPerfTraceLog(DELIVERY_PERF_TAG_ROUTE_TRANSITION, {
        event: source === "featured_menu" ? "store_featured_menu_tap" : "store_card_tap",
        slug: data.slug,
      });
    },
    [data, router]
  );

  const onRowPointerWarm = useCallback(() => {
    deliveryStoreDetailPrewarmAll(data.slug);
    prefetchStoreDetail("pointer_enter");
  }, [data.slug, prefetchStoreDetail]);

  const logoUrl = data.profileImageUrl?.trim() || "";

  return (
    <li
      ref={setListItemRef}
      className="list-none select-none border-b border-[var(--delivery-border-light)] bg-[var(--delivery-bg-card)] py-2"
      data-stores-category-row="true"
      data-stores-category-presentation-owner="StoreBrowseCategoryRowCard"
      onPointerEnter={onRowPointerWarm}
      onFocus={onRowPointerWarm}
    >
      <div className="flex flex-col">
        {showFeaturedMenuSkeleton ?
          <div
            className="stores-category-menu-strip"
            data-stores-category-menu-band="true"
            aria-hidden
          >
            <StoreBrowseFeaturedMenuSkeleton variant="category" />
          </div>
        : menuStrip.photos.length > 0 ?
          <div
            className="stores-category-menu-strip"
            data-stores-category-menu-band="true"
            data-stores-category-menu-strip="true"
            aria-label={t("store_featured_menu_image_aria")}
          >
            {menuStrip.photos.map((item, idx) => (
              <button
                key={item.productId}
                type="button"
                aria-label={t("store_row_menu_view_aria", { store: data.nameKo, item: item.name })}
                className="stores-category-menu-strip__item text-left bg-[color:var(--delivery-bg-muted)] transition-opacity duration-120 active:opacity-85"
                onPointerEnter={() => warmFeaturedMenuNavigation("pointer_enter")}
                onPointerDown={() => warmFeaturedMenuNavigation("pointer_down")}
                onTouchStart={() => warmFeaturedMenuNavigation("touch_start")}
                onClick={() => navigateToStore("featured_menu")}
              >
                <StoreProductThumbnail
                  src={item.imageUrl}
                  fill
                  fetchPreset="rowFeatured"
                  roundedClassName="rounded-none"
                  className="h-full w-full"
                  loading={idx < 3 ? "eager" : "lazy"}
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent px-1.5 pb-1 pt-6">
                  <p className="line-clamp-1 text-[12px] font-medium leading-snug text-white">{item.name}</p>
                  <p className="flex min-w-0 items-baseline gap-1 leading-snug text-white">
                    <span className="shrink-0 text-[14px] font-bold">{priceLabel(item.price.currentPhp)}</span>
                    {item.price.originalPhp != null ?
                      <span className="truncate text-[11px] font-medium text-white/75 line-through">
                        {priceLabel(item.price.originalPhp)}
                      </span>
                    : null}
                  </p>
                </div>
              </button>
            ))}
            {menuStrip.showMoreTile ?
              <button
                type="button"
                className="stores-category-menu-strip__item stores-category-menu-strip__more"
                aria-label={t("store_row_store_more_aria", { store: data.nameKo })}
                onPointerDown={() => warmFeaturedMenuNavigation("pointer_down")}
                onTouchStart={() => warmFeaturedMenuNavigation("touch_start")}
                onClick={() => navigateToStore("see_more")}
              >
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-sam-surface text-sam-fg shadow-[var(--sam-shadow-elevated)]"
                  aria-hidden
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <span className="mt-1.5 text-[12px] font-semibold text-[color:var(--delivery-text-muted)]">
                  {t("store_show_more")}
                </span>
              </button>
            : null}
          </div>
        : (
          <button
            type="button"
            className={`stores-category-menu-band flex w-full items-center justify-center ${MENU_TILE_RADIUS} bg-[color:var(--delivery-bg-muted)]`}
            style={{ height: `${SPEC.menuBandHeightPx}px` }}
            aria-label={t("store_row_store_more_aria", { store: data.nameKo })}
            onClick={() => navigateToStore("see_more")}
          >
            <span className="text-[13px] font-semibold text-[color:var(--delivery-text-muted)]">
              {t("store_show_more")}
            </span>
          </button>
        )}

        {promoLine ?
          <div
            className={`flex w-full ${PROMO_BAR_H} items-center px-[10px] text-[12.5px] font-semibold leading-tight ${
              /* UI-06: 글자색은 분기마다 하나만 — 같은 요소에 text-white·text-sam-fg 동시 적용 금지 */
              campaignBenefit ? "bg-signature text-white" : "bg-sam-warning-soft text-sam-fg"
            }`}
            data-stores-category-promo-bar="true"
          >
            <span className="line-clamp-2">{promoLine}</span>
          </div>
        : null}

        <button
          type="button"
          className="block w-full px-[10px] pt-2 text-left transition-[transform,opacity] duration-120 active:scale-[0.985] active:opacity-95"
          onPointerDown={() => {
            deliveryStoreDetailPrewarmAll(data.slug);
            prefetchStoreDetail("pointer_down", { force: true });
          }}
          onTouchStart={() => {
            deliveryStoreDetailPrewarmAll(data.slug);
            prefetchStoreDetail("touch_start", { force: true });
          }}
          onClick={() => navigateToStore("card")}
        >
          <div className="flex min-w-0 items-center gap-2" data-stores-category-identity-row="true">
            {logoUrl ?
              <span
                className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[var(--delivery-border-light)] bg-[color:var(--delivery-bg-muted)]"
                data-stores-category-logo="true"
                aria-hidden
              >
                <SamarketThumbnail src={logoUrl} alt="" fill roundedClassName="rounded-full" fetchDisplayPx={64} className="h-full w-full" />
              </span>
            : null}
            <h3
              className="delivery-store-row__title line-clamp-1 min-w-0 flex-1 text-[14.5px] leading-[1.05] tracking-[-0.01em]"
              data-stores-category-identity="true"
            >
              {data.nameKo}
              <span className={`ml-2 inline-flex items-center gap-1 align-middle text-[14px] font-bold ${FEED_UI.ratingValue}`}>
                <span className={`text-[12.5px] ${FEED_UI.ratingStar}`} aria-hidden>
                  ★
                </span>
                {data.rating.toFixed(1)}
                <span className={FEED_UI.ratingCount}>({reviewLabel(data.reviewCount)})</span>
              </span>
            </h3>
            {/* WP5 — 「광고」 표시는 매장명 줄 오른쪽 끝 */}
            {campaignBenefit?.sponsored ?
              <span className="ml-auto shrink-0">
                <DeliveryAdCustomerAdTag label={t(deliveryAdTagLabelKey(data.isSampleStore))} />
              </span>
            : null}
          </div>
          <StoreSampleStoreBadge isSampleStore={data.isSampleStore} className="mt-1" />

          <div
            className={`mt-1 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 overflow-hidden text-[12.5px] leading-[1.02] ${FEED_UI.metaRow}`}
            data-stores-category-metadata="true"
          >
            {couponBadgeTitle ?
              <span
                className="shrink-0 rounded-full bg-signature/15 px-1.5 py-0.5 text-[10px] font-semibold text-signature"
                data-store-coupon-badge="1"
              >
                {couponBadgeTitle}
              </span>
            : null}
            {timeLabel ?
              <span className={`inline-flex shrink-0 items-center gap-1 ${FEED_UI.metaStrong}`}>
                <svg className="h-3.5 w-3.5 opacity-75" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M12 8v5l3 2"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M12 22a10 10 0 1 0-10-10 10 10 0 0 0 10 10Z"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="truncate">{timeLabel}</span>
              </span>
            : null}
            {timeLabel && (deliveryFeeUi || showBrowseStraightPin || showPinHaversine) ?
              <span className={FEED_UI.metaDot}>·</span>
            : null}
            {distanceOutOfRangeLabel ?
              <span className={`inline-flex shrink-0 items-center font-semibold text-sam-warning`}>
                {distanceOutOfRangeLabel}
              </span>
            : data.deliveryAvailable && deliveryFeeUi ?
              <span className={`inline-flex shrink-0 items-center gap-1 ${FEED_UI.metaStrong}`}>
                {deliveryFeeUi === t("store_free_delivery_applied") ?
                  <span className={FEED_UI.freeDelivery}>{deliveryFeeUi}</span>
                : <span className="font-semibold">{deliveryFeeUi}</span>}
                {deliveryFeeStrikePhp != null && deliveryFeeStrikePhp > 0 ?
                  <span className={FEED_UI.strike}>{formatMoneyPhp(deliveryFeeStrikePhp)}</span>
                : null}
              </span>
            : !data.deliveryAvailable ?
              <span className={FEED_UI.metaStrong}>{t("store_delivery_no_short")}</span>
            : null}
            {(timeLabel || distanceOutOfRangeLabel || deliveryFeeUi || !data.deliveryAvailable) &&
            (showBrowseStraightPin || showPinHaversine) ?
              <span className={FEED_UI.metaDot}>·</span>
            : null}
            {showBrowseStraightPin ?
              <span
                className={`inline-flex shrink-0 items-center gap-0.5 ${FEED_UI.metaStrong}`}
                title={t("store_straight_distance_title")}
              >
                <BrowseListStraightDistancePinIcon className="shrink-0" />
                <span>{d}</span>
              </span>
            : showPinHaversine ?
              <span
                className="inline-flex shrink-0 items-center gap-1 font-medium"
                title={t("store_straight_distance_title")}
              >
                <svg className="h-3.5 w-3.5 opacity-70" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M12 21s7-5.1 7-11a7 7 0 1 0-14 0c0 5.9 7 11 7 11Z"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M12 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {d}
              </span>
            : null}
            {(timeLabel || deliveryFeeUi || showBrowseStraightPin || showPinHaversine) && minOrderShort ?
              <span className={FEED_UI.metaDot}>·</span>
            : null}
            {minOrderShort ?
              <span className="min-w-0 truncate font-normal">
                {t("store_min_order_short")}{" "}
                <span className={FEED_UI.metaStrong}>{minOrderShort}</span>
              </span>
            : null}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-stores-category-badges="true">
            {badgeLabels.map((b) => (
              <span
                key={`${b.kind}-${b.label}`}
                className={`inline-flex h-[21px] items-center rounded-ui-rect px-1.5 text-[11px] font-semibold leading-none ${b.className}`}
              >
                {b.label}
              </span>
            ))}
          </div>
        </button>
      </div>
    </li>
  );
}

export const StoreBrowseCategoryRowCard = memo(
  StoreBrowseCategoryRowCardInner,
  (prev, next) =>
    prev.locale === next.locale &&
    prev.deliveryRideTimeSource === next.deliveryRideTimeSource &&
    prev.featuredMenuHydration === next.featuredMenuHydration &&
    prev.browseStoreId === next.browseStoreId &&
    prev.registerBrowseListItem === next.registerBrowseListItem &&
    prev.campaignBenefit === next.campaignBenefit &&
    prev.couponBadgeTitle === next.couponBadgeTitle &&
    storeRowCardDataEqual(prev.data, next.data)
);

StoreBrowseCategoryRowCard.displayName = "StoreBrowseCategoryRowCard";

export {
  browseItemToRowCard,
  homeFeedToRowCard,
} from "@/components/stores/home/StoreDeliveryRowCard";
