"use client";
import {
  isDeliveryRecruiting,
  isDeliveryRecruitingReviewer,
  useDeliveryLaunchState,
} from "@/lib/delivery/launch/use-delivery-launch-state";
import { shouldReleaseStoreMenuFocusEntry } from "@/lib/stores/store-menu-focus-entry-release";
import { resolveStoreSalesBlockedReason } from "@/lib/stores/store-detail-order-gate";
import { useRegionViewerUserId } from "@/hooks/useRegionViewerUserId";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useDibayShareSheet } from "@/components/share/use-dibay-share-sheet";
import { buildShareUrl } from "@/lib/share/share-url";

import type { ReactNode } from "react";
import { dibayImageViewerItemsFromUrls } from "@/lib/ui/dibay-image-viewer-items";
import { StoreOwnerBannerCarousel } from "@/components/stores/StoreOwnerBannerCarousel";
import { StoreOwnerNoticeCards } from "@/components/stores/StoreOwnerNoticeCards";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { navigateToDeliveryStoreProduct } from "@/lib/navigation/navigate-to-delivery-store-product";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRefetchOnPageShowRestore } from "@/lib/ui/use-refetch-on-page-show";
import {
  type AddStoreCartLineInput,
  useStoreCommerceCartActionsOptional,
} from "@/contexts/StoreCommerceCartContext";
import { openStoreCartConflict } from "@/lib/stores/store-cart-conflict-ui-store";
import { storeCartConflictExistingFromBlockedAdd } from "@/lib/stores/store-cart-conflict-meta";
import type { StorePublicFulfillmentMode } from "@/components/stores/StoreDetailStorefrontPanel";
import { StoreDetailCartChrome } from "@/components/stores/detail/StoreDetailCartChrome";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/components/addresses/MandatoryAddressGate";
import {
  fetchStoreDeliveryServiceabilityClient,
  isDeliveryDistanceOrderBlocked,
} from "@/lib/stores/fetch-store-delivery-serviceability-client";
import { isDeliveryOrderingBlockedByServiceability } from "@/lib/stores/delivery-ordering-eligibility";
import { buildDeliveryAddressesHrefFromPath } from "@/lib/addresses/mypage-addresses-return-to";
import { StoreDetailQuickShell } from "@/components/stores/StoreDetailQuickShell";
import { StoreDetailDeferredInfoSection } from "@/components/stores/store-detail/StoreDetailDeferredInfoSection";
import { StoreDetailMenusSection } from "@/components/stores/store-detail/StoreDetailMenusSection";
import { StoreReviewsSlidePanel } from "@/components/stores/store-detail/StoreReviewsSlidePanel";
import type { StoreMenuReviewRailProduct } from "@/components/stores/StoreMenuReviewFlowLink";
import type { StoreReviewsPanelOpenOptions } from "@/lib/stores/store-reviews-panel-open";
import { buildStoreMenuReviewRailProducts } from "@/lib/stores/build-store-menu-review-rail-products";
import { StoreDetailSummarySection } from "@/components/stores/store-detail/StoreDetailSummarySection";
import {
  groupStoreProductsByMenuSectionModel,
  findMenuSectionIndexForProduct,
  pinFocusedProductInMenuSections,
  type StoreDetailProductCard,
} from "@/lib/stores/group-store-products-by-menu";
import { storeMenuFocusEntryNeedsPreparation } from "@/lib/dibay/store-menu-focus-entry";
import {
  clearStoreMenuFocusEntryIntent,
  peekStoreMenuFocusEntryIntent,
} from "@/lib/dibay/store-menu-focus-entry-intent";
import {
  isStoreDetailReadyToReveal,
  STORE_DETAIL_DATA_READY_EVENT,
  type StoreDetailReadyInputs,
} from "@/lib/dibay/store-detail-ready-authority";
import { deliveryPresentationMarkEvent } from "@/lib/dibay/delivery-presentation-evidence";
import { isFeaturedEntryScrollPrepareActive } from "@/lib/dibay/featured-entry-position-authority";
import { resolveStoreDetailChromePortalTarget } from "@/lib/dibay/delivery-store-chrome-portal-contract";
import { useDeliveryStoreChromeHost } from "@/components/delivery/presentation/DeliveryStoreChromeHostContext";
import {
  occupancyAuditHeaderPortalInline,
  occupancyAuditTabsPortalInline,
  readDeliveryOccupancyAuditMode,
} from "@/lib/dibay/delivery-occupancy-audit-mode";
import { markFeaturedO3Reservation } from "@/lib/dibay/featured-o3-reservation-evidence";
import { useDeliveryPresentationApi } from "@/components/delivery/presentation/DeliveryPresentationShell";
import { useDeliverySurfaceLifecycle } from "@/components/delivery/presentation/DeliverySurfaceLifecycle";
import { localizeMenuSectionHeadings } from "@/lib/stores/localize-menu-section-headings";
import {
  resolveStoreDetailCtaEntryTarget,
  STORE_DETAIL_PROMO_ANCHOR_ID,
} from "@/lib/stores/store-detail-cta-entry-target";
import { formatStorePickupAddressLines } from "@/lib/stores/store-location-label";
import { decodeSlugSegment, isStoreSlugOrderMenuRoot } from "@/lib/stores/store-consumer-route";
import { useStoreDetailMenuTabsViewport } from "@/lib/stores/use-store-detail-menu-tabs-viewport";
import { useStoreDetailScrollRootScroll } from "@/lib/stores/use-store-detail-scroll-root-scroll";
import { consumeStoreDetailMenuSearchOpen } from "@/lib/dibay/store-detail-nav-intent";
import {
  getStoreDetailAppScrollRoot,
  getStoreDetailScrollTop,
  setStoreDetailScrollTop,
} from "@/lib/ui/store-detail-scroll-root";
import { STORE_HERO_RUBBER_STRETCH_ATTR } from "@/lib/ui/rubber-band-gesture";
import { readStoreDetailFixedHeaderOffsetPxCached } from "@/lib/ui/store-detail-viewport-metrics";
import { parseCommerceExtrasFromHoursJson } from "@/lib/stores/store-commerce-extras";
import {
  readAutoBusinessHoursConfig,
  resolveStoreFrontCommerceState,
} from "@/lib/stores/store-auto-hours";
import {
  resolveStoreDetailHeroSource,
  resolveStoreNextOpen,
  STORE_DETAIL_POPULAR_SECTION_DOM_ID,
  STORE_MENU_CHIP_JUMP_LOCK_MS,
  STORE_MENU_SPY_POPULAR_TARGET,
} from "@/lib/stores/store-detail-menu-presentation";
import dynamic from "next/dynamic";
import {
  readStoreFulfillmentPref,
  resolveStoreFulfillmentModeForEntry,
  writeStoreFulfillmentPref,
  STORE_FULFILLMENT_PREF_CHANGED_EVENT,
  type StoreFulfillmentPrefChangedDetail,
} from "@/lib/stores/store-fulfillment-pref";
import { approximateDiscountPercent } from "@/lib/stores/store-product-pricing";
import { parseStoreDeliveryMeta, readWeekdaysLineFromJson } from "@/lib/stores/store-detail-meta";
import { parseMediaUrlsJson } from "@/lib/stores/parse-media-urls-json";
import { useOwnerManagementHref } from "@/lib/stores/use-owner-management-href";
import { useStoreFavoriteToggle } from "@/lib/stores/use-store-favorite-toggle";
import {
  fetchStoreBannersDeduped,
  fetchStoreMenusDeduped,
  fetchStoreNoticesDeduped,
  fetchStorePublicBySlugDeduped,
  fetchStoreSummaryDeduped,
  peekStoreMenusPublicCache,
  peekStoreSummaryPublicCache,
  primeStorePublicCache,
  type StoreApiJsonResponse,
} from "@/lib/stores/store-delivery-api-client";
import { useStorePublicSlugCacheInvalidation } from "@/lib/stores/use-store-public-slug-cache-invalidation";
import {
  dibayStoreDetailFlowPayloadKb,
  dibayStoreDetailFlowV2Log,
  dibayStoreDetailFlowWorstStage,
} from "@/lib/dibay/dibay-store-detail-flow-v2";
import type { StoreBannerPublicRow, StoreNoticePublicRow } from "@/lib/stores/store-banners-notices-public";
import {
  getStorePublicInitialSnapshot,
  hydrateStorePublicFromApiJson,
  storePublicProductRowsMap,
} from "@/lib/stores/store-public-page-hydrate";
import {
  parseStoreMenusPayload,
  parseStoreSummaryPayload,
  type StoreMenusPayload,
  type StoreSummaryPayload,
} from "@/lib/stores/store-detail-split-types";
import {
  dibayPerfOnCartbarUpdated,
  dibayPerfOnStoreDetailShellVisible,
  dibayPerfOnStoreMenuVisible,
  dibayPerfRecordAddToCartClick,
  dibayPerfRecordCartBlockedByOtherStore,
} from "@/lib/dibay/delivery-flow-perf";
import {
  DELIVERY_PERF_TAG_CART_PATCH,
  DELIVERY_PERF_TAG_HERO_LAYOUT,
  DELIVERY_PERF_TAG_MENU_DEFERRED_HYDRATE,
  DELIVERY_PERF_TAG_MENU_PASS,
  DELIVERY_PERF_TAG_STORE_ENTRY,
  deliveryPerfTraceLog,
} from "@/lib/dibay/delivery-perf-trace";
import {
  getStoreDetailListSeedSnapshot,
  isStoreDetailListSeedId,
  storeDetailPartialFromListSeed,
} from "@/lib/dibay/store-detail-list-seed";
import {
  STORE_DETAIL_HERO_CLAMP_MAX,
  STORE_DETAIL_HERO_CLAMP_MIN,
  STORE_DETAIL_HERO_CLAMP_VH,
  STORE_DETAIL_HERO_MIN_HEIGHT_PX,
} from "@/lib/dibay/store-detail-hero-layout";
import {
  markStoreDetailListSeedPass1Visible,
  traceStoreDetailSeedSummaryPatch,
} from "@/lib/dibay/store-detail-seed-patch-trace";
import { showStoreDetailToast } from "@/lib/stores/store-detail-toast-ui-store";
import {
  resolveStoreBrowseListHref,
  resolveStoreBrowseListHrefFromStore,
} from "@/lib/stores/resolve-store-browse-list-href";
import { useStoreDetailRenderGuard } from "@/lib/dibay/store-detail-render-guard";
import { deliveryRenderTraceBump } from "@/lib/dibay/delivery-render-trace";
import { deliveryShellEntryMark } from "@/lib/dibay/delivery-shell-entry-trace";
import {
  deliveryMenuVisibleMarkFetchStart,
  deliveryMenuVisibleMarkFirstSectionReady,
  deliveryMenuVisibleMarkFirstVisible,
  deliveryMenuVisibleMarkMenuDataReady,
  deliveryMenuVisibleMarkNormalizeComplete,
  deliveryMenuVisibleBeginNavSession,
} from "@/lib/dibay/delivery-menu-visible-trace";
import {
  markMenusColdFillApplyEnd,
  markMenusColdFillApplyStart,
  markMenusColdFillFirstVisible,
  markMenusColdFillHydrationCommit,
  markMenusColdFillSuspenseRelease,
} from "@/lib/stores/menus-cold-fill-deep-breakdown";
import { normalizeStoreMenusForClient } from "@/lib/dibay/store-menus-client-normalize";
import { isDeliveryLoadErrorStatus } from "@/lib/stores/delivery-load-error-status";
import { MyStateView } from "@/components/mypage/ds/MyStateView";
import {
  buildStoreDetailClientInitialState,
  parseBannersFromApiResponse,
  parseNoticesFromApiResponse,
  peekStoreDetailInstantHydrate,
} from "@/lib/dibay/store-detail-instant-hydrate";
import {
  dibayDeliveryDetailPhase2Log,
  dibayDeliveryDetailPhase2SinceMountOrNav,
} from "@/lib/dibay/delivery-detail-phase2-trace";
import { resolveStoreDisplayStatus } from "@/lib/stores/store-discovery-eligibility";
import type { StoreDisplayStatus } from "@/lib/stores/store-display-status-label";

/** WP6 — 히어로 누름 → 전체 화면 사진 보기 (기존 공용 뷰어 재사용, 누를 때만 로드) */
const DibayImageViewer = dynamic(
  () => import("@/components/common/media/DibayImageViewer").then((m) => m.DibayImageViewer),
  { ssr: false }
);

type StoreDetail = {
  id: string;
  store_name: string;
  slug: string;
  business_type: string | null;
  store_categories?: { slug: string; name: string } | { slug: string; name: string }[] | null;
  description: string | null;
  phone: string | null;
  region: string | null;
  city: string | null;
  district: string | null;
  address_line1: string | null;
  address_line2: string | null;
  lat: number | null;
  lng: number | null;
  profile_image_url: string | null;
  gallery_images_json: unknown;
  is_open: boolean | null;
  business_hours_json: unknown;
  delivery_available?: boolean | null;
  pickup_available?: boolean | null;
  rating_avg?: number | null;
  review_count?: number | null;
  created_at?: string;
  updated_at?: string;
};

/** legacy `/api/stores/:slug` 응답 meta — 사장님 본인 숨김 매장 열람 여부 */
function readOwnerHiddenPreviewMeta(json: unknown): boolean {
  if (!json || typeof json !== "object") return false;
  const meta = (json as { meta?: unknown }).meta;
  return !!meta && typeof meta === "object" && (meta as { owner_hidden_preview?: unknown }).owner_hidden_preview === true;
}

/** 관리자 미리보기 상태 (설계 v3.2 §3-4-3 · 2026-11-10) — null = 관리자 미리보기 아님 */
type AdminPreviewState = { publicVisible: boolean; menuUnavailable: boolean } | null;

/** summary·legacy·menus 응답 meta 에서 관리자 미리보기 상태를 읽는다 */
function readAdminPreviewMeta(meta: unknown): AdminPreviewState {
  if (!meta || typeof meta !== "object") return null;
  const m = meta as {
    admin_preview?: unknown;
    admin_preview_public_visible?: unknown;
    admin_preview_menu_unavailable?: unknown;
  };
  if (m.admin_preview !== true) return null;
  return {
    publicVisible: m.admin_preview_public_visible === true,
    menuUnavailable: m.admin_preview_menu_unavailable === true,
  };
}

/** 같은 값이면 이전 객체를 유지하는 setState 갱신 함수 (불필요한 다시 그리기 방지) */
function keepSameAdminPreview(next: AdminPreviewState) {
  return (prev: AdminPreviewState): AdminPreviewState => {
    if (prev === null || next === null) return next;
    return prev.publicVisible === next.publicVisible && prev.menuUnavailable === next.menuUnavailable ? prev : next;
  };
}

export function StoreDetailPublic({
  slug,
  initialApiResponse,
}: {
  slug: string;
  /** 서버에서 동일 API 선조회 — 첫 페인트·캐시 프라임·카트 진입 가속 */
  initialApiResponse?: StoreApiJsonResponse | null;
}) {
  const { t, language } = useI18n();
  const regionViewerUserId = useRegionViewerUserId();
  /** serviceability 캐시·게스트 판정 — 장바구니와 동일 viewer 키 (ADDR-SSOT-003/007) */
  const serviceabilityViewerId = regionViewerUserId === "guest" ? null : regionViewerUserId;
  const storeLifecycle = useDeliverySurfaceLifecycle("store");
  const storeActive = storeLifecycle === "active";
  const storeEffectsEnabled = storeLifecycle !== "exiting";
  const presentationApi = useDeliveryPresentationApi();
  const { hostEl: chromeHostEl, active: storeChromeActive } = useDeliveryStoreChromeHost();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const focusProductId = searchParams.get("focusProduct")?.trim() || null;
  const commerceCartActions = useStoreCommerceCartActionsOptional();
  const decodedSlug = useMemo(() => decodeSlugSegment(slug), [slug]);

  const focusPinProductIdRef = useRef<string | null>(focusProductId);
  if (focusProductId) focusPinProductIdRef.current = focusProductId;
  const [retainFocusPin, setRetainFocusPin] = useState(() => Boolean(focusProductId));
  const [focusEntryPreparing, setFocusEntryPreparing] = useState(() => {
    if (storeMenuFocusEntryNeedsPreparation(focusProductId)) return true;
    if (storeMenuFocusEntryNeedsPreparation(peekStoreMenuFocusEntryIntent())) return true;
    if (typeof window === "undefined") return false;
    return storeMenuFocusEntryNeedsPreparation(
      new URLSearchParams(window.location.search).get("focusProduct")
    );
  });
  /** focus land input for READY authority — not a presentation owner */
  const [focusTargetReady, setFocusTargetReady] = useState(() => !focusEntryPreparing);
  const [featuredEntryPositionReady, setFeaturedEntryPositionReady] = useState(false);
  const [detailRevealed, setDetailRevealed] = useState(false);

  useEffect(() => {
    setFeaturedEntryPositionReady(false);
  }, [decodedSlug, focusProductId]);

  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    const fromUrl =
      focusProductId ||
      peekStoreMenuFocusEntryIntent() ||
      new URLSearchParams(window.location.search).get("focusProduct");
    if (storeMenuFocusEntryNeedsPreparation(fromUrl)) {
      setFocusEntryPreparing(true);
      setFocusTargetReady(false);
    }
  }, [focusProductId, pathname, decodedSlug]);

  useEffect(() => {
    // store 전환 시 pin/preparing 재동기화
    const armed = peekStoreMenuFocusEntryIntent();
    const nextFocus = focusProductId || armed;
    setRetainFocusPin(Boolean(nextFocus));
    const needs = storeMenuFocusEntryNeedsPreparation(nextFocus);
    setFocusEntryPreparing(needs);
    setFocusTargetReady(!needs);
    if (nextFocus) focusPinProductIdRef.current = nextFocus;
  }, [decodedSlug]); // eslint-disable-line react-hooks/exhaustive-deps -- slug boundary only

  useEffect(() => {
    if (!focusProductId) return;
    setRetainFocusPin(true);
    setFocusEntryPreparing(true);
    setFocusTargetReady(false);
    focusPinProductIdRef.current = focusProductId;
  }, [focusProductId]);

  /** M1 — kick menus on first client render (before child effects), same single-flight */
  if (typeof window !== "undefined" && decodedSlug) {
    if (!peekStoreMenusPublicCache(decodedSlug)) {
      void fetchStoreMenusDeduped(decodedSlug, { fetchPath: "store_detail_render_kick" });
    }
  }
  const pinFocusProductId =
    focusProductId ?? (retainFocusPin ? focusPinProductIdRef.current : null);
  const initialSnap = useMemo(
    () => getStorePublicInitialSnapshot(initialApiResponse),
    [initialApiResponse]
  );

  const [store, setStore] = useState<StoreDetail | null>(() =>
    initialSnap.store ? (initialSnap.store as StoreDetail) : null
  );

  /** 클라이언트에서만 목록 seed — `getStoreDetailListSeedSnapshot` 으로 참조 안정화 */
  const listSeedForPaint = useMemo(
    () => (typeof window === "undefined" ? null : getStoreDetailListSeedSnapshot(decodedSlug)),
    [decodedSlug]
  );

  const storeForPaint = useMemo((): StoreDetail | null => {
    if (store) return store;
    if (!listSeedForPaint) return null;
    return storeDetailPartialFromListSeed(listSeedForPaint) as StoreDetail;
  }, [store, listSeedForPaint]);

  const [products, setProducts] = useState(() => initialSnap.products);
  const [recommendedMenuCards, setRecommendedMenuCards] = useState<StoreDetailProductCard[]>([]);
  const [popularMenuCards, setPopularMenuCards] = useState<StoreDetailProductCard[]>([]);
  const [productRowsById, setProductRowsById] = useState<Record<string, Record<string, unknown>>>(
    () => initialSnap.productRowsById
  );
  /** S-01 — 메뉴 공개(메뉴판·담기): `/menus` snapshot `can_sell`(= DB store_public_menu_open) · legacy `menuOpen` */
  const [menuOpen, setMenuOpen] = useState(() => initialSnap.canSell);
  /** S-02·C-07 — 판매 승인(주문 CTA 전용). null = 아직 모름(막지 않음, 서버 주문 게이트가 최종) */
  const [salesAllowed, setSalesAllowed] = useState<boolean | null>(() => initialSnap.salesAllowed);
  /** S-03 */
  const [isSampleStore, setIsSampleStore] = useState(() => initialSnap.isSampleStore);
  const [storeOrderability, setStoreOrderability] = useState(() => initialSnap.orderability);
  const [summaryLoading, setSummaryLoading] = useState(() => initialSnap.loading);
  const [menusLoading, setMenusLoading] = useState(() => initialSnap.loading);
  const [dbOff, setDbOff] = useState(() => initialSnap.dbOff);
  /** 사장님 본인 숨김 매장 열람 — 서버 meta `owner_hidden_preview` (Owner 「본인 열람으로 수정」 2026-11-03) */
  const [ownerHiddenPreview, setOwnerHiddenPreview] = useState(false);
  /** 본인 미리보기 중 입점 승인 전(심사 중) — 띠 문구만 다르다 (Owner 2026-11-10) */
  const [ownerPreviewPending, setOwnerPreviewPending] = useState(false);
  /** 관리자 미리보기 — 서버 meta `admin_preview` (설계 v3.2 §3-4-3 · 2026-11-10). 주문은 막는다. */
  const [adminPreviewState, setAdminPreviewState] = useState<AdminPreviewState>(null);
  const adminPreview = adminPreviewState !== null;
  /** 서버 summary 가 보는 사람(사장님·관리자) 판정을 준 매장 slug — 매장 모집 중 남의 매장 진입 차단 판정용 */
  const [viewerResolvedSlug, setViewerResolvedSlug] = useState<string | null>(null);
  const launchState = useDeliveryLaunchState(true, { confirmedOnly: true });
  /**
   * 배달 오픈 관리 — 매장 모집 중에는 남의 매장 상세에 들어오지 않는다(배달 첫 화면으로).
   * 사장님 본인(미리보기 포함)·관리자는 그대로 (Owner 「신청한 오너는 본인 매장 진입」 2026-11-10).
   * 서버 summary 의 보는 사람 판정이 온 뒤에만 판단한다.
   */
  const recruitingViewerDecided =
    isDeliveryRecruiting(launchState) && viewerResolvedSlug === decodedSlug;
  const recruitingBlocksViewer =
    recruitingViewerDecided &&
    !ownerHiddenPreview &&
    !adminPreview &&
    !storeOrderability.viewerIsOwner &&
    !storeOrderability.viewerIsAdmin;
  useEffect(() => {
    if (recruitingBlocksViewer) router.replace("/stores");
  }, [recruitingBlocksViewer, router]);
  /** DSC-06 · S3-04 — summary·legacy 모두 네트워크/서버 오류(5xx·0)면 「매장을 찾을 수 없음」이 아니라 오류+재시도 */
  const [detailLoadFailed, setDetailLoadFailed] = useState(false);
  /** C-04 — 메뉴(스냅샷·legacy 폴백) 로드 실패 = 빈 메뉴와 구분해 오류+재시도 */
  const [menusLoadFailed, setMenusLoadFailed] = useState(false);
  const [activeMenuSection, setActiveMenuSection] = useState(0);
  /** WP6 — 첫 칩 「인기 메뉴」 선택(scroll spy) 상태 */
  const [popularSpyActive, setPopularSpyActive] = useState(false);
  /** WP6 — 히어로 전체 화면 사진 보기 */
  const [heroViewerOpen, setHeroViewerOpen] = useState(false);
  const [openTick, setOpenTick] = useState(0);
  const [menuQuery, setMenuQuery] = useState("");
  const [menuSearchOpen, setMenuSearchOpen] = useState(false);
  const [fulfillmentMode, setFulfillmentMode] =
    useState<StorePublicFulfillmentMode>("local_delivery");
  const [distanceOutOfRange, setDistanceOutOfRange] = useState(false);
  const [headerSolid, setHeaderSolid] = useState(false);
  const [favoriteSeed, setFavoriteSeed] = useState(() => initialSnap.favoriteSeed);
  const [recentOrderCountMeta, setRecentOrderCountMeta] = useState(() => initialSnap.recentOrderCountMeta);
  const [publicBanners, setPublicBanners] = useState<StoreBannerPublicRow[]>(() => {
    if (typeof window === "undefined") return [];
    const init = buildStoreDetailClientInitialState(decodedSlug, initialSnap);
    const cached = parseBannersFromApiResponse(init.peek.bannersRes);
    return cached.length > 0 ? cached : init.publicBannersFromSeed;
  });
  const [publicNotices, setPublicNotices] = useState<StoreNoticePublicRow[]>(() => {
    if (typeof window === "undefined") return [];
    const init = buildStoreDetailClientInitialState(decodedSlug, initialSnap);
    return parseNoticesFromApiResponse(init.peek.noticesRes);
  });
  const [menuSoldOutBottom, setMenuSoldOutBottom] = useState(false);

  const menuStickyMeasureRef = useRef<HTMLDivElement>(null);
  const [menuStickyStackPx, setMenuStickyStackPx] = useState(118);
  const shellMarkedSlugRef = useRef<string | null>(null);
  const listSeedPass1LoggedRef = useRef<string | null>(null);
  const shellRenderedTracedRef = useRef<string | null>(null);
  const seedSummaryPatchTracedRef = useRef<string | null>(null);
  const instantHydrateSlugRef = useRef<string | null>(null);
  const menuMarkedStoreIdRef = useRef<string | null>(null);
  const menuNormalizeGenerationRef = useRef(0);
  /** Phase 2 실측: slug 전환 시점 클라 마운트 기준 t0 */
  const detailPhase2MountT0Ref = useRef<number | null>(null);
  const phase2FirstProductsLoggedRef = useRef(false);
  const phase2MenuSectionsLoggedRef = useRef(false);
  const detailFlowShellLoggedRef = useRef(false);
  const storeIdRef = useRef<string | null>(null);
  const storeRef = useRef(store);
  const productsRef = useRef(products);
  const productRowsByIdRef = useRef(productRowsById);
  const favoriteSeedRef = useRef(favoriteSeed);
  const recentOrderCountMetaRef = useRef(recentOrderCountMeta);
  /** slug 당 layout fetch 1회 — `loadSplitDetail` identity 변경 시 재호출 방지 */
  const splitDetailLoadSlugRef = useRef<string | null>(null);
  const loadSplitDetailRef = useRef<() => Promise<void>>(async () => {});
  /** 칩 탭·포커스 스크롤 중 scroll spy 가 섹션 인덱스를 왔다 갔다 하지 않게 */
  const menuScrollSpyLockRef = useRef<{ target: number; until: number } | null>(null);
  const menuStickyMeasureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 비동기 `loadSplitDetail*` 완료 시점에 URL slug 가 바뀌었는지 판별 */
  const latestSlugPropRef = useRef(slug);
  latestSlugPropRef.current = slug;
  storeRef.current = store ?? storeForPaint;
  productsRef.current = products;
  productRowsByIdRef.current = productRowsById;
  favoriteSeedRef.current = favoriteSeed;
  recentOrderCountMetaRef.current = recentOrderCountMeta;

  useEffect(() => {
    storeIdRef.current = store?.id ?? null;
  }, [store?.id]);

  useLayoutEffect(() => {
    deliveryRenderTraceBump("detail-public", { slug: decodedSlug });
  }, [decodedSlug]);

  useLayoutEffect(() => {
    if (!decodedSlug) return;
    detailPhase2MountT0Ref.current = performance.now();
    phase2FirstProductsLoggedRef.current = false;
    phase2MenuSectionsLoggedRef.current = false;
    markMenusColdFillHydrationCommit(decodedSlug, detailPhase2MountT0Ref.current);
    dibayDeliveryDetailPhase2Log("component_mount", {
      slug: decodedSlug,
      hydration_blocked: false,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(detailPhase2MountT0Ref.current),
    });
  }, [decodedSlug]);

  useLayoutEffect(() => {
    if (!decodedSlug || products.length === 0 || phase2FirstProductsLoggedRef.current) return;
    phase2FirstProductsLoggedRef.current = true;
    dibayDeliveryDetailPhase2Log("first_menu_card_data_ready", {
      slug: decodedSlug,
      product_count: products.length,
      menus_loading: menusLoading,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(detailPhase2MountT0Ref.current),
    });
  }, [decodedSlug, products.length, menusLoading]);

  useLayoutEffect(() => {
    if (!decodedSlug) return;
    const hasListSeed = listSeedForPaint != null;
    if (!store && hasListSeed) {
      setStore(storeDetailPartialFromListSeed(listSeedForPaint) as StoreDetail);
    }
    deliveryShellEntryMark("client_mount_start", {
      slug: decodedSlug,
      seed_saved: hasListSeed,
    });
    const paintReady = store ?? listSeedForPaint;
    if (paintReady && shellRenderedTracedRef.current !== decodedSlug) {
      shellRenderedTracedRef.current = decodedSlug;
      deliveryShellEntryMark("shell_rendered", {
        slug: decodedSlug,
        source: hasListSeed ? "list_seed_sync" : "store_state",
        seed_saved: hasListSeed,
      });
      if (!detailFlowShellLoggedRef.current && detailPhase2MountT0Ref.current != null) {
        detailFlowShellLoggedRef.current = true;
        dibayStoreDetailFlowV2Log({
          slug: decodedSlug,
          shell_visible_ms: Math.round(performance.now() - detailPhase2MountT0Ref.current),
          cache_hit: hasListSeed || peekStoreSummaryPublicCache(decodedSlug) ? 1 : 0,
        });
      }
    }
  }, [decodedSlug, listSeedForPaint, store]);

  const { viewerFavorited, favoriteBusy, toggleFavorite } = useStoreFavoriteToggle(
    decodedSlug,
    favoriteSeed
  );

  /**
   * 목록 seed 로 DOM 은 그리되, 전환 오버레이·첫 체감 페인트는 summary(실데이터) 까지 유지한다.
   * 그렇지 않으면 seed 는 profile 히어로 ↔ summary 는 gallery[0] 히어로 로 바뀌며 '두 장면'이 보일 수 있음.
   */
  useLayoutEffect(() => {
    if (!storeForPaint || !isStoreDetailListSeedId(storeForPaint.id)) return;
    if (listSeedPass1LoggedRef.current === decodedSlug) return;
    listSeedPass1LoggedRef.current = decodedSlug;
    markStoreDetailListSeedPass1Visible(decodedSlug);
    deliveryPerfTraceLog(DELIVERY_PERF_TAG_STORE_ENTRY, {
      event: "pass1_list_seed_visible",
      slug: decodedSlug,
      pass: 1,
      source: "list_seed",
      under_transition_overlay: true,
    });
    deliveryPerfTraceLog(DELIVERY_PERF_TAG_HERO_LAYOUT, {
      event: "hero_box_locked",
      slug: decodedSlug,
      clamp_min: STORE_DETAIL_HERO_CLAMP_MIN,
      clamp_vh: STORE_DETAIL_HERO_CLAMP_VH,
      clamp_max: STORE_DETAIL_HERO_CLAMP_MAX,
      min_height_px: STORE_DETAIL_HERO_MIN_HEIGHT_PX,
    });
  }, [storeForPaint, decodedSlug]);

  useLayoutEffect(() => {
    if (!store || isStoreDetailListSeedId(store.id)) return;
    if (summaryLoading) return;
    if (shellMarkedSlugRef.current === decodedSlug) return;
    shellMarkedSlugRef.current = decodedSlug;
    dibayPerfOnStoreDetailShellVisible({ slug: decodedSlug });
    deliveryShellEntryMark("shell_visible", { slug: decodedSlug, source: "summary_api" });
    deliveryPerfTraceLog(DELIVERY_PERF_TAG_STORE_ENTRY, {
      event: "pass1_summary_api_visible",
      slug: decodedSlug,
      pass: 1,
      source: "summary_api",
    });
  }, [store, summaryLoading, decodedSlug]);

  /** summary 완료 후에도 seed id 면(폴백)·오버레이만 남지 않도록 */
  useLayoutEffect(() => {
    if (summaryLoading) return;
    if (!store || !isStoreDetailListSeedId(store.id)) return;
    if (shellMarkedSlugRef.current === decodedSlug) return;
    shellMarkedSlugRef.current = decodedSlug;
    dibayPerfOnStoreDetailShellVisible({ slug: decodedSlug });
    deliveryShellEntryMark("shell_visible", { slug: decodedSlug, source: "list_seed_fallback" });
    deliveryPerfTraceLog(DELIVERY_PERF_TAG_STORE_ENTRY, {
      event: "pass1_list_seed_fallback_visible",
      slug: decodedSlug,
      pass: 1,
      source: "list_seed_fallback",
    });
  }, [summaryLoading, store, decodedSlug]);

  const onMenuFirstVisible = useCallback(
    (source: string) => {
      const slugKey = decodedSlug.trim().toLowerCase();
      if (!slugKey) return;
      if (menuMarkedStoreIdRef.current === slugKey) return;
      menuMarkedStoreIdRef.current = slugKey;
      deliveryMenuVisibleMarkFirstVisible(slugKey, source);
      markMenusColdFillFirstVisible(slugKey);
      const sid = storeRef.current?.id;
      const storeId = sid && !isStoreDetailListSeedId(sid) ? sid : slugKey;
      dibayPerfOnStoreMenuVisible({ slug: slugKey, storeId });
      if (detailPhase2MountT0Ref.current != null) {
        dibayStoreDetailFlowV2Log({
          slug: slugKey,
          first_menu_card_visible_ms: Math.round(performance.now() - detailPhase2MountT0Ref.current),
        });
      }
      deliveryPerfTraceLog(DELIVERY_PERF_TAG_MENU_PASS, {
        event: "pass2_menu_viewport_visible",
        slug: slugKey,
        store_id: storeId,
        pass: 2,
        source,
      });
    },
    [decodedSlug]
  );

  const isSameStoreDetail = (a: StoreDetail | null, b: StoreDetail | null): boolean => {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
      a.id === b.id &&
      a.slug === b.slug &&
      a.updated_at === b.updated_at &&
      a.is_open === b.is_open &&
      a.delivery_available === b.delivery_available &&
      a.pickup_available === b.pickup_available &&
      a.rating_avg === b.rating_avg &&
      a.review_count === b.review_count
    );
  };

  const isSameProductCards = (
    prev: StoreDetailProductCard[],
    next: StoreDetailProductCard[]
  ): boolean => {
    if (prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i += 1) {
      const a = prev[i];
      const b = next[i];
      if (
        a.id !== b.id ||
        a.price !== b.price ||
        a.discount_price !== b.discount_price ||
        a.stock_qty !== b.stock_qty ||
        a.track_inventory !== b.track_inventory ||
        a.is_featured !== b.is_featured ||
        a.is_owner_recommended !== b.is_owner_recommended ||
        a.is_representative !== b.is_representative ||
        a.sort_order !== b.sort_order ||
        (a.menu_section_id ?? "") !== (b.menu_section_id ?? "") ||
        (a.popular_rank ?? null) !== (b.popular_rank ?? null)
      ) {
        return false;
      }
    }
    return true;
  };

  const applyLegacyHydrate = useCallback((json: unknown) => {
    const h = hydrateStorePublicFromApiJson(json);
    setDbOff(h.dbOff);
    setOwnerHiddenPreview(readOwnerHiddenPreviewMeta(json));
    setAdminPreviewState(
      keepSameAdminPreview(
        readAdminPreviewMeta(json && typeof json === "object" ? (json as { meta?: unknown }).meta : null)
      )
    );
    if (h.dbOff) {
      setStore(null);
      setProducts([]);
      setRecommendedMenuCards([]);
      setPopularMenuCards([]);
      setProductRowsById({});
      setMenuOpen(false);
      setSalesAllowed(null);
      setIsSampleStore(false);
      setStoreOrderability({
        viewerIsOwner: false,
        viewerIsAdmin: false,
        canOrderStore: true,
        ownerBlockMessage: null,
      });
      setFavoriteSeed({ viewerFavorited: false, favoriteCount: 0 });
      setRecentOrderCountMeta(0);
      setMenuSoldOutBottom(false);
      return;
    }
    if (h.store) {
      const nextStore = h.store as StoreDetail;
      setStore((prev) => (isSameStoreDetail(prev, nextStore) ? prev : nextStore));
      setProducts((prev) => (isSameProductCards(prev, h.products) ? prev : h.products));
      setRecommendedMenuCards([]);
      setPopularMenuCards([]);
      setMenuOpen((prev) => (prev === h.canSell ? prev : h.canSell));
      if (h.salesAllowed != null) setSalesAllowed(h.salesAllowed);
      setIsSampleStore(h.isSampleStore);
      setStoreOrderability(h.orderability);
      setFavoriteSeed(h.favoriteSeed);
      setRecentOrderCountMeta(h.recentOrderCountMeta);
      setProductRowsById(h.productRowsById);
      setMenuSoldOutBottom(false);
    } else {
      setStore(null);
      setProducts([]);
      setRecommendedMenuCards([]);
      setPopularMenuCards([]);
      setProductRowsById({});
      setMenuOpen(false);
      setSalesAllowed(null);
      setIsSampleStore(false);
      setStoreOrderability({
        viewerIsOwner: false,
        viewerIsAdmin: false,
        canOrderStore: true,
        ownerBlockMessage: null,
      });
      setFavoriteSeed({ viewerFavorited: false, favoriteCount: 0 });
      setRecentOrderCountMeta(0);
      setMenuSoldOutBottom(false);
    }
  }, []);

  const applySummaryPayload = useCallback((sumParsed: StoreSummaryPayload) => {
    if (!sumParsed.store) return;
    const wasListSeed = isStoreDetailListSeedId(storeRef.current?.id);
    const nextStore = {
      ...sumParsed.store,
      lat: sumParsed.store.lat ?? null,
      lng: sumParsed.store.lng ?? null,
    } as StoreDetail;
    setStore((prev) => (isSameStoreDetail(prev, nextStore) ? prev : nextStore));
    if (
      wasListSeed &&
      !isStoreDetailListSeedId(nextStore.id) &&
      seedSummaryPatchTracedRef.current !== nextStore.slug
    ) {
      seedSummaryPatchTracedRef.current = nextStore.slug;
      traceStoreDetailSeedSummaryPatch(decodedSlug);
    }
    setFavoriteSeed({
      viewerFavorited: !!sumParsed.meta?.viewer_favorited,
      favoriteCount: Number(sumParsed.meta?.favorite_count) || 0,
    });
    if (sumParsed.meta) {
      setViewerResolvedSlug(decodedSlug);
      setStoreOrderability({
        viewerIsOwner: !!sumParsed.meta.viewer_is_owner,
        viewerIsAdmin: !!sumParsed.meta.viewer_is_admin,
        canOrderStore: sumParsed.meta.can_order_store !== false,
        ownerBlockMessage:
          typeof sumParsed.meta.owner_block_message === "string"
            ? sumParsed.meta.owner_block_message
            : null,
      });
    }
    if (typeof sumParsed.meta?.canSell === "boolean") setSalesAllowed(sumParsed.meta.canSell);
    setIsSampleStore(sumParsed.meta?.isSampleStore === true);
    setOwnerHiddenPreview(sumParsed.meta?.owner_hidden_preview === true);
    setOwnerPreviewPending(sumParsed.meta?.owner_preview_pending === true);
    setAdminPreviewState(keepSameAdminPreview(readAdminPreviewMeta(sumParsed.meta)));
    setRecentOrderCountMeta(Number(sumParsed.meta?.recent_order_count) || 0);
    setDbOff(false);
  }, [decodedSlug]);

  const reloadSummaryAfterOwnerMutation = useCallback(async () => {
    const slug = decodedSlug;
    if (!slug) return;
    try {
      const sumRes = await fetchStoreSummaryDeduped(slug);
      if (decodeSlugSegment(latestSlugPropRef.current) !== slug) return;
      const sumParsed = parseStoreSummaryPayload(sumRes.json);
      if (sumRes.status === 200 && sumParsed.ok && sumParsed.store) {
        applySummaryPayload(sumParsed);
      }
    } catch {
      /* owner invalidate refetch — UI 유지 */
    }
  }, [decodedSlug, applySummaryPayload]);

  useStorePublicSlugCacheInvalidation(decodedSlug, reloadSummaryAfterOwnerMutation);

  const applyMenusPayloadCore = useCallback(
    (menuParsed: StoreMenusPayload) => {
      markMenusColdFillApplyStart(decodedSlug);
      const gen = (menuNormalizeGenerationRef.current += 1);
      const result = normalizeStoreMenusForClient(menuParsed, decodedSlug);

      setProductRowsById(result.viewport.productRowsById);
      setProducts((prev) =>
        isSameProductCards(prev, result.viewport.products) ? prev : result.viewport.products
      );
      setMenuOpen((prev) => (prev === result.viewport.canSell ? prev : result.viewport.canSell));
      setMenuSoldOutBottom((prev) =>
        prev === result.viewport.menuSoldOutBottom ? prev : result.viewport.menuSoldOutBottom
      );

      setRecommendedMenuCards((prev) => {
        const next = result.strips.recommendedMenuCards;
        if (
          prev.length === next.length &&
          prev.every((p, i) => p.id === next[i]?.id && p.sort_order === next[i]?.sort_order)
        ) {
          return prev;
        }
        return next;
      });
      setPopularMenuCards((prev) => {
        const next = result.strips.popularMenuCards;
        if (
          prev.length === next.length &&
          prev.every(
            (p, i) =>
              p.id === next[i]?.id && (p.popular_rank ?? 0) === (next[i]?.popular_rank ?? 0)
          )
        ) {
          return prev;
        }
        return next;
      });
      setFavoriteSeed(result.strips.favoriteSeed);
      setRecentOrderCountMeta(result.strips.recentOrderCountMeta);

      deliveryMenuVisibleMarkNormalizeComplete(decodedSlug, result.breakdown.total_ms);
      deliveryMenuVisibleMarkFirstSectionReady(decodedSlug, result.breakdown.category_count);

      result.scheduleFullCatalog((full) => {
        if (menuNormalizeGenerationRef.current !== gen) return;
        if (decodeSlugSegment(latestSlugPropRef.current) !== decodedSlug) return;
        setProductRowsById(full.productRowsById);
        setProducts((prev) => (isSameProductCards(prev, full.products) ? prev : full.products));
      });

      markMenusColdFillApplyEnd(decodedSlug);
      return result.viewport.products;
    },
    [decodedSlug]
  );

  const mergeLegacyProductsOnly = useCallback((json: unknown) => {
    const h = hydrateStorePublicFromApiJson(json);
    const sid = storeIdRef.current;
    if (h.store && sid && String(h.store.id) === String(sid)) {
      setProducts((prev) => (isSameProductCards(prev, h.products) ? prev : h.products));
      setRecommendedMenuCards([]);
      setPopularMenuCards([]);
      setProductRowsById(h.productRowsById);
      setMenuSoldOutBottom(false);
      setMenuOpen((prev) => (prev === h.canSell ? prev : h.canSell));
      if (h.salesAllowed != null) setSalesAllowed(h.salesAllowed);
      setIsSampleStore(h.isSampleStore);
      setStoreOrderability(h.orderability);
    } else if (h.store) {
      applyLegacyHydrate(json);
    } else {
      setProducts([]);
      setRecommendedMenuCards([]);
      setPopularMenuCards([]);
      setProductRowsById({});
      setMenuOpen(false);
      setSalesAllowed(null);
      setIsSampleStore(false);
      setStoreOrderability({
        viewerIsOwner: false,
        viewerIsAdmin: false,
        canOrderStore: true,
        ownerBlockMessage: null,
      });
      setMenuSoldOutBottom(false);
    }
  }, [applyLegacyHydrate]);

  const applyMenusResponseIfReady = useCallback(
    (menuRes: StoreApiJsonResponse, startedSlugDecode: string): boolean => {
      const menuParsed = parseStoreMenusPayload(menuRes.json);
      const menusReady =
        menuRes.status === 200 &&
        menuParsed.ok === true &&
        menuParsed.meta?.source !== "supabase_unconfigured" &&
        Array.isArray(menuParsed.products);

      if (!menusReady) return false;

      deliveryMenuVisibleMarkMenuDataReady(startedSlugDecode);
      setMenusLoadFailed(false);
      applyMenusPayloadCore(menuParsed);
      setMenusLoading(false);
      markMenusColdFillSuspenseRelease(startedSlugDecode);
      return true;
    },
    [applyMenusPayloadCore]
  );

  /** prewarm 캐시·목록 seed — slug 당 1회만 동기 반영(무한 setState 방지) */
  useLayoutEffect(() => {
    if (!decodedSlug || instantHydrateSlugRef.current === decodedSlug) return;
    instantHydrateSlugRef.current = decodedSlug;

    const init = buildStoreDetailClientInitialState(decodedSlug, initialSnap);
    if (init.storeFromSeed) {
      setStore((prev) => prev ?? (init.storeFromSeed as StoreDetail));
    }
    if (init.peek.summaryParsed?.store) {
      applySummaryPayload(init.peek.summaryParsed);
    }
    const banCached = parseBannersFromApiResponse(init.peek.bannersRes);
    if (banCached.length > 0) {
      setPublicBanners(banCached);
    } else if (init.publicBannersFromSeed.length > 0) {
      setPublicBanners(init.publicBannersFromSeed);
    }
    const notCached = parseNoticesFromApiResponse(init.peek.noticesRes);
    if (notCached.length > 0) setPublicNotices(notCached);
    if (init.peek.menusRes && init.peek.menusParsed) {
      applyMenusResponseIfReady(init.peek.menusRes, decodedSlug);
    }
    if (init.hasInstantPaint) {
      setSummaryLoading(false);
    }
  }, [decodedSlug, applySummaryPayload, applyMenusResponseIfReady, initialSnap]);

  const applyBannersAndNotices = useCallback(
    (banRes: StoreApiJsonResponse, notRes: StoreApiJsonResponse) => {
      const banJ = banRes.json as { ok?: boolean; banners?: StoreBannerPublicRow[] };
      const notJ = notRes.json as { ok?: boolean; notices?: StoreNoticePublicRow[] };
      setPublicBanners(
        banRes.status === 200 && banJ?.ok && Array.isArray(banJ.banners) ? banJ.banners : []
      );
      setPublicNotices(
        notRes.status === 200 && notJ?.ok && Array.isArray(notJ.notices) ? notJ.notices : []
      );
    },
    []
  );

  const loadSplitDetail = useCallback(async () => {
    const startedSlugDecode = decodeSlugSegment(slug);
    const mountT0 = detailPhase2MountT0Ref.current;
    deliveryMenuVisibleBeginNavSession(startedSlugDecode);
    deliveryMenuVisibleMarkFetchStart(startedSlugDecode);

    /**
     * 메뉴 GET 은 summary/setState 로 인한 페인트·레이아웃보다 먼저 시작 — 워터폴 단축(B).
     * 동일 runSingleFlight 키로 loadSplitDetail 내부와 합류, 중복 요청 없음.
     */
    dibayDeliveryDetailPhase2Log("waterfall", {
      slug: startedSlugDecode,
      step: "menus_fetch_scheduled_before_loading_flags",
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });
    const menusPromise = fetchStoreMenusDeduped(slug, { fetchPath: "loadSplitDetail" });

    const instantPeek = peekStoreDetailInstantHydrate(startedSlugDecode);
    const hasInstantPaint =
      Boolean(instantPeek.summaryParsed?.store) ||
      Boolean(instantPeek.listSeed) ||
      isStoreDetailListSeedId(storeRef.current?.id) ||
      Boolean(storeRef.current?.id && !isStoreDetailListSeedId(storeRef.current.id));
    const hasVisibleMenus = productsRef.current.length > 0;

    if (!hasInstantPaint) {
      setSummaryLoading(true);
    }
    if (!instantPeek.menusParsed?.ok && !hasVisibleMenus) {
      setMenusLoading(true);
    }
    setDbOff(false);
    const banPromise = fetchStoreBannersDeduped(slug);
    const notPromise = fetchStoreNoticesDeduped(slug);

    const menusApplyPromise = menusPromise
      .then((menuRes) => {
        dibayDeliveryDetailPhase2Log("menus_fetch_response", {
          slug: startedSlugDecode,
          status: menuRes.status,
          fetch_path: "loadSplitDetail",
          ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
        });
        if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return false;
        const applied = applyMenusResponseIfReady(menuRes, startedSlugDecode);
        if (applied) {
          dibayDeliveryDetailPhase2Log("menus_apply_complete", {
            slug: startedSlugDecode,
            fetch_path: "loadSplitDetail",
            ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
          });
        }
        return applied;
      })
      .catch(() => false);

    const summaryHadCache = !!peekStoreSummaryPublicCache(slug);
    const menusHadCache = !!peekStoreMenusPublicCache(slug);
    const summaryFetchT0 = performance.now();
    /** 네트워크 예외 = status 0 (아래 legacy 폴백·오류 분류로 이어짐 — 영구 로딩 방지) */
    const summaryFetchPromise = fetchStoreSummaryDeduped(slug).catch(() => ({ status: 0, json: {} }));
    dibayDeliveryDetailPhase2Log("summary_fetch_start", {
      slug: startedSlugDecode,
      parallel_with_menus: true,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });
    const [sumRes, menusReady] = await Promise.all([
      summaryFetchPromise,
      menusApplyPromise,
    ]);
    const summaryFetchMs = Math.round(performance.now() - summaryFetchT0);
    dibayDeliveryDetailPhase2Log("summary_fetch_end", {
      slug: startedSlugDecode,
      status: sumRes.status,
      summary_fetch_ms: summaryFetchMs,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });

    if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) {
      setSummaryLoading(false);
      setMenusLoading(false);
      return;
    }

    const sumParsed = parseStoreSummaryPayload(sumRes.json);

    if (sumParsed.meta?.source === "supabase_unconfigured") {
      setDbOff(true);
      setStore(null);
      setProducts([]);
      setRecommendedMenuCards([]);
      setPopularMenuCards([]);
      setProductRowsById({});
      setMenuOpen(false);
      setSalesAllowed(null);
      setIsSampleStore(false);
      setFavoriteSeed({ viewerFavorited: false, favoriteCount: 0 });
      setRecentOrderCountMeta(0);
      setPublicBanners([]);
      setPublicNotices([]);
      setMenuSoldOutBottom(false);
      setSummaryLoading(false);
      setMenusLoading(false);
      return;
    }

    const summaryReady =
      sumRes.status === 200 && sumParsed.ok === true && !!sumParsed.store && sumParsed.store.id;

    if (!summaryReady) {
      const leg = await fetchStorePublicBySlugDeduped(slug).catch(() => ({ status: 0, json: {} }));
      if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) {
        setSummaryLoading(false);
        setMenusLoading(false);
        return;
      }
      setDetailLoadFailed(isDeliveryLoadErrorStatus(sumRes.status) && isDeliveryLoadErrorStatus(leg.status));
      applyLegacyHydrate(leg.json);
      setPublicBanners([]);
      setPublicNotices([]);
      setSummaryLoading(false);
      setMenusLoading(false);
      return;
    }

    if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) {
      setSummaryLoading(false);
      setMenusLoading(false);
      return;
    }

    setDetailLoadFailed(false);
    applySummaryPayload(sumParsed);
    dibayDeliveryDetailPhase2Log("header_summary_apply", {
      slug: startedSlugDecode,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });
    setSummaryLoading(false);

    void Promise.all([banPromise, notPromise])
      .then(([banRes, notRes]) => {
        if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return;
        applyBannersAndNotices(banRes, notRes);
      })
      .catch(() => {
        /* empty banners/notices */
      });

    dibayDeliveryDetailPhase2Log("menus_apply_await_settled", {
      slug: startedSlugDecode,
      menus_ready: menusReady,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });
    dibayStoreDetailFlowV2Log({
      slug: startedSlugDecode,
      summary_fetch_ms: summaryFetchMs,
      menus_fetch_ms: null,
      cache_hit: summaryHadCache || menusHadCache ? 1 : 0,
      singleflight_hit: summaryHadCache || menusHadCache ? 1 : 0,
      payload_kb: dibayStoreDetailFlowPayloadKb(sumRes.json),
      fetch_path: "loadSplitDetail",
      ...dibayStoreDetailFlowWorstStage({
        summary_fetch: summaryFetchMs,
      }),
    });
    if (menusReady) {
      /* menusLoading 은 core 적용 직후 해제됨 */
    } else {
      try {
        const leg = await fetchStorePublicBySlugDeduped(slug);
        if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) {
          setMenusLoading(false);
          return;
        }
        if (isDeliveryLoadErrorStatus(leg.status)) {
          /** C-04 — 스냅샷·legacy 모두 실패: 빈 메뉴가 아니라 오류(재시도) */
          setMenusLoadFailed(true);
          setProducts([]);
          setRecommendedMenuCards([]);
          setPopularMenuCards([]);
          setProductRowsById({});
        } else {
          setMenusLoadFailed(false);
          mergeLegacyProductsOnly(leg.json);
        }
      } catch {
        setMenusLoadFailed(true);
        setProducts([]);
        setRecommendedMenuCards([]);
        setPopularMenuCards([]);
        setProductRowsById({});
      }
      setMenusLoading(false);
    }
  }, [
    slug,
    applyLegacyHydrate,
    applyBannersAndNotices,
    applyMenusResponseIfReady,
    applySummaryPayload,
    mergeLegacyProductsOnly,
  ]);

  const loadSplitDetailSilent = useCallback(async () => {
    const startedSlugDecode = decodeSlugSegment(slug);
    if (peekStoreSummaryPublicCache(slug) && peekStoreMenusPublicCache(slug)) {
      dibayDeliveryDetailPhase2Log("waterfall_silent_skipped", {
        slug: startedSlugDecode,
        reason: "summary_menus_client_cache_fresh",
        ...dibayDeliveryDetailPhase2SinceMountOrNav(detailPhase2MountT0Ref.current),
      });
      return;
    }
    const mountT0 = detailPhase2MountT0Ref.current;
    deliveryMenuVisibleBeginNavSession(startedSlugDecode);
    deliveryMenuVisibleMarkFetchStart(startedSlugDecode);
    dibayDeliveryDetailPhase2Log("waterfall_silent", {
      slug: startedSlugDecode,
      step: "menus_fetch_scheduled_first",
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });
    const menusPromise = fetchStoreMenusDeduped(slug, { fetchPath: "loadSplitDetail" });
    const banPromise = fetchStoreBannersDeduped(slug);
    const notPromise = fetchStoreNoticesDeduped(slug);

    const menusApplyPromise = menusPromise
      .then((menuRes) => {
        dibayDeliveryDetailPhase2Log("menus_fetch_response", {
          slug: startedSlugDecode,
          status: menuRes.status,
          fetch_path: "loadSplitDetailSilent",
          ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
        });
        if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return false;
        const applied = applyMenusResponseIfReady(menuRes, startedSlugDecode);
        if (applied) {
          dibayDeliveryDetailPhase2Log("menus_apply_complete", {
            slug: startedSlugDecode,
            fetch_path: "loadSplitDetailSilent",
            ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
          });
        }
        return applied;
      })
      .catch(() => false);

    const summaryFetchT0 = performance.now();
    const summaryFetchPromise = fetchStoreSummaryDeduped(slug);
    dibayDeliveryDetailPhase2Log("summary_fetch_start_silent", {
      slug: startedSlugDecode,
      parallel_with_menus: true,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });
    const [sumRes, menusReady] = await Promise.all([
      summaryFetchPromise,
      menusApplyPromise,
    ]);
    dibayDeliveryDetailPhase2Log("summary_fetch_end_silent", {
      slug: startedSlugDecode,
      status: sumRes.status,
      summary_fetch_ms: Math.round(performance.now() - summaryFetchT0),
      ...dibayDeliveryDetailPhase2SinceMountOrNav(mountT0),
    });

    if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return;

    const sumParsed = parseStoreSummaryPayload(sumRes.json);

    if (sumParsed.meta?.source === "supabase_unconfigured") {
      setDbOff(true);
      setPublicBanners([]);
      setPublicNotices([]);
      return;
    }

    const summaryReady =
      sumRes.status === 200 && sumParsed.ok === true && !!sumParsed.store && sumParsed.store.id;

    if (!summaryReady) {
      const leg = await fetchStorePublicBySlugDeduped(slug);
      if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return;
      applyLegacyHydrate(leg.json);
      setPublicBanners([]);
      setPublicNotices([]);
      return;
    }

    if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return;

    applySummaryPayload(sumParsed);

    void Promise.all([banPromise, notPromise])
      .then(([banRes, notRes]) => {
        if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return;
        applyBannersAndNotices(banRes, notRes);
      })
      .catch(() => {
        /* empty */
      });

    if (menusReady) {
      return;
    }

    try {
      const leg = await fetchStorePublicBySlugDeduped(slug);
      if (decodeSlugSegment(latestSlugPropRef.current) !== startedSlugDecode) return;
      mergeLegacyProductsOnly(leg.json);
    } catch {
      /* noop */
    }
  }, [
    slug,
    applyLegacyHydrate,
    applyBannersAndNotices,
    applyMenusResponseIfReady,
    applySummaryPayload,
    mergeLegacyProductsOnly,
  ]);

  loadSplitDetailRef.current = loadSplitDetail;

  const onRetryMenus = useCallback(() => {
    setMenusLoadFailed(false);
    void loadSplitDetailRef.current();
  }, []);

  useEffect(() => {
    if (!storeActive || typeof window === "undefined") return;
    const id = window.setInterval(() => setOpenTick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, [storeActive]);

  useLayoutEffect(() => {
    if (initialApiResponse?.status === 200) {
      primeStorePublicCache(slug, initialApiResponse);
    }
    const startedSlugDecode = decodeSlugSegment(slug);
    if (!startedSlugDecode) return;
    if (splitDetailLoadSlugRef.current === startedSlugDecode) return;
    splitDetailLoadSlugRef.current = startedSlugDecode;
    void loadSplitDetailRef.current();
  }, [slug, initialApiResponse]);

  useRefetchOnPageShowRestore(() => void loadSplitDetailSilent());

  const syncHeaderSolidFromScroll = useCallback(() => {
    const hero = document.getElementById("store-hero-media");
    const headerH = readStoreDetailFixedHeaderOffsetPxCached();
    if (!hero) {
      setHeaderSolid(true);
      return;
    }
    const rubberPx = Number(hero.getAttribute(STORE_HERO_RUBBER_STRETCH_ATTR) ?? 0);
    if (rubberPx > 0) return;

    const bottom = hero.getBoundingClientRect().bottom;
    const hysteresisPx = 10;
    setHeaderSolid((prev) => {
      const next = prev
        ? bottom <= headerH + hysteresisPx
        : bottom <= headerH - hysteresisPx;
      return prev === next ? prev : next;
    });
  }, []);

  useStoreDetailScrollRootScroll(
    syncHeaderSolidFromScroll,
    [publicBanners.length, store?.slug, syncHeaderSolidFromScroll],
    Boolean(store?.slug)
  );

  const ownerManagementHref = useOwnerManagementHref(
    store ? { id: store.id, slug: store.slug } : null
  );

  /** 이미 RSC 등으로 상품이 있으면 스켈레톤으로 가리지 않음(재검증 중에도 목록 유지) */
  const showMenusSkeleton = useMemo(() => {
    if (!menusLoading) return false;
    if (products.length === 0) return true;
    if (store?.slug && store.slug !== decodedSlug) return true;
    return false;
  }, [menusLoading, products.length, store?.slug, decodedSlug]);

  const menuSections = useMemo(
    () => groupStoreProductsByMenuSectionModel(products, menuSoldOutBottom),
    [products, menuSoldOutBottom]
  );

  const menuSectionsFiltered = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    let sections =
      !q ?
        menuSections
      : menuSections
          .map((s) => ({
            ...s,
            items: s.items.filter(
              (p) =>
                p.title.toLowerCase().includes(q) ||
                (p.summary && p.summary.toLowerCase().includes(q))
            ),
          }))
          .filter((s) => s.items.length > 0);
    if (pinFocusProductId && !q) {
      sections = pinFocusedProductInMenuSections(sections, pinFocusProductId);
    }
    return localizeMenuSectionHeadings(sections, language);
  }, [menuSections, menuQuery, pinFocusProductId, language]);

  const menuProductsForReviewRail = useMemo((): StoreMenuReviewRailProduct[] => {
    const sectionItems = menuSectionsFiltered.flatMap((s) => s.items);
    return buildStoreMenuReviewRailProducts({
      popularMenuCards,
      recommendedMenuCards,
      menuSectionItems: sectionItems,
    });
  }, [popularMenuCards, recommendedMenuCards, menuSectionsFiltered]);

  const [reviewsPanelOpen, setReviewsPanelOpen] = useState(false);
  const [reviewsPanelOptions, setReviewsPanelOptions] = useState<StoreReviewsPanelOpenOptions>({});

  const handleOpenReviewsPanel = useCallback((opts?: StoreReviewsPanelOpenOptions) => {
    setReviewsPanelOptions(opts ?? {});
    setReviewsPanelOpen(true);
  }, []);

  const handleCloseReviewsPanel = useCallback(() => {
    setReviewsPanelOpen(false);
  }, []);

  const menuSectionScrollKey = useMemo(
    () => menuSectionsFiltered.map((s) => `${s.heading}:${s.items.length}`).join("\0"),
    [menuSectionsFiltered]
  );

  useLayoutEffect(() => {
    if (!decodedSlug || menuSectionsFiltered.length === 0 || phase2MenuSectionsLoggedRef.current) return;
    phase2MenuSectionsLoggedRef.current = true;
    dibayDeliveryDetailPhase2Log("first_category_sections_ready", {
      slug: decodedSlug,
      section_count: menuSectionsFiltered.length,
      ...dibayDeliveryDetailPhase2SinceMountOrNav(detailPhase2MountT0Ref.current),
    });
  }, [decodedSlug, menuSectionsFiltered.length]);

  useEffect(() => {
    setActiveMenuSection((i) =>
      menuSectionsFiltered.length === 0 ? 0 : Math.min(i, Math.max(0, menuSectionsFiltered.length - 1))
    );
  }, [menuSectionsFiltered.length]);

  /** focus entry — 첫 paint 전 target category 확정 (Bungeoppang→KIMBAP 금지) */
  useLayoutEffect(() => {
    const id = pinFocusProductId?.trim();
    if (!id || menuSectionsFiltered.length === 0) return;
    const idx = findMenuSectionIndexForProduct(menuSectionsFiltered, id);
    if (idx < 0) return;
    setActiveMenuSection((prev) => (prev === idx ? prev : idx));
  }, [pinFocusProductId, menuSectionScrollKey, menuSectionsFiltered]);

  const onFocusEntryReady = useCallback(() => {
    clearStoreMenuFocusEntryIntent();
    setFocusEntryPreparing(false);
    setFocusTargetReady(true);
  }, []);

  const onFeaturedEntryPositionReady = useCallback(() => {
    setFeaturedEntryPositionReady(true);
    setFocusTargetReady(true);
  }, []);

  const onFocusEntryScrollSpyLock = useCallback((sectionIndex: number) => {
    menuScrollSpyLockRef.current = {
      target: sectionIndex,
      until: performance.now() + 4_000,
    };
    setActiveMenuSection((prev) => (prev === sectionIndex ? prev : sectionIndex));
  }, []);

  useEffect(() => {
    if (!store?.slug || typeof window === "undefined") return;
    const mode = resolveStoreFulfillmentModeForEntry(
      {
        deliveryAvailable: store.delivery_available === true,
        pickupAvailable: store.pickup_available !== false,
      },
      readStoreFulfillmentPref(store.slug)
    );
    setFulfillmentMode(mode);
  }, [store?.slug, store?.delivery_available, store?.pickup_available]);

  useEffect(() => {
    if (!storeEffectsEnabled) return;
    const slugKey = store?.slug?.trim();
    if (!slugKey) {
      setDistanceOutOfRange(false);
      return;
    }
    let cancelled = false;
    let ac: AbortController | null = null;
    const run = () => {
      ac?.abort();
      ac = new AbortController();
      void fetchStoreDeliveryServiceabilityClient(slugKey, ac.signal, {
        viewerUserId: serviceabilityViewerId,
      }).then((svc) => {
        if (cancelled) return;
        setDistanceOutOfRange(
          isDeliveryDistanceOrderBlocked(svc, { viewerIsGuest: serviceabilityViewerId == null })
        );
      });
    };
    run();
    const onAddressesUpdated = () => run();
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    return () => {
      cancelled = true;
      ac?.abort();
      window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    };
  }, [storeEffectsEnabled, store?.slug, serviceabilityViewerId]);

  useEffect(() => {
    const slugKey = store?.slug?.trim();
    if (!slugKey) return;
    const h = (e: Event) => {
      const d = (e as CustomEvent<StoreFulfillmentPrefChangedDetail>).detail;
      if (!d?.slug) return;
      if (d.slug.trim() === slugKey || d.slug.trim().toLowerCase() === slugKey.toLowerCase()) {
        setFulfillmentMode(d.mode);
      }
    };
    window.addEventListener(STORE_FULFILLMENT_PREF_CHANGED_EVENT, h);
    return () => window.removeEventListener(STORE_FULFILLMENT_PREF_CHANGED_EVENT, h);
  }, [store?.slug]);

  /** WP6 — 인기 메뉴가 있으면 칩 0 = 「인기 메뉴」 */
  const hasPopularChip = popularMenuCards.length > 0;
  const menuChipCount = menuSectionsFiltered.length + (hasPopularChip ? 1 : 0);

  const syncActiveMenuSectionFromScroll = useCallback(() => {
    if (focusEntryPreparing) return;
    if (menuChipCount <= 1) return;
    const lock = menuScrollSpyLockRef.current;
    if (lock && performance.now() < lock.until) {
      if (lock.target === STORE_MENU_SPY_POPULAR_TARGET) {
        setPopularSpyActive(true);
        return;
      }
      setPopularSpyActive(false);
      setActiveMenuSection((prev) => (prev === lock.target ? prev : lock.target));
      return;
    }
    const stickyEl = menuStickyMeasureRef.current;
    const stickyBottom = stickyEl ? stickyEl.getBoundingClientRect().bottom : 120;
    let best = 0;
    let firstSectionTop: number | null = null;
    menuSectionsFiltered.forEach((_, i) => {
      const el = document.getElementById(`store-sec-${i}`);
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      if (i === 0) firstSectionTop = top;
      if (top <= stickyBottom + 6) best = i;
    });
    const popularNow =
      hasPopularChip && (firstSectionTop == null || (firstSectionTop as number) > stickyBottom + 6);
    setPopularSpyActive((prev) => (prev === popularNow ? prev : popularNow));
    setActiveMenuSection((prev) => (prev === best ? prev : best));
  }, [focusEntryPreparing, menuSectionsFiltered, menuChipCount, hasPopularChip]);

  useStoreDetailScrollRootScroll(
    syncActiveMenuSectionFromScroll,
    [menuSectionsFiltered.length, menuSectionScrollKey, syncActiveMenuSectionFromScroll],
    storeActive && menuChipCount > 1
  );

  const commerce = useMemo(() => {
    if (!store) return null;
    return resolveStoreFrontCommerceState(store.business_hours_json, store.is_open);
  }, [store, openTick]);

  const isOpen = commerce?.isOpenForCommerce ?? true;
  /** S23 — 화면 표시 상태 4가지(목록과 같은 함수). 주문 CTA 판정(isOpen·salesBlockedReason)은 그대로 */
  const displayStatus = useMemo<StoreDisplayStatus>(() => {
    if (!store) return "open";
    return resolveStoreDisplayStatus({
      business_hours_json: store.business_hours_json,
      is_open: store.is_open ?? null,
      sales_allowed: salesAllowed,
      is_sample_store: isSampleStore,
      delivery_available: store.delivery_available ?? null,
    });
  }, [store, salesAllowed, isSampleStore, openTick]);
  /** S-02·C-07 — 영업 표시는 영업시간 그대로, 주문 CTA 는 판매 승인(샘플 = 주문 불가) 반영 */
  const salesBlockedReason = resolveStoreSalesBlockedReason({ salesAllowed, isSampleStore });

  useStoreDetailRenderGuard(decodedSlug, {
    slug: decodedSlug,
    storeId: store?.id ?? "",
    summaryLoading,
    menusLoading,
    activeMenuSection,
    menuQuery,
    menuSearchOpen,
    productCount: products.length,
    recommendedCount: recommendedMenuCards.length,
    popularCount: popularMenuCards.length,
    headerSolid,
    fulfillmentMode,
    bannerCount: publicBanners.length,
    noticeCount: publicNotices.length,
    favoriteSeedKey: `${favoriteSeed.viewerFavorited}:${favoriteSeed.favoriteCount}`,
    dbOff,
    canSell: menuOpen,
    menuSoldOutBottom,
    showMenusSkeleton,
    viewerFavorited,
    favoriteBusy,
    openTick,
    recentOrderCount: recentOrderCountMeta,
  });

  useEffect(() => {
    if (!store) return;
    const dA = store.delivery_available === true;
    const pA = store.pickup_available !== false;
    const slugStore = store.slug;
    if (fulfillmentMode === "local_delivery" && !dA) {
      setFulfillmentMode("pickup");
      writeStoreFulfillmentPref(slugStore, "pickup");
    } else if (fulfillmentMode === "pickup" && !pA && dA) {
      setFulfillmentMode("local_delivery");
      writeStoreFulfillmentPref(slugStore, "local_delivery");
    }
  }, [store, fulfillmentMode]);

  useEffect(() => {
    if (!storeActive) return;
    if (summaryLoading || !store || menusLoading) return;
    const el = menuStickyMeasureRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      setMenuStickyStackPx((prev) => {
        const h = Math.max(48, Math.ceil(el.getBoundingClientRect().height));
        return prev === h ? prev : h;
      });
    };
    const scheduleMeasure = () => {
      if (menuStickyMeasureTimerRef.current) clearTimeout(menuStickyMeasureTimerRef.current);
      menuStickyMeasureTimerRef.current = setTimeout(() => {
        menuStickyMeasureTimerRef.current = null;
        measure();
      }, 48);
    };
    measure();
    const ro = new ResizeObserver(() => scheduleMeasure());
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (menuStickyMeasureTimerRef.current) clearTimeout(menuStickyMeasureTimerRef.current);
    };
  }, [storeActive, summaryLoading, menusLoading, store?.id, menuQuery, menuSearchOpen]);

  const storeMenuRootActive = isStoreSlugOrderMenuRoot(pathname ?? "", decodedSlug);
  const blockMenuTabsAnchor = summaryLoading && !storeForPaint;
  useStoreDetailMenuTabsViewport({
    pathname,
    decodedSlug,
    blockMenuTabsAnchor,
    deferCategoryAnchorForFocusProduct:
      Boolean(pinFocusProductId) ||
      focusEntryPreparing ||
      Boolean(peekStoreMenuFocusEntryIntent()),
    menusLoading,
    menuTabsMeasurable: storeMenuRootActive && !menusLoading && menuSectionsFiltered.length > 0,
    menuStickyMeasureRef,
  });

  const quickAddFromCard = useCallback(
    (p: StoreDetailProductCard): boolean => {
      if (!commerceCartActions || !store || p.has_options) return false;
      if (
        isDeliveryOrderingBlockedByServiceability({
          fulfillmentMode,
          distanceOutOfRange,
        })
      ) {
        showStoreDetailToast(store.id, t("store_detail_delivery_unavailable"));
        return true;
      }
      if (storeOrderability.canOrderStore === false) {
        showStoreDetailToast(store.id, t("store_err_own_store_block"));
        return true;
      }
      /** 관리자 미리보기 — 담기·주문 막음 (설계 v3.2 §3-4-3) */
      if (adminPreview) {
        showStoreDetailToast(store.id, t("store_detail_admin_preview_order_blocked"));
        return true;
      }
      if (commerce ? !commerce.isOpenForCommerce : false) return false;
      const soldOut =
        p.product_status === "sold_out" || (p.track_inventory && p.stock_qty <= 0);
      if (soldOut) return false;
      const hasDiscount =
        p.discount_price != null &&
        Number.isFinite(p.discount_price) &&
        p.discount_price < p.price &&
        p.price > 0;
      const unitPrice = hasDiscount ? Math.floor(p.discount_price!) : Math.floor(p.price);
      const listBaseUnit = Math.floor(p.price);
      const hasLineDiscount = listBaseUnit > unitPrice && unitPrice >= 0 && listBaseUnit > 0;
      let discountPct: number | null = null;
      if (hasLineDiscount) {
        if (p.discount_percent && p.discount_percent > 0) {
          discountPct = p.discount_percent;
        } else if (hasDiscount && p.discount_price != null) {
          discountPct = approximateDiscountPercent(listBaseUnit, Math.floor(p.discount_price));
        } else {
          discountPct = Math.max(
            0,
            Math.min(99, Math.round((1 - unitPrice / listBaseUnit) * 100))
          );
        }
      }
      const minQ = Math.max(1, Math.floor(Number(p.min_order_qty)) || 1);
      const maxQ = Math.max(minQ, Math.floor(Number(p.max_order_qty)) || 99);
      const maxForCart = p.track_inventory ? Math.min(maxQ, p.stock_qty) : maxQ;
      if (maxForCart < minQ) return false;

      const lineInput: AddStoreCartLineInput = {
        storeId: store.id,
        storeSlug: store.slug,
        storeName: store.store_name,
        productId: p.id,
        title: p.title,
        thumbnailUrl: p.thumbnail_url?.trim() || null,
        qty: minQ,
        unitPricePhp: unitPrice,
        listUnitPricePhp: hasLineDiscount ? listBaseUnit : null,
        discountPercent: hasLineDiscount && discountPct != null && discountPct > 0 ? discountPct : null,
        optionSelections: {},
        modifierWire: { pick: {}, qty: {} },
        optionsSummary: "",
        lineNote: null,
        pickupAvailable: !!p.pickup_available,
        localDeliveryAvailable:
          !!p.local_delivery_available || store.delivery_available === true,
        shippingAvailable: !!p.shipping_available,
        minOrderQty: minQ,
        maxOrderQty: maxForCart,
        /** CRT-03 — 이미 담긴 줄이면 수량 누적, 줄 메모·옵션 유지 */
        mergeQtyMode: "increment",
      };

      const addResult = commerceCartActions.addOrMergeLine(lineInput);
      if (!addResult.ok && addResult.reason === "blocked_by_other_store") {
        dibayPerfRecordCartBlockedByOtherStore({
          existingStoreId: addResult.existingStoreId,
          nextStoreId: addResult.nextStoreId,
        });
        openStoreCartConflict(lineInput, storeCartConflictExistingFromBlockedAdd(addResult));
        return true;
      }
      if (!addResult.ok) return false;

      dibayPerfRecordAddToCartClick(store.id);
      deliveryPerfTraceLog(DELIVERY_PERF_TAG_CART_PATCH, {
        event: "optimistic_quick_add",
        store_id: store.id,
        product_id: p.id,
      });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => dibayPerfOnCartbarUpdated(store.id));
      });
      showStoreDetailToast(store.id, t("store_added_to_cart_toast", { title: p.title }));
      return true;
    },
    [commerceCartActions, store, commerce, storeOrderability, adminPreview, t, fulfillmentMode, distanceOutOfRange]
  );

  const onMenuSearchFocus = useCallback(() => {
    setMenuSearchOpen(true);
    const el = document.getElementById("store-menu-search");
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      el?.focus();
      if (el && "select" in el && typeof (el as HTMLInputElement).select === "function") {
        (el as HTMLInputElement).select();
      }
    }, 280);
  }, []);

  /**
   * WP7 — 메뉴 상세 헤더 검색 → 매장 메뉴 검색 열기.
   * `?menuSearch=1`(교체 진입) 또는 1회 의도(뒤로가기 진입)를 메뉴가 그려진 뒤 한 번만 처리하고, 파라미터는 지운다.
   */
  const menuSearchEntryParam = searchParams.get("menuSearch") === "1";
  useEffect(() => {
    if (!storeActive || showMenusSkeleton || !store?.slug) return;
    const fromIntent = consumeStoreDetailMenuSearchOpen();
    if (!menuSearchEntryParam && !fromIntent) return;
    setMenuSearchOpen(true);
    window.setTimeout(() => {
      const el = document.getElementById("store-menu-search");
      if (!(el instanceof HTMLInputElement)) return;
      el.scrollIntoView({ behavior: "auto", block: "center" });
      el.focus();
    }, 280);
    if (menuSearchEntryParam) {
      const next = new URLSearchParams(searchParams.toString());
      next.delete("menuSearch");
      const qs = next.toString();
      router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
    }
  }, [storeActive, showMenusSkeleton, store?.slug, menuSearchEntryParam, searchParams, pathname, router]);

  /**
   * CUT 2 — keep `?focusProduct=` until Back resolves SEMANTIC_PARENT (REPLACE).
   * Auto-replace collapsed product depth into one history entry (header/OS diverge).
   */
  const onFocusProductHandled = useCallback(() => {
    if (!storeActive || !focusProductId) return;
    deliveryPresentationMarkEvent("focusUrlCleanup", {
      productId: focusProductId,
      deferred_until_back: true,
    });
  }, [storeActive, focusProductId]);

  /** WP6 — 칩 누름은 즉시 이동(behavior auto) + spy 잠금 150ms (이전: smooth + 720ms) */
  const armMenuScrollSpyLock = useCallback(
    (sectionIndex: number, durationMs = STORE_MENU_CHIP_JUMP_LOCK_MS) => {
      menuScrollSpyLockRef.current = {
        target: sectionIndex,
        until: performance.now() + durationMs,
      };
      if (sectionIndex === STORE_MENU_SPY_POPULAR_TARGET) {
        setPopularSpyActive(true);
        return;
      }
      setPopularSpyActive(false);
      setActiveMenuSection((prev) => (prev === sectionIndex ? prev : sectionIndex));
    },
    []
  );

  const jumpStoreMenuAnchorIntoView = useCallback(
    (anchorId: string, spyTarget: number) => {
      if (typeof window === "undefined") return;
      if (isFeaturedEntryScrollPrepareActive()) return;
      const el = document.getElementById(anchorId);
      const sticky = menuStickyMeasureRef.current;
      if (!el || !sticky) return;
      armMenuScrollSpyLock(spyTarget);
      const scrollRoot = getStoreDetailAppScrollRoot();
      const stickyBottom = sticky.getBoundingClientRect().bottom;
      const sectionTop = el.getBoundingClientRect().top;
      const y = getStoreDetailScrollTop(scrollRoot) + (sectionTop - stickyBottom);
      setStoreDetailScrollTop(Math.max(0, y), { behavior: "auto", scrollRoot });
    },
    [armMenuScrollSpyLock]
  );

  const scrollStoreSectionIntoView = useCallback(
    (sectionIndex: number) => {
      jumpStoreMenuAnchorIntoView(`store-sec-${sectionIndex}`, sectionIndex);
    },
    [jumpStoreMenuAnchorIntoView]
  );

  const scrollStorePopularIntoView = useCallback(() => {
    jumpStoreMenuAnchorIntoView(STORE_DETAIL_POPULAR_SECTION_DOM_ID, STORE_MENU_SPY_POPULAR_TARGET);
  }, [jumpStoreMenuAnchorIntoView]);

  /** ADC-06 — 배너·팝업 CTA `#menu` / `?tab=promo` 착지 (기존 섹션 스크롤 경로 재사용, 진입당 1회). */
  const ctaEntryHandledRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || !detailRevealed || showMenusSkeleton) return;
    const target = resolveStoreDetailCtaEntryTarget({
      search: window.location.search,
      hash: window.location.hash,
    });
    if (!target) return;
    const entryKey = `${decodedSlug}:${target}`;
    if (ctaEntryHandledRef.current === entryKey) return;
    if (target === "menu") {
      if (menuSectionsFiltered.length === 0) return;
      ctaEntryHandledRef.current = entryKey;
      scrollStoreSectionIntoView(0);
      return;
    }
    ctaEntryHandledRef.current = entryKey;
    document
      .getElementById(STORE_DETAIL_PROMO_ANCHOR_ID)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [detailRevealed, showMenusSkeleton, decodedSlug, menuSectionsFiltered.length, scrollStoreSectionIntoView]);

  /** 통합 공유 시트(S3) — 정규 주소 `/stores/{slug}`(현재 쿼리 제외) · 실패·취소 시 자동 복사 없음 */
  const { openShare, shareSheet } = useDibayShareSheet();

  const onShareClick = useCallback(() => {
    if (!store) return;
    const cat = Array.isArray(store.store_categories) ? store.store_categories[0] : store.store_categories;
    openShare({
      url: buildShareUrl({ kind: "store", storeSlug: store.slug || decodedSlug }),
      previewTitle: store.store_name,
      previewSubtitle: cat?.name?.trim() || undefined,
      previewImageUrl: store.profile_image_url,
    });
  }, [store, decodedSlug, openShare]);

  const shellShareClick = useCallback(() => {
    const title =
      decodedSlug
        .replace(/-/g, " ")
        .trim() || t("store_fallback_name");
    openShare({
      url: buildShareUrl({ kind: "store", storeSlug: decodedSlug }),
      previewTitle: title,
    });
  }, [decodedSlug, openShare, t]);

  const noopCartPreviewClick = useCallback(() => {}, []);

  /** 매장 메뉴 탭 — 옵션 시트가 아니라 상품 상세(`/p/[id]`)로 이동. 카트 옵션 변경은 별도 모달. */
  const onOpenProductSheet = useCallback(
    (id: string) => {
      const st = storeRef.current;
      const productId = String(id ?? "").trim();
      if (!st || !productId) return;
      dibayDeliveryDetailPhase2Log("product_detail_nav", {
        slug: st.slug,
        product_id: productId,
        list_row_seed: productRowsByIdRef.current[productId] != null,
        ...dibayDeliveryDetailPhase2SinceMountOrNav(detailPhase2MountT0Ref.current),
      });
      navigateToDeliveryStoreProduct(router, {
        storeSlug: st.slug,
        productId,
        storeId: st.id ?? null,
        childMode: "productPage",
        saveScroll: false,
      });
    },
    [router]
  );

  const sectionScrollMarginCss = useMemo(
    () =>
      `calc(var(--safe-top) + var(--delivery-header-h, 48px) + ${menuStickyStackPx}px + 10px)`,
    [menuStickyStackPx]
  );

  const storeTopNotices = useMemo(
    () => publicNotices.filter((n) => n.placement === "store_top"),
    [publicNotices]
  );
  const menuTopNotices = useMemo(
    () => publicNotices.filter((n) => n.placement === "menu_top"),
    [publicNotices]
  );
  const reviewTopNotices = useMemo(
    () => publicNotices.filter((n) => n.placement === "review_top"),
    [publicNotices]
  );

  const menuTopSlot = useMemo(() => {
    if (menuTopNotices.length === 0 || !storeForPaint?.slug) return undefined;
    const infoHrefBase = `/stores/${encodeURIComponent(storeForPaint.slug)}/info`;
    return <StoreOwnerNoticeCards notices={menuTopNotices} infoHrefBase={infoHrefBase} />;
  }, [menuTopNotices, storeForPaint?.slug]);

  const showFocusEntryPreparing = focusEntryPreparing;

  const featuredSoftHosted = presentationApi.shouldHostStore();
  const occupancyAuditMode =
    typeof document !== "undefined" ? readDeliveryOccupancyAuditMode() : null;
  const chromePortalTarget = useMemo(
    () =>
      resolveStoreDetailChromePortalTarget({
        softHosted: featuredSoftHosted,
        chromeHostEl,
        chromeActive: storeChromeActive,
        forceInline: occupancyAuditHeaderPortalInline(occupancyAuditMode),
      }),
    [featuredSoftHosted, chromeHostEl, storeChromeActive, occupancyAuditMode]
  );
  const tabsChromePortalTarget = useMemo(
    () =>
      resolveStoreDetailChromePortalTarget({
        softHosted: featuredSoftHosted,
        chromeHostEl,
        chromeActive: storeChromeActive,
        forceInline: occupancyAuditTabsPortalInline(occupancyAuditMode),
      }),
    [featuredSoftHosted, chromeHostEl, storeChromeActive, occupancyAuditMode]
  );

  const readyInputs: StoreDetailReadyInputs = {
    shellReady: Boolean(storeForPaint),
    menusReady: !menusLoading,
    focusRequired: Boolean(focusEntryPreparing || pinFocusProductId),
    focusTargetReady: focusTargetReady || !Boolean(focusEntryPreparing || pinFocusProductId),
  };
  const readyToReveal = isStoreDetailReadyToReveal(readyInputs, detailRevealed);
  const dataReady = Boolean(storeForPaint) && !menusLoading;

  useLayoutEffect(() => {
    if (!dataReady || typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent(STORE_DETAIL_DATA_READY_EVENT, {
        detail: { slug: decodedSlug },
      })
    );
  }, [dataReady, decodedSlug]);

  useLayoutEffect(() => {
    if (!readyToReveal) return;
    setDetailRevealed(true);
  }, [readyToReveal]);

  /** focus required but product absent after menus — unblock READY */
  useEffect(() => {
    if (!focusEntryPreparing || menusLoading) return;
    /** C-03b — 메뉴판이 비어 있을 때도 해제 (이전: 빈 메뉴판이면 판정 생략 → 준비 상태 고착) */
    if (
      shouldReleaseStoreMenuFocusEntry({
        menusLoading,
        focusProductId: focusProductId ?? focusPinProductIdRef.current,
        sections: menuSectionsFiltered,
      })
    ) {
      setFocusTargetReady(true);
      setFocusEntryPreparing(false);
      clearStoreMenuFocusEntryIntent();
    }
  }, [focusEntryPreparing, menusLoading, focusProductId, menuSectionsFiltered]);

  /** 메인 컬럼(`APP_MAIN_COLUMN`) 폭에 맞춤 — 가로·태블릿에서 좌우 인공 보라 띠(430 고정) 제거.
   * DO NOT opacity/invisible-mask incomplete enter — READY + DeliveryPresentationShell own reveal. */
  const viewportShell = (inner: ReactNode) => (
    <div className="relative w-full min-w-0 min-h-[100dvh] overflow-x-hidden bg-white [-webkit-overflow-scrolling:touch]">
      {inner}
      {shareSheet}
    </div>
  );

  /** O3 collapse inputs — must run before loading/not-found early returns (Rules of Hooks). */
  const o3GalleryUrls = storeForPaint
    ? parseMediaUrlsJson(storeForPaint.gallery_images_json, 8)
    : [];
  const heroVisualForHeader =
    Boolean(String(o3GalleryUrls[0] ?? "").trim()) || publicBanners.length > 0;
  const liveCollapseTopFulfillmentCard =
    Boolean(storeForPaint) &&
    (headerSolid || !heroVisualForHeader) &&
    heroVisualForHeader;

  /**
   * O3 — Pin fulfillment-card collapse while chrome host owns header presentation.
   * Render-phase ref (not useLayoutEffect state): snapshot must exist before chrome
   * activates in the same commit — no null→live fallback frame.
   */
  const pinnedCollapseTopFulfillmentCardRef = useRef<boolean | null>(null);
  if (!featuredSoftHosted) {
    pinnedCollapseTopFulfillmentCardRef.current = null;
  } else if (!storeChromeActive) {
    pinnedCollapseTopFulfillmentCardRef.current = liveCollapseTopFulfillmentCard;
  }
  const pinnedCollapseTopFulfillmentCard = pinnedCollapseTopFulfillmentCardRef.current;

  const collapseTopFulfillmentCard =
    featuredSoftHosted &&
    storeChromeActive &&
    pinnedCollapseTopFulfillmentCard != null
      ? pinnedCollapseTopFulfillmentCard
      : liveCollapseTopFulfillmentCard;

  const headerElevatedForO3 = headerSolid || !heroVisualForHeader;

  useLayoutEffect(() => {
    markFeaturedO3Reservation(
      storeChromeActive
        ? "chrome_active_render"
        : featuredSoftHosted
          ? "hold_or_soft_hosted"
          : "not_soft_hosted",
      {
        featuredSoftHosted,
        storeChromeActive,
        liveCollapse: liveCollapseTopFulfillmentCard,
        pinnedCollapse: pinnedCollapseTopFulfillmentCard,
        effectiveCollapse: collapseTopFulfillmentCard,
        headerSolid,
        heroVisualForHeader,
        headerElevated: headerElevatedForO3,
      }
    );
  }, [
    featuredSoftHosted,
    storeChromeActive,
    liveCollapseTopFulfillmentCard,
    pinnedCollapseTopFulfillmentCard,
    collapseTopFulfillmentCard,
    headerSolid,
    heroVisualForHeader,
    headerElevatedForO3,
  ]);

  if (summaryLoading && !storeForPaint) {
    return viewportShell(
      <StoreDetailQuickShell
        slug={decodedSlug}
        fallbackHref={resolveStoreBrowseListHref({ storeSlug: decodedSlug })}
        viewerFavorited={viewerFavorited}
        favoriteBusy={favoriteBusy}
        onFavoriteClick={() => void toggleFavorite()}
        onMenuSearchFocus={() => {}}
        onShareClick={shellShareClick}
        onCartPreviewClick={() => {}}
      />
    );
  }

  if (!storeForPaint && detailLoadFailed && !dbOff) {
    return viewportShell(
      <div className="px-4 py-6">
        <MyStateView
          kind="error"
          error={{
            message: t("store_detail_load_failed"),
            onRetry: () => {
              setDetailLoadFailed(false);
              void loadSplitDetailRef.current();
            },
          }}
        />
        <Link href="/stores" className="block text-center text-sm font-medium text-sam-primary">
          {t("store_back_to_store_list")}
        </Link>
      </div>
    );
  }

  if (!storeForPaint) {
    return viewportShell(
      <div className="px-4 py-12">
        <p className="text-center text-sm text-sam-muted">
          {dbOff
            ? t("store_db_not_configured")
            : t("store_not_found_short")}
        </p>
        <Link href="/stores" className="mt-4 block text-center text-sm font-medium text-sam-primary">
          {t("store_back_to_store_list")}
        </Link>
      </div>
    );
  }

  const detailStore = storeForPaint;

  const weekdaysLine = readWeekdaysLineFromJson(detailStore.business_hours_json);
  const deliveryMeta = parseStoreDeliveryMeta(detailStore.business_hours_json, weekdaysLine);
  const commerceExtras = parseCommerceExtrasFromHoursJson(detailStore.business_hours_json);
  const deliveryAvailable = detailStore.delivery_available === true;
  const pickupAvailable = detailStore.pickup_available !== false;

  const ownerOrderBlocked = storeOrderability.canOrderStore === false;
  const ownerOrderBlockedMessage = t("store_err_own_store_block");
  const deliveryOrderingBlocked = isDeliveryOrderingBlockedByServiceability({
    fulfillmentMode,
    distanceOutOfRange,
  });
  /** 어드민이 지정한 매장 확인 허용 계정 — 매장 모집 중 확인용이라 주문만 막는다 (설계 v3.2 §3-4-3) */
  const recruitingReviewer = isDeliveryRecruitingReviewer(launchState);
  /** 관리자 미리보기 — 메뉴는 보이되 선택·담기·주문은 막는다 (설계 v3.2 §3-4-3) */
  const menuSelectBlocked =
    recruitingReviewer || ownerOrderBlocked || adminPreview || (commerce ? !commerce.isOpenForCommerce : false);
  const menuSelectHint =
    recruitingReviewer
      ? t("delivery_recruiting_reviewer_no_order")
      : ownerOrderBlocked
      ? ownerOrderBlockedMessage
      : adminPreview
        ? t("store_detail_admin_preview_order_blocked")
        : commerce && !commerce.isOpenForCommerce
        ? commerce.inBreak
          ? t("store_menu_blocked_break", { range: commerce.breakRangeLabel })
          : t("store_menu_blocked_hours")
        : undefined;

  const storeRootPath = `/stores/${encodeURIComponent(detailStore.slug)}`;
  const ownerHiddenPreviewBanner = ownerHiddenPreview ? (
    <div
      className="border-b border-sam-border bg-sam-surface-muted px-4 py-3"
      data-store-owner-hidden-preview
      role="status"
    >
      <p className="text-[13px] font-medium leading-snug text-sam-fg">
        {t(ownerPreviewPending ? "store_detail_owner_preview_pending" : "store_detail_owner_hidden_preview")}
      </p>
    </div>
  ) : null;
  const adminPreviewBanner = adminPreviewState ? (
    <div
      className="border-b border-sam-border bg-sam-surface-muted px-4 py-3"
      data-store-admin-preview
      data-store-admin-preview-public-visible={adminPreviewState.publicVisible ? "yes" : "no"}
      role="status"
    >
      <p className="text-[13px] font-semibold leading-snug text-sam-fg">
        {t(
          adminPreviewState.publicVisible
            ? "store_detail_admin_preview_visible_yes"
            : "store_detail_admin_preview_visible_no"
        )}
      </p>
      {adminPreviewState.menuUnavailable ? (
        <p className="mt-1 text-[12px] leading-snug text-sam-meta" data-store-admin-preview-menu-unavailable>
          {t("store_detail_admin_preview_menu_unavailable")}
        </p>
      ) : null}
    </div>
  ) : null;
  const deliveryOrderingBanner = deliveryOrderingBlocked ? (
    <div className="border-b border-sam-warning/30 bg-sam-warning-soft px-4 py-3">
      <p className="text-[13px] font-medium leading-snug text-sam-fg">
        {t("store_detail_delivery_unavailable")}
      </p>
      <button
        type="button"
        onClick={() =>
          router.push(buildDeliveryAddressesHrefFromPath(pathname || storeRootPath, ""))
        }
        className="mt-2 rounded-[var(--delivery-radius)] border border-[color:var(--delivery-primary)] bg-white px-2.5 py-1.5 text-[12px] font-bold text-[color:var(--delivery-primary)]"
      >
        {t("store_cart_out_of_range_change_address")}
      </button>
    </div>
  ) : null;
  const infoPath = `${storeRootPath}/info`;
  const browseListHref = resolveStoreBrowseListHrefFromStore(detailStore);
  const fallbackHref =
    pathname === infoPath || (pathname?.startsWith(`${infoPath}/`) ?? false)
      ? storeRootPath
      : browseListHref;

  const noticePreview =
    deliveryMeta.publicNotices.find((x) => String(x).trim())?.trim() ||
    deliveryMeta.deliveryNotice.trim() ||
    "";
  const storeGalleryUrls = parseMediaUrlsJson(detailStore.gallery_images_json, 8);
  /** WP6 — 히어로 순서: 매장 배너 → 갤러리 → 이미 받은 메뉴 첫 사진 → 단색 */
  const heroSource = resolveStoreDetailHeroSource({
    bannerImageUrls: publicBanners.map((b) => b.image_url),
    galleryUrls: storeGalleryUrls,
    menuThumbnailUrls: products.map((p) => p.thumbnail_url),
  });
  const heroImageUrl =
    heroSource.kind === "gallery" || heroSource.kind === "menu_photo" ? heroSource.imageUrl : null;
  const heroViewerUrls = heroSource.viewerUrls;
  /** 조기 return 뒤라 훅 없이 계산 — 뷰어 효과는 항목 동일성에 의존하지 않는다. */
  const heroViewerItems = dibayImageViewerItemsFromUrls(heroViewerUrls);

  /** WP6 — 영업 종료(휴게 제외) 시 「운영안내 {다음 오픈}」 */
  const nextOpen =
    commerce && !commerce.isOpenForCommerce && !commerce.inBreak
      ? resolveStoreNextOpen(readAutoBusinessHoursConfig(detailStore.business_hours_json), new Date())
      : null;
  const closedNoticeText = nextOpen
    ? nextOpen.dayOffset === 0
      ? t("store_next_open_today", { time: nextOpen.openHHmm })
      : nextOpen.dayOffset === 1
        ? t("store_next_open_tomorrow", { time: nextOpen.openHHmm })
        : t("store_next_open_weekday", {
            day: t(`store_hours_day_${nextOpen.weekdayKey}`),
            time: nextOpen.openHHmm,
          })
    : null;

  const storeAddressLines = formatStorePickupAddressLines({
    region: detailStore.region,
    city: detailStore.city,
    district: detailStore.district,
    address_line1: detailStore.address_line1,
    address_line2: detailStore.address_line2,
  });
  const storeAddressLine = storeAddressLines.length > 0 ? storeAddressLines.join(" · ") : "";
  const la = typeof detailStore.lat === "number" ? detailStore.lat : Number(detailStore.lat);
  const ln = typeof detailStore.lng === "number" ? detailStore.lng : Number(detailStore.lng);
  const hasStoreCoords = Number.isFinite(la) && Number.isFinite(ln);
  const directionsQueryFallback =
    storeAddressLine.trim() ||
    [detailStore.address_line1, detailStore.address_line2]
      .map((x) => (typeof x === "string" ? x.replace(/\s*[\n\r]+\s*/g, ", ").trim() : ""))
      .filter(Boolean)
      .join(", ")
      .trim() ||
    null;
  const directions =
    hasStoreCoords || directionsQueryFallback
      ? {
          destinationCoords: hasStoreCoords ? { lat: la, lng: ln } : null,
          destinationQuery: hasStoreCoords ? null : directionsQueryFallback,
        }
      : null;

  return viewportShell(
    <StoreDetailCartChrome
      storeId={detailStore.id}
      slug={detailStore.slug}
      isOpen={isOpen}
      deliveryAvailable={deliveryAvailable}
      fulfillmentMode={fulfillmentMode}
      minOrderPhp={commerceExtras.minOrderPhp}
      closedDetail={
        commerce?.inBreak && commerce.breakConfigured ? commerce.breakRangeLabel : null
      }
      distanceOutOfRange={distanceOutOfRange}
      salesBlockedReason={salesBlockedReason}
      viewerOrderBlockedText={
        /* 매장 모집 예외 화면만(확인 계정·관리자 미리보기·사장님 비공개 매장 미리보기) — 정식 운영 공개 매장은 기존 그대로 */
        recruitingReviewer || adminPreview || (ownerHiddenPreview && ownerOrderBlocked)
          ? (menuSelectHint ?? null)
          : null
      }
    >
      <div
        data-store-focus-entry-surface={readyToReveal ? "ready" : "boot"}
        data-store-detail-ready={readyToReveal ? "1" : "0"}
        data-store-detail-data-ready={dataReady ? "1" : "0"}
        data-store-featured-entry-ready={featuredEntryPositionReady ? "1" : "0"}
        data-o3-live-collapse={liveCollapseTopFulfillmentCard ? "1" : "0"}
        data-o3-pinned-collapse={
          pinnedCollapseTopFulfillmentCard == null
            ? "null"
            : pinnedCollapseTopFulfillmentCard
              ? "1"
              : "0"
        }
        data-o3-effective-collapse={collapseTopFulfillmentCard ? "1" : "0"}
        data-o3-chrome-active={storeChromeActive ? "1" : "0"}
      >
      <StoreDetailSummarySection
        /* WP6 — 히어로는 항상 있음(배너·갤러리·메뉴 사진·단색) → 스크롤 전 투명 헤더 */
        headerElevated={headerSolid}
        onHeroPress={heroViewerUrls.length > 0 ? () => setHeroViewerOpen(true) : undefined}
        closedNoticeText={closedNoticeText}
        collapseTopFulfillmentCard={collapseTopFulfillmentCard}
        fallbackHref={fallbackHref}
        store={detailStore}
        heroImageUrl={heroImageUrl}
        recentOrderCount={recentOrderCountMeta}
        deliveryMeta={deliveryMeta}
        commerceExtras={commerceExtras}
        deliveryAvailable={deliveryAvailable}
        pickupAvailable={pickupAvailable}
        displayStatus={displayStatus}
        isSampleStore={isSampleStore}
        couponsEnabled={!summaryLoading && !isSampleStore && salesBlockedReason == null}
        commerce={
          commerce
            ? {
                breakConfigured: commerce.breakConfigured,
                breakRangeLabel: commerce.breakRangeLabel,
                inBreak: commerce.inBreak,
              }
            : null
        }
        fulfillmentMode={fulfillmentMode}
        onFulfillmentChange={(mode) => writeStoreFulfillmentPref(detailStore.slug, mode)}
        ownerManagementHref={ownerManagementHref ?? undefined}
        infoPath={infoPath}
        reviewsHref={
          Math.max(0, Math.floor(Number(detailStore.review_count) || 0)) > 0
            ? `${storeRootPath}/reviews`
            : undefined
        }
        storeAddressLine={storeAddressLine || null}
        directions={directions}
        viewerFavorited={viewerFavorited}
        favoriteBusy={favoriteBusy}
        onFavoriteClick={() => void toggleFavorite()}
        onMenuSearchFocus={onMenuSearchFocus}
        onShareClick={onShareClick}
        onCartPreviewClick={noopCartPreviewClick}
        noticePreview={noticePreview}
        commerceCartStoreId={detailStore.id}
        bannersSlot={
          publicBanners.length > 0 ? (
            <div id={STORE_DETAIL_PROMO_ANCHOR_ID}>
              <StoreOwnerBannerCarousel storeSlug={detailStore.slug} banners={publicBanners} variant="hero" />
            </div>
          ) : undefined
        }
        storeManagedNoticesSlot={
          storeTopNotices.length > 0 ? (
            <StoreOwnerNoticeCards notices={storeTopNotices} infoHrefBase={infoPath} />
          ) : undefined
        }
        chromePortalTarget={chromePortalTarget}
      />

      <StoreDetailMenusSection
        menusLoading={showMenusSkeleton}
        menuStickyMeasureRef={menuStickyMeasureRef}
        menuSearchOpen={menuSearchOpen}
        menuQuery={menuQuery}
        setMenuQuery={setMenuQuery}
        setMenuSearchOpen={setMenuSearchOpen}
        recommendedMenuCards={recommendedMenuCards}
        popularMenuCards={popularMenuCards}
        menuSectionsFiltered={menuSectionsFiltered}
        activeMenuSection={activeMenuSection}
        setActiveMenuSection={setActiveMenuSection}
        scrollStoreSectionIntoView={scrollStoreSectionIntoView}
        scrollStorePopularIntoView={scrollStorePopularIntoView}
        popularSpyActive={popularSpyActive}
        storeReviewCount={Math.max(0, Math.floor(Number(detailStore.review_count) || 0))}
        storeSlug={detailStore.slug}
        canSell={menuOpen || ownerHiddenPreview || adminPreview}
        menuQueryActive={menuQuery.trim().length > 0}
        menusLoadFailed={menusLoadFailed}
        onRetryMenus={onRetryMenus}
        sectionScrollMarginCss={sectionScrollMarginCss}
        menuSelectBlocked={menuSelectBlocked}
        menuSelectHint={menuSelectHint}
        addActionsBlocked={deliveryOrderingBlocked}
        onOpenProductSheet={onOpenProductSheet}
        onQuickAddProduct={quickAddFromCard}
        onMenuFirstVisible={onMenuFirstVisible}
        commerceCartStoreId={isStoreDetailListSeedId(detailStore.id) ? undefined : detailStore.id}
        menuTopSlot={
          adminPreviewBanner || ownerHiddenPreviewBanner || deliveryOrderingBanner ? (
            <>
              {adminPreviewBanner}
              {ownerHiddenPreviewBanner}
              {deliveryOrderingBanner}
              {menuTopSlot}
            </>
          ) : (
            menuTopSlot
          )
        }
        focusProductId={focusProductId}
        onFocusProductHandled={onFocusProductHandled}
        onFocusEntryReady={onFocusEntryReady}
        onFeaturedEntryPositionReady={onFeaturedEntryPositionReady}
        onFocusEntryScrollSpyLock={onFocusEntryScrollSpyLock}
        focusEntryPreparing={showFocusEntryPreparing}
        chromePortalTarget={tabsChromePortalTarget}
        featuredSoftHosted={featuredSoftHosted}
        menuProductsForReviewRail={menuProductsForReviewRail}
        onOpenReviews={handleOpenReviewsPanel}
      />

      {heroViewerOpen ? (
        <DibayImageViewer
          open
          items={heroViewerItems}
          index={0}
          onClose={() => setHeroViewerOpen(false)}
        />
      ) : null}

      <StoreReviewsSlidePanel
        open={reviewsPanelOpen}
        storeSlug={detailStore.slug}
        options={reviewsPanelOptions}
        onRequestClose={handleCloseReviewsPanel}
      />

      <StoreDetailDeferredInfoSection
        storeSlug={detailStore.slug}
        storeRootPath={storeRootPath}
        legacyReviewCount={Math.max(0, Math.floor(Number(detailStore.review_count) || 0))}
        reviewTopSlot={
          reviewTopNotices.length > 0 ? (
            <StoreOwnerNoticeCards notices={reviewTopNotices} infoHrefBase={infoPath} />
          ) : undefined
        }
      />

      <div className="mt-6 px-4 pb-4 text-center">
        <Link
          href={`/stores/${encodeURIComponent(detailStore.slug)}/report`}
          className="text-[12px] font-normal text-[color:var(--delivery-text-muted)] underline underline-offset-2"
        >
          {t("store_report_store")}
        </Link>
      </div>
      </div>
    </StoreDetailCartChrome>
  );
}
