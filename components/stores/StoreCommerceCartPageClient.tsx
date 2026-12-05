"use client";

import { networkFailureMessageKey } from "@/lib/net/network-health.client";
import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import {
  resolveStoreSalesBlockedReason,
  storeSalesBlockedMessageKey,
} from "@/lib/stores/store-detail-order-gate";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { markStoreDetailMenuTabsLanding } from "@/lib/dibay/store-detail-nav-intent";
import { navigateToDeliveryStoreCard } from "@/lib/navigation/navigate-to-delivery-store-product";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { scrollAppShellForStoreCheckoutConfirm } from "@/lib/stores/store-cart-checkout-scroll";
import { patchPlatformPopupCriticalRuntimeFlags } from "@/lib/platform-popup/popup-critical-runtime-flags";
import { fetchDeliveryRideTimeSourceDeduped } from "@/lib/app/delivery-ride-time-source-client";
import { dibayCartFlowV2Log, dibayCartFlowWorstStage } from "@/lib/dibay/dibay-cart-flow-v2";
import { fetchMeCheckoutContactDeduped, peekMeCheckoutContactCached } from "@/lib/me/fetch-me-checkout-contact-deduped";
import { useRefetchOnPageShowRestore } from "@/lib/ui/use-refetch-on-page-show";
import { useStoreCommerceCart } from "@/contexts/StoreCommerceCartContext";
import {
  parseCommerceExtrasFromHoursJson,
  resolveChargedDeliveryFeePhp,
} from "@/lib/stores/store-commerce-extras";
import { buildStoreDeliveryEtaLabelWithManualRide } from "@/lib/stores/store-delivery-eta-label";
import { readAutoBusinessHoursConfig, resolveStoreFrontCommerceState } from "@/lib/stores/store-auto-hours";
import {
  pickCartUpsellProducts,
  resolveStoreClosingSoon,
} from "@/lib/stores/store-menu-detail-cart-presentation";
import { parseStoreMenusPayload } from "@/lib/stores/store-detail-split-types";
import {
  parseStoreDetailProducts,
  type StoreDetailProductCard,
} from "@/lib/stores/group-store-products-by-menu";
import { StoreCartUpsellSection } from "@/components/stores/cart/sections/StoreCartUpsellSection";
import { PH_LOCAL_09_PLACEHOLDER } from "@/lib/constants/philippines-contact";
import {
  getLocationLabelIfValid,
  parseLocationLabelToIds,
} from "@/lib/products/form-options";
import { formatMoneyPhp } from "@/lib/utils/format";
import { resolveCartLineListUnitPhp } from "@/lib/stores/store-product-pricing";
import {
  formatPhMobileDisplayPlus63,
  isCompletePhMobile,
  parsePhMobileInput,
} from "@/lib/utils/ph-mobile";
import {
  fetchStorePublicBySlugDeduped,
  fetchStoreDeliveryEtaDeduped,
  fetchStoreSummaryDeduped,
  fetchStoreMenusDeduped,
  peekStoreMenusPublicCache,
  postMeStoreOrder,
} from "@/lib/stores/store-delivery-api-client";
import {
  fetchStoreDeliveryServiceabilityClient,
  isDeliveryDistanceOrderBlocked,
  resolveDeliveryDistanceBlockCopyKeys,
} from "@/lib/stores/fetch-store-delivery-serviceability-client";
import {
  parseStoreCartHeadFromPublicJson,
  peekStoreCartHeadFromPublicCache,
  peekStoreCartHeadFromSummaryCache,
  readStoreCartCheckoutCachePaint,
  scheduleStoreCartIdleTask,
  storeCartHeadFromCommerceBucket,
} from "@/lib/stores/store-cart-checkout-perf";
import { parseStoreSummaryPayload } from "@/lib/stores/store-detail-split-types";
import { useStorePublicSlugCacheInvalidation } from "@/lib/stores/use-store-public-slug-cache-invalidation";
import { StoreCartCheckoutActionBar } from "@/components/stores/cart/StoreCommerceCartCheckoutActionBar";
import { StoreCommerceCartPageShell } from "@/components/stores/cart/StoreCommerceCartPageShell";
import { useStoreCartBack } from "@/components/stores/cart/use-store-cart-back";
import { StoreCartFulfillmentHint } from "@/components/stores/cart/sections/StoreCartFulfillmentHint";
import { StoreCartOrderSummaryCard } from "@/components/stores/cart/sections/StoreCartOrderSummaryCard";
import { StoreCartStoreBlock } from "@/components/stores/cart/sections/StoreCartStoreBlock";
import { StoreCartTopBar } from "@/components/stores/cart/sections/StoreCartTopBar";
import {
  buildStoreCheckoutOrderSummaryLabel,
  buildStoreCheckoutRequestLabel,
} from "@/lib/stores/store-checkout-confirm-labels";
import { openStoreProductSheetFromCart } from "@/lib/stores/open-store-product-sheet-from-cart";
import { DELIVERY_TOUCH_TEXT_LINK_CLASS } from "@/lib/stores/delivery-touch-target";
import type { StoreCommerceCartLine } from "@/lib/stores/store-commerce-cart-types";
import {
  CART_UI_ADDRESS_LIST_CLASS,
  CART_UI_ADDRESS_ROW_CLASS,
  CART_UI_ADDRESS_ROW_SELECTED_CLASS,
  CART_UI_CHECKOUT_INNER_CLASS,
  CART_UI_CHECKOUT_SECTION_DIVIDER_CLASS,
  CART_UI_SECTION_CARD_CLASS,
} from "@/lib/stores/store-cart-ui";
import { fetchMeProfileDeduped, peekMeProfileCached } from "@/lib/profile/fetch-me-profile-deduped";
import { resolveProfilePhoneDb09 } from "@/lib/profile/resolve-profile-phone";
import type { ProfileRow } from "@/lib/profile/types";
import { resolveStoreCheckoutBuyerPhoneDigits } from "@/lib/stores/resolve-store-checkout-buyer-phone";
import {
  clearLastCheckoutOrderId,
  getLastCheckoutOrderId,
  setLastCheckoutOrderId,
} from "@/lib/store-commerce/last-checkout-order-session";
import {
  canAcceptCartDeliverySelectionId,
  clearDeliveryAddressBookStorage,
  findCartMasterDeliveryAddress,
  isCartDeliverySelectionValid,
  loadDeliveryAddressBook,
  parseUserAddressIdFromDeliverySelection,
  PROFILE_DELIVERY_SELECTION_ID,
  resolveCartDefaultDeliverySelectionId,
  userAddressDeliverySelectionId,
} from "@/lib/store-commerce/delivery-address-book";
import { KASAMA_BUYER_STORE_ORDERS_HUB_REFRESH } from "@/lib/chats/chat-channel-events";
import {
  dibayPerfOnOrderApiDone,
  dibayPerfOnOrderApiStart,
  dibayPerfRecordOrderIdempotencyExistingHit,
  dibayPerfRecordOrderIdempotencyKeyCreated,
  dibayPerfRecordOrderSubmitClick,
} from "@/lib/dibay/delivery-flow-perf";
import {
  DELIVERY_PERF_TAG_CHECKOUT,
  DELIVERY_PERF_TAG_CHECKOUT_SHELL,
  deliveryPerfTraceLog,
} from "@/lib/dibay/delivery-perf-trace";
import { deliveryTraceCheckoutShellMs } from "@/lib/dibay/delivery-render-trace";
import { findCommerceCartBucketBySlug } from "@/lib/stores/find-commerce-cart-bucket-by-slug";
import {
  getStoreCommerceCheckoutNavigationMark,
} from "@/lib/stores/store-commerce-checkout-seed-cache";
import type { StoreCommerceCartBucket } from "@/lib/stores/store-commerce-cart-types";
import { generateStoreOrderClientKey } from "@/lib/stores/store-order-client-key";
import { STORE_ORDER_NOTE_MAX_LENGTH } from "@/lib/stores/store-order-note-limits";
import {
  clearPendingStoreOrderClientKey,
  readPendingStoreOrderClientKey,
  writePendingStoreOrderClientKey,
} from "@/lib/stores/store-order-pending-client-key";
import {
  buildStoreOrderDetailSeedFromPostSuccess,
  setStoreOrderDetailSeed,
} from "@/lib/stores/store-order-detail-seed-cache";
import { navigateToBuyerStoreOrderChat } from "@/lib/delivery/customer/navigate-to-buyer-store-order-detail";
import { checkoutPaymentOptionsForCart } from "@/lib/stores/payment-methods-config";
import {
  STORE_ADDRESS_STREET_LABEL_KEY,
} from "@/lib/stores/store-address-form-ui";
import { resolveStoreCheckoutClientError } from "@/lib/stores/resolve-store-checkout-client-error";
import {
  isStoreCartLineLevelCheckoutError,
  postStoreCartRevalidation,
  revalidationLinesToPatches,
  revalidationPatchesChangeCart,
  storeCartLineToOrderItem,
  storeCartRevalidationRequestKey,
} from "@/lib/stores/store-cart-revalidation-client";
import {
  clearStoreCheckoutCouponSession,
  readStoreCheckoutCouponSession,
  writeStoreCheckoutCouponSession,
} from "@/lib/stores/store-checkout-coupon-session";
import { StoreCartCouponApplyPanel } from "@/components/stores/cart/StoreCartCouponApplyPanel";
import { StoreCartGiftApplyPanel } from "@/components/stores/cart/StoreCartGiftApplyPanel";
import { StoreCartGiftForfeitConsentDialog } from "@/components/stores/cart/StoreCartGiftForfeitConsentDialog";
import {
  checkoutGiftInstanceIdsPayload,
  type CheckoutEligibleGift,
} from "@/lib/gift-certificate/checkout-eligible-gifts";
import { computeStoreCheckoutPayable } from "@/lib/stores/store-checkout-payable";
import { buildCartCouponLineViews } from "@/lib/stores/store-coupon-product-view";
import { storeCouponCustomerProviderKey } from "@/lib/stores/store-coupon-issuer-resolve";
import {
  resolveCartAppliedCoupon,
  pickBestEligibleCouponQuote,
  type StoreCouponQuote,
} from "@/lib/stores/store-coupon-best-eligible";
import {
  STORE_CART_COUPON_QUOTES_DEBOUNCE_MS,
  scheduleStoreCartBestEligibleFetch,
} from "@/lib/stores/store-cart-coupon-quotes-client";
import { redirectForBlockedAction } from "@/lib/auth/client-access-flow";
import {
  readStoreFulfillmentPref,
  writeStoreFulfillmentPref,
} from "@/lib/stores/store-fulfillment-pref";
import { storeFullAddressLines } from "@/lib/stores/store-location-label";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/components/addresses/MandatoryAddressGate";
import { getUserAddressDesignationPlainText } from "@/components/addresses/UserAddressDesignationTitle";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { buildDeliveryAddressesHrefFromPath } from "@/lib/addresses/mypage-addresses-return-to";
import {
  markCartHydrationExpensiveEffectsDone,
  markCartHydrationStage,
  noteCartHydrationRender,
} from "@/lib/stores/cart-hydration-breakdown";
import { cartRenderAudit } from "@/lib/stores/cart-render-audit";
import {
  isCheckoutDeliveryGeoReady,
  resolveCheckoutDeliveryGeoFromUserAddress,
} from "@/lib/addresses/resolve-checkout-delivery-geo";
import { normalizeStoreAddressPh } from "@/lib/stores/normalize-store-address-ph";
import {
  fetchMeAddressesListSingleFlight,
  writeCachedMeAddressList,
} from "@/lib/addresses/address-list-client-cache";
import {
  addressRecordFromUser,
  formatAddress,
  formatAddressFullText,
} from "@/lib/addresses/address-format";
import { fetchApprovedStoresByIdMap } from "@/lib/addresses/fetch-approved-stores-map";
import { useRequireAuthAction } from "@/hooks/use-require-auth-action";
import { useRegionViewerUserId } from "@/hooks/useRegionViewerUserId";
import { BUYER_STORE_ORDERS_LIST_PATH } from "@/lib/delivery/customer/buyer-store-order-routes";

type Fulfillment = "pickup" | "local_delivery" | "shipping";

type StoreHead = {
  id: string;
  store_name: string;
  slug: string;
  profile_image_url?: string | null;
  business_hours_json: unknown;
  is_open: boolean | null;
  /** false면 포장 픽업 비노출(매장 설정) */
  pickup_available: boolean | null;
  /** false면 배달 비노출(매장 설정) */
  delivery_available: boolean | null;
  region?: string | null;
  city?: string | null;
  district?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  can_order_store?: boolean;
  /** S-05 — 판매 승인(meta canSell). undefined = 모름(막지 않음) */
  sales_allowed?: boolean;
  is_sample_store?: boolean;
};

type ProfileContactSnap = {
  userAddressId?: string | null;
  phone: string;
  region: string;
  city: string;
  freeSummaryLine: string;
  addressDetail: string;
};

function readInitialBuyerPhoneFromProfileCache(): string {
  if (typeof window === "undefined") return "";
  const cached = peekMeProfileCached();
  if (!cached || cached.status < 200 || cached.status >= 300) return "";
  const json = cached.json as { ok?: boolean; profile?: ProfileRow | null };
  if (!json?.ok || !json.profile) return "";
  return parsePhMobileInput(resolveProfilePhoneDb09(json.profile) ?? "");
}

function StoreCartAddressRowLoading() {
  const { t } = useI18n();
  return (
    <p className="mt-1 sam-text-helper leading-snug text-sam-muted">{t("store_cart_address_row_loading")}</p>
  );
}

const StoreCartCheckoutAddressRowBodyLazy = dynamic(
  () =>
    import("@/components/stores/cart/StoreCartCheckoutAddressRowBody").then((m) => ({
      default: m.StoreCartCheckoutAddressRowBody,
    })),
  {
    ssr: false,
    loading: () => <StoreCartAddressRowLoading />,
  }
);

const StoreCartClearConfirmDialog = dynamic(
  () =>
    import("@/components/stores/cart/StoreCartClearConfirmDialog").then((m) => ({
      default: m.StoreCartClearConfirmDialog,
    })),
  { ssr: false }
);

const StoreCartDeliveryUnavailableDialog = dynamic(
  () =>
    import("@/components/stores/cart/StoreCartDeliveryUnavailableDialog").then((m) => ({
      default: m.StoreCartDeliveryUnavailableDialog,
    })),
  { ssr: false }
);

const StoreCheckoutSubmitConfirmDialog = dynamic(
  () =>
    import("@/components/stores/cart/StoreCheckoutSubmitConfirmDialog").then((m) => ({
      default: m.StoreCheckoutSubmitConfirmDialog,
    })),
  { ssr: false }
);

export function StoreCommerceCartPageClient({ storeSlug }: { storeSlug: string }) {
  const { t, language } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const requireAction = useRequireAuthAction();
  /** Auth viewer (`"guest"` = 비로그인) — in-place 로그인 후 checkout identity·serviceability 재조회 키 */
  const viewerUserId = useRegionViewerUserId();
  const cartFlowMountT0Ref = useRef(
    typeof performance !== "undefined" ? performance.now() : 0
  );
  const cartHydrationFirstRenderRef = useRef(false);
  const cartFlowShellLoggedRef = useRef(false);
  const cartFlowDeferredLoggedRef = useRef(false);
  const cart = useStoreCommerceCart();
  const { patchBucketMeta } = cart;
  const [store, setStore] = useState<StoreHead | null>(() => {
    if (typeof window === "undefined") return null;
    return (
      peekStoreCartHeadFromSummaryCache(storeSlug) ?? peekStoreCartHeadFromPublicCache(storeSlug)
    );
  });
  const [storeLoadFailed, setStoreLoadFailed] = useState(false);
  /** 첫 매장 fetch 완료 전에는 !store 만으로 오류 처리하면 안 됨(스티키 헤더와 본문 불일치) */
  const [storeLoading, setStoreLoading] = useState(() =>
    typeof window === "undefined"
      ? true
      : !(
          peekStoreCartHeadFromSummaryCache(storeSlug) ??
          peekStoreCartHeadFromPublicCache(storeSlug)
        )
  );
  const [fulfillment, setFulfillment] = useState<Fulfillment>("local_delivery");
  const [distanceOutOfRange, setDistanceOutOfRange] = useState(false);
  /** LOC-010 — serviceability reason of the current block (copy/CTA match checkout error). */
  const [distanceBlockReason, setDistanceBlockReason] = useState<string | null>(null);
  /** Master address id the serviceability result was evaluated for (`undefined` = pending/unknown). */
  const [serviceabilityAddressId, setServiceabilityAddressId] = useState<string | null | undefined>(
    undefined
  );
  /** CUT 7 — soft notice after addresses-updated revalidation (retain cart). */
  const [deliveryAddressRevalidatedNotice, setDeliveryAddressRevalidatedNotice] = useState(false);
  const [deliveryUnavailableDialogOpen, setDeliveryUnavailableDialogOpen] = useState(false);
  const [buyerNote, setBuyerNote] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const profilePhoneDigitsRef = useRef("");
  const [busy, setBusy] = useState(false);
  /** 동일 주문 시도 내 재전송·더블탭 멱등 키 (checkout 입력 변경 시 초기화) */
  const clientOrderKeyRef = useRef<string | null>(null);
  const orderSubmitFlightRef = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  const [deliveryEtaLabel, setDeliveryEtaLabel] = useState<string | null>(null);
  const [deliveryEtaBusy, setDeliveryEtaBusy] = useState(false);
  const [globalRideTimeSource, setGlobalRideTimeSource] = useState<"store" | "google" | null>(null);
  const deliveryEtaLastOkKeyRef = useRef<string | null>(null);
  const deliveryEtaPreviewAbortRef = useRef<AbortController | null>(null);
  const [hoursTick, setHoursTick] = useState(0);
  const [profileSnap, setProfileSnap] = useState<ProfileContactSnap | null>(null);
  const [checkoutContactReady, setCheckoutContactReady] = useState(false);
  const checkoutContactFetchGenRef = useRef(0);
  const checkoutFooterRef = useRef<HTMLDivElement>(null);
  /** 배송지 라디오 — 사용자가 직접 고른 뒤에는 자동 대표 주소 보정하지 않음 */
  const userPickedDeliveryAddressRef = useRef(false);

  /** 승인 매장 id → 표시명 — `shop` 주소 카드·장바구니 배송지와 주소 관리 동일 */
  const [approvedStoresById, setApprovedStoresById] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [savedAddresses, setSavedAddresses] = useState<UserAddressDTO[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [addressBookHydrated, setAddressBookHydrated] = useState(false);
  const [legacyLsNoticeCount, setLegacyLsNoticeCount] = useState(0);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string>("cod");
  const [clearCartConfirmOpen, setClearCartConfirmOpen] = useState(false);
  /** v4 W3 UI-17 — 빈 장바구니의 다른 매장 「이 매장 비우기」 확인 대상 */
  const [otherBucketClearTarget, setOtherBucketClearTarget] = useState<{
    storeId: string;
    storeName: string;
  } | null>(null);
  const [checkoutConfirmOpen, setCheckoutConfirmOpen] = useState(false);
  const [checkoutConfirmPayload, setCheckoutConfirmPayload] = useState<{
    phoneLabel: string;
    addressLabel: string;
    paymentLabel: string;
    orderSummaryLabel: string;
    requestLabel: string;
    giftUsedPhp: number;
    giftForfeitedPhp: number;
  } | null>(null);
  const goCartBack = useStoreCartBack(storeSlug, {
    overlayOpen: checkoutConfirmOpen,
    onCloseOverlay: () => {
      setCheckoutConfirmOpen(false);
      setCheckoutConfirmPayload(null);
    },
  });
  const [appliedCouponCampaignId, setAppliedCouponCampaignId] = useState<string | null>(null);
  const [appliedUserCouponId, setAppliedUserCouponId] = useState<string | null>(null);
  const [couponQuotes, setCouponQuotes] = useState<StoreCouponQuote[]>([]);
  /** CG-03 — 주문 시 쿠폰·상품권 거절 후 서버 기준으로 견적·보유 상품권을 다시 받는다 */
  const [couponQuotesReloadNonce, setCouponQuotesReloadNonce] = useState(0);
  /** v4 W3 PERF-08 — 쿠폰 조회를 이미 한 매장 id (첫 조회만 즉시) */
  const couponQuotesFetchedStoreIdRef = useRef<string | null>(null);
  const [eligibleGiftsReloadNonce, setEligibleGiftsReloadNonce] = useState(0);
  const couponChoiceLockedRef = useRef(false);
  const appliedUserCouponIdRef = useRef<string | null>(null);
  appliedUserCouponIdRef.current = appliedUserCouponId;
  const [eligibleGifts, setEligibleGifts] = useState<CheckoutEligibleGift[]>([]);
  const [appliedGiftInstanceId, setAppliedGiftInstanceId] = useState<string | null>(null);
  const appliedGiftInstanceIdRef = useRef<string | null>(null);
  /**
   * CG-01 — 상품권 소멸(GFT-04 1회 전액 소진) 동의: 어떤 상품권에 얼마까지 동의했는지.
   * 선택 뒤 수량·쿠폰·수령 방식 변경으로 소멸액이 커지면 주문 확인 전에 같은 동의창을 다시 띄운다.
   */
  const giftForfeitConsentRef = useRef<{ instanceId: string; php: number } | null>(null);
  const [pendingCheckoutForfeit, setPendingCheckoutForfeit] = useState<{
    giftUsed: number;
    giftForfeited: number;
  } | null>(null);
  appliedGiftInstanceIdRef.current = appliedGiftInstanceId;

  useLayoutEffect(() => {
    if (!cartHydrationFirstRenderRef.current) {
      cartHydrationFirstRenderRef.current = true;
      markCartHydrationStage("first_render_ms");
      noteCartHydrationRender(false);
    } else {
      noteCartHydrationRender(true);
    }
    cartRenderAudit("StoreCommerceCartPageClient", {
      reason: "render",
      context_changed: true,
    });
  });

  useEffect(() => {
    scheduleStoreCartIdleTask(() => {
      const digits = readInitialBuyerPhoneFromProfileCache();
      if (digits) {
        profilePhoneDigitsRef.current = digits;
        setBuyerPhone((prev) => prev || digits);
      }
      const paint = readStoreCartCheckoutCachePaint();
      if (paint.cachedAddresses?.length) setSavedAddresses(paint.cachedAddresses);
      if (paint.cachedAddresses?.length || paint.profileDigits) setCheckoutContactReady(true);
    });
  }, []);

  useEffect(() => {
    scheduleStoreCartIdleTask(() => {
      void router.prefetch(BUYER_STORE_ORDERS_LIST_PATH);
      void router.prefetch("/my/store-orders");
    });
  }, [router]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const id = window.setInterval(() => setHoursTick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const loadStore = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = !!opts?.silent;
      const summaryT0 = performance.now();
      try {
        const sumRes = await fetchStoreSummaryDeduped(storeSlug);
        const summaryMs = Math.round(performance.now() - summaryT0);
        const parsed = parseStoreSummaryPayload(sumRes.json);
        if (sumRes.status === 200 && parsed.ok && parsed.store?.id) {
          setStoreLoadFailed(false);
          const head = parseStoreCartHeadFromPublicJson(
            storeSlug,
            parsed.store as Record<string, unknown>,
            parsed.meta as Record<string, unknown> | undefined
          );
          setStore(head);
          patchBucketMeta(head.id, { storeSlug: head.slug, storeName: head.store_name });
          dibayCartFlowV2Log({
            slug: storeSlug,
            store_summary_fetch_ms: summaryMs,
            cache_hit: peekStoreCartHeadFromSummaryCache(storeSlug) ? 1 : 0,
            ...dibayCartFlowWorstStage({ store_summary: summaryMs }),
          });
          return;
        }
        const pubT0 = performance.now();
        const { json, status } = await fetchStorePublicBySlugDeduped(storeSlug);
        const pubMs = Math.round(performance.now() - pubT0);
        const j = json as {
          ok?: boolean;
          store?: Record<string, unknown>;
          meta?: Record<string, unknown>;
        };
        if (status !== 200 || !j?.ok || !j.store) {
          if (!silent) {
            setStoreLoadFailed(true);
            setStore(null);
          }
          return;
        }
        setStoreLoadFailed(false);
        const head = parseStoreCartHeadFromPublicJson(
          storeSlug,
          j.store as Record<string, unknown>,
          j.meta
        );
        setStore(head);
        patchBucketMeta(head.id, { storeSlug: head.slug, storeName: head.store_name });
        dibayCartFlowV2Log({
          slug: storeSlug,
          store_summary_fetch_ms: summaryMs,
          ...dibayCartFlowWorstStage({ store_summary: summaryMs, store_public: pubMs }),
        });
      } catch {
        if (!silent) {
          setStoreLoadFailed(true);
          setStore(null);
        }
      } finally {
        if (!silent) setStoreLoading(false);
      }
    },
    [storeSlug, patchBucketMeta]
  );

  useEffect(() => {
    setStoreLoadFailed(false);
    const cached =
      peekStoreCartHeadFromSummaryCache(storeSlug) ?? peekStoreCartHeadFromPublicCache(storeSlug);
    if (cached) {
      setStore(cached);
      setStoreLoading(false);
      void loadStore({ silent: true });
    } else {
      setStoreLoading(true);
      void loadStore();
    }
  }, [loadStore, storeSlug]);

  useEffect(() => {
    if (!store?.id) {
      setAppliedCouponCampaignId(null);
      setAppliedUserCouponId(null);
      return;
    }
    const session = readStoreCheckoutCouponSession(store.id);
    setAppliedCouponCampaignId(session?.campaignId ?? null);
    setAppliedUserCouponId(session?.userCouponId ?? null);
  }, [store?.id]);

  const reloadStoreAfterOwnerMutation = useCallback(() => {
    void loadStore({ silent: true });
  }, [loadStore]);
  useStorePublicSlugCacheInvalidation(storeSlug, reloadStoreAfterOwnerMutation);

  /** 수량 변경 등 snapshot 갱신 시 API 재호출 없이 카트 메타만 보강 */
  useEffect(() => {
    const bucket = findCommerceCartBucketBySlug(cart.snapshot, storeSlug);
    if (!bucket) return;
    setStore((prev) => {
      if (prev?.id === bucket.storeId && prev.slug === bucket.storeSlug) {
        if (prev.store_name === bucket.storeName) return prev;
        return { ...prev, store_name: bucket.storeName };
      }
      return storeCartHeadFromCommerceBucket(bucket);
    });
    setStoreLoading(false);
  }, [cart.snapshot, storeSlug]);

  useRefetchOnPageShowRestore(() => void loadStore({ silent: true }));

  const cartBucket = useMemo(
    () => findCommerceCartBucketBySlug(cart.snapshot, storeSlug),
    [cart.snapshot, storeSlug]
  );

  const activeStoreId = store?.id ?? cartBucket?.storeId ?? null;
  const lines = activeStoreId ? cart.getLinesForStoreId(activeStoreId) : [];
  const subtotalPhp = activeStoreId ? cart.getSubtotalForStoreId(activeStoreId) : 0;

  const otherBuckets = activeStoreId ? cart.otherBucketsExcluding(activeStoreId) : [];

  /** API store head 전 — cart bucket 메타로 pass1 shell·CTA 즉시 (hydration marker 비차단) */
  const displayStore = useMemo((): StoreHead | null => {
    if (store) return store;
    if (!cartBucket) return null;
    return storeCartHeadFromCommerceBucket(cartBucket);
  }, [store, cartBucket]);

  const commerceStore = store ?? displayStore;

  /** 측정·빈 장바구니 포함 — `cart.hydrated` 와 동일. pass1 은 `displayStore` 로 store API 대기 생략 */
  const cartShellHydrationReady = cart.hydrated;

  useLayoutEffect(() => {
    if (!cart.hydrated || lines.length === 0) return;
    markCartHydrationStage("totals_ready_ms");
  }, [cart.hydrated, lines.length, subtotalPhp]);

  useLayoutEffect(() => {
    if (!cartShellHydrationReady || lines.length === 0 || !displayStore) return;
    markCartHydrationStage("first_button_interactive_ms");
  }, [cartShellHydrationReady, lines.length, displayStore?.id]);

  const checkoutShellLoggedRef = useRef(false);
  useLayoutEffect(() => {
    if (!cart.hydrated || checkoutShellLoggedRef.current) return;
    checkoutShellLoggedRef.current = true;
    const navT0 = getStoreCommerceCheckoutNavigationMark();
    const ms =
      navT0 > 0 && typeof performance !== "undefined" ? Math.max(0, performance.now() - navT0) : 0;
    const shellMs = Math.round(performance.now() - cartFlowMountT0Ref.current);
    if (!cartFlowShellLoggedRef.current) {
      cartFlowShellLoggedRef.current = true;
      dibayCartFlowV2Log({
        slug: storeSlug,
        cart_shell_visible_ms: shellMs,
        cart_items_apply_ms: ms > 0 ? ms : shellMs,
      });
    }
    if (lines.length === 0) return;
    deliveryTraceCheckoutShellMs(storeSlug, ms);
    deliveryPerfTraceLog(DELIVERY_PERF_TAG_CHECKOUT_SHELL, {
      event: "pass1_cart_lines_visible",
      slug: storeSlug,
      line_count: lines.length,
      store_from_api: !!store,
    });
  }, [cart.hydrated, lines.length, storeSlug, store]);

  const commerce = useMemo(
    () => parseCommerceExtrasFromHoursJson(store?.business_hours_json),
    [store?.business_hours_json]
  );

  const storeModeStaticEtaLabel = useMemo(() => {
    if (globalRideTimeSource !== "store") return null;
    return buildStoreDeliveryEtaLabelWithManualRide(commerce, commerce.deliveryRideDisplayManual, language);
  }, [globalRideTimeSource, commerce, language]);

  const checkoutPaymentOptions = useMemo(() => {
    if (!store) return [];
    return checkoutPaymentOptionsForCart(store.business_hours_json);
  }, [store]);

  useEffect(() => {
    if (checkoutPaymentOptions.length === 0) return;
    const ids = checkoutPaymentOptions.map((o) => o.id);
    setSelectedPaymentMethod((prev) =>
      ids.includes(prev as (typeof ids)[number]) ? prev : ids[0]!
    );
  }, [checkoutPaymentOptions]);

  /** undefined(구 장바구니)는 허용 — `every(l => l.pickupAvailable)` 만 쓰면 undefined가 전부 탈락 */
  const canPickup = lines.length > 0 && lines.every((l) => l.pickupAvailable !== false);
  const canDelivery = lines.length > 0 && lines.every((l) => l.localDeliveryAvailable !== false);
  const canShip = lines.length > 0 && lines.every((l) => l.shippingAvailable !== false);

  /**
   * 포장 픽업: 매장 설정 + 담긴 상품 플래그.
   * 배달: 매장 「배달 가능」 또는(택배 전용 상품만 있을 때) 줄 단위 shipping.
   * 화면 라벨은 「배달」 하나 — API 타입은 local_delivery 우선, 없으면 shipping.
   */
  const { offerPickup, offerDelivery, offerShip } = useMemo(() => {
    if (!store || lines.length === 0) {
      return { offerPickup: false, offerDelivery: false, offerShip: false };
    }
    const op = canPickup && store.pickup_available !== false;
    const od = store.delivery_available === true;
    const os = canShip;
    return { offerPickup: op, offerDelivery: od, offerShip: os };
  }, [store, lines.length, canPickup, canShip]);

  const deliveryFulfillmentMode = useMemo((): Fulfillment | null => {
    if (offerDelivery) return "local_delivery";
    if (offerShip) return "shipping";
    return null;
  }, [offerDelivery, offerShip]);

  const needsAddressAndPhone =
    fulfillment === "local_delivery" || fulfillment === "shipping";

  const storePickupLines = useMemo(
    () =>
      /** 주소 단일 정의 2단계 — 매장 픽업 주소 = 매장 행 전체 단계 */
      store ? storeFullAddressLines(store) : [],
    [store]
  );

  useEffect(() => {
    if (!cart.hydrated || !store) return;
    if (lines.length > 0) {
      clearLastCheckoutOrderId(store.id);
      return;
    }
    const remembered = getLastCheckoutOrderId(store.id);
    if (!remembered) return;
    clearLastCheckoutOrderId(store.id);
    navigateToBuyerStoreOrderChat(remembered, router, { storeSlug });
  }, [cart.hydrated, store?.id, lines.length, router]);

  useEffect(() => {
    scheduleStoreCartIdleTask(() => {
      markCartHydrationStage("addresses_deferred_scheduled_ms");
      const { entries } = loadDeliveryAddressBook();
      if (entries.length > 0) {
        setLegacyLsNoticeCount(entries.length);
        clearDeliveryAddressBookStorage();
      }
      setAddressBookHydrated(true);
      markCartHydrationExpensiveEffectsDone();
    });
  }, []);

  useEffect(() => {
    userPickedDeliveryAddressRef.current = false;
  }, [storeSlug]);

  const profileAddressSummary = useMemo(() => {
    if (!profileSnap) return "";
    return (
      getLocationLabelIfValid(profileSnap.region, profileSnap.city)?.trim() ||
      profileSnap.freeSummaryLine.trim()
    );
  }, [profileSnap]);

  const profileDeliveryReady = profileAddressSummary.length >= 3;

  /** 카드 본문 표시용 — 지역 ID·한 줄 주소·상세 모두 합쳐서 노출 */
  const profileAddressBodyText = useMemo(() => {
    if (!profileSnap) return "";
    const parts = [
      getLocationLabelIfValid(profileSnap.region, profileSnap.city)?.trim() ?? "",
      profileSnap.freeSummaryLine.trim(),
      profileSnap.addressDetail.trim(),
    ].filter((s) => s.length > 0);
    return parts.join("\n");
  }, [profileSnap]);

  const profileLinkedAddressRow = useMemo((): UserAddressDTO | null => {
    const id = profileSnap?.userAddressId?.trim();
    if (!id) return null;
    return savedAddresses.find((a) => a.id === id) ?? null;
  }, [profileSnap?.userAddressId, savedAddresses]);

  /** 주소 단일 정의 2단계 (D8) — 저장 주소 없이 연락처 한 줄만 있을 때도 전체 단계로(예전 한 줄 = legacyLine) */
  const profileAddressFallbackParts = useMemo(() => {
    if (!profileSnap || profileLinkedAddressRow) return null;
    const full = formatAddress(
      {
        country: "PH",
        legacyLine:
          profileSnap.freeSummaryLine.trim() ||
          getLocationLabelIfValid(profileSnap.region, profileSnap.city)?.trim() ||
          null,
        unit: profileSnap.addressDetail.trim() || null,
      },
      "full",
    );
    const primaryLines = [full.title, full.address].filter((x): x is string => Boolean(x));
    return { primaryLines, detailLine: full.detail };
  }, [profileSnap, profileLinkedAddressRow]);

  const linkedStoreIdsForCart = useMemo(() => {
    const ids = new Set<string>();
    for (const a of savedAddresses) {
      if (a.labelType !== "shop") continue;
      const id = a.linkedStoreId?.trim();
      if (id) ids.add(id);
    }
    const pl = profileLinkedAddressRow;
    if (pl?.labelType === "shop") {
      const id = pl.linkedStoreId?.trim();
      if (id) ids.add(id);
    }
    return Array.from(ids);
  }, [savedAddresses, profileLinkedAddressRow]);

  useEffect(() => {
    if (linkedStoreIdsForCart.length === 0) {
      setApprovedStoresById(new Map());
      return;
    }
    let cancelled = false;
    scheduleStoreCartIdleTask(() => {
      void (async () => {
        const m = await fetchApprovedStoresByIdMap();
        if (!cancelled) setApprovedStoresById(m);
      })();
    });
    return () => {
      cancelled = true;
    };
  }, [linkedStoreIdsForCart]);

  /** 선택된 배달 주소 행(대표 주소) — 배달 위치 판정·확인 창 주소가 같은 행을 쓴다 */
  const checkoutDeliveryAddressRow = useMemo((): UserAddressDTO | null => {
    const savedId = parseUserAddressIdFromDeliverySelection(selectedAddressId);
    const master = findCartMasterDeliveryAddress(savedAddresses);
    return selectedAddressId === PROFILE_DELIVERY_SELECTION_ID
      ? profileLinkedAddressRow && profileLinkedAddressRow.isDefaultMaster
        ? profileLinkedAddressRow
        : master && profileSnap?.userAddressId === master.id
          ? master
          : null
      : savedId && master && master.id === savedId
        ? master
        : null;
  }, [selectedAddressId, savedAddresses, profileLinkedAddressRow, profileSnap?.userAddressId]);

  const resolvedCheckoutGeo = useMemo(() => {
    const row = checkoutDeliveryAddressRow;
    if (row) return resolveCheckoutDeliveryGeoFromUserAddress(row);

    if (selectedAddressId === PROFILE_DELIVERY_SELECTION_ID && profileSnap) {
      const rid = profileSnap.region.trim();
      const cid = profileSnap.city.trim();
      if (rid && cid && getLocationLabelIfValid(rid, cid)) {
        const norm = normalizeStoreAddressPh({
          region: rid,
          city: cid,
          address1: profileSnap.freeSummaryLine.trim() || getLocationLabelIfValid(rid, cid) || "",
          address2: profileSnap.addressDetail.trim() || null,
        });
        if (norm.region && norm.city && norm.address1) {
          return {
            regionId: norm.region,
            cityId: norm.city,
            lguId: "",
            summaryLine: norm.address1,
            detailLine: norm.address2 ?? "",
          };
        }
      }
    }
    return null;
  }, [checkoutDeliveryAddressRow, selectedAddressId, profileSnap]);

  const region = resolvedCheckoutGeo?.regionId ?? "";
  const city = resolvedCheckoutGeo?.cityId ?? "";
  const addressDetail = resolvedCheckoutGeo?.detailLine ?? "";
  const summaryForSubmit = useMemo(
    () =>
      resolvedCheckoutGeo?.summaryLine.trim() ||
      getLocationLabelIfValid(region, city)?.trim() ||
      "",
    [resolvedCheckoutGeo?.summaryLine, region, city]
  );

  const deliveryUserAddressIdForSubmit = useMemo(() => {
    if (fulfillment !== "local_delivery") return null;
    const master = findCartMasterDeliveryAddress(savedAddresses);
    if (selectedAddressId === PROFILE_DELIVERY_SELECTION_ID) {
      const pid = profileSnap?.userAddressId?.trim() || null;
      if (pid && master?.id === pid) return pid;
      /** checkout-contact default_delivery is master; allow when list not yet filtered. */
      return pid;
    }
    const uid = parseUserAddressIdFromDeliverySelection(selectedAddressId);
    if (uid && master?.id === uid) return uid;
    return null;
  }, [fulfillment, selectedAddressId, profileSnap?.userAddressId, savedAddresses]);

  const orderSubmitFingerprint = useMemo(() => {
    if (!store || !cart.snapshot) return "";
    const bucket = Object.values(cart.snapshot.carts).find((b) => b.storeId === store.id);
    const rawLines = bucket?.lines ?? [];
    const lineParts = rawLines.map((l) => {
      const wire = l.modifierWire ?? { pick: { ...l.optionSelections }, qty: {} };
      return {
        product_id: l.productId,
        qty: l.qty,
        modifier_selections: wire,
        line_note: (l.lineNote ?? "").trim(),
      };
    });
    return JSON.stringify({
      store_id: store.id,
      lines: lineParts,
      fulfillment_type: fulfillment,
      buyer_note: buyerNote.trim(),
      buyer_phone: parsePhMobileInput(buyerPhone),
      payment_method: selectedPaymentMethod,
      delivery_address_summary: summaryForSubmit.trim(),
      delivery_address_detail: addressDetail.trim(),
      delivery_region: region.trim(),
      delivery_city: city.trim(),
      delivery_user_address_id: deliveryUserAddressIdForSubmit ?? "",
      selected_address_id: selectedAddressId ?? "",
      /** ORD-C-08 — 쿠폰·상품권 선택이 바뀌면 다른 주문 시도(키 재사용 금지) */
      coupon_campaign_id: appliedCouponCampaignId ?? "",
      user_coupon_id: appliedUserCouponId ?? "",
      gift_instance_id: appliedGiftInstanceId ?? "",
    });
  }, [
    store?.id,
    cart.snapshot,
    fulfillment,
    buyerNote,
    buyerPhone,
    selectedPaymentMethod,
    summaryForSubmit,
    addressDetail,
    region,
    city,
    deliveryUserAddressIdForSubmit,
    selectedAddressId,
    appliedCouponCampaignId,
    appliedUserCouponId,
    appliedGiftInstanceId,
  ]);

  /**
   * CRT-02 — 장바구니 진입·줄 구성 변경·주문 실패 후 서버 재검증(읽기 전용).
   * 가격 변경 줄은 서버 단가로 갱신, 품절·판매 중지·옵션 변경 줄은 사유 표시.
   * 요청 키에서 가격·사유를 빼서 반영 결과가 재요청을 부르지 않는다.
   */
  const [cartRevalidateTick, setCartRevalidateTick] = useState(0);
  const [cartRevalidatedNotice, setCartRevalidatedNotice] = useState(false);
  /** S-05 — 재검증이 매장 단위 `store_not_selling` 을 돌려준 매장 id */
  const [revalidationNotSellingStoreId, setRevalidationNotSellingStoreId] = useState<string | null>(null);
  const cartRevalidationKey =
    store?.id && lines.length > 0 && viewerUserId && viewerUserId !== "guest"
      ? storeCartRevalidationRequestKey(store.id, fulfillment, lines)
      : "";
  const cartLinesRef = useRef(lines);
  cartLinesRef.current = lines;
  const { applyLineRevalidation } = cart;
  useEffect(() => {
    const storeId = store?.id;
    if (!cartRevalidationKey || !storeId) return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const rows = await postStoreCartRevalidation({
            storeId,
            fulfillment,
            lines: cartLinesRef.current,
            signal: ac.signal,
            onStoreLevelBlock: () => {
              if (!ac.signal.aborted) setRevalidationNotSellingStoreId(storeId);
            },
          });
          if (!rows || ac.signal.aborted) return;
          const patches = revalidationLinesToPatches(rows);
          if (revalidationPatchesChangeCart(cartLinesRef.current, patches)) {
            setCartRevalidatedNotice(true);
          }
          applyLineRevalidation(storeId, patches);
        } catch {
          /* 네트워크 오류·중단 — 카트 표시는 그대로, 주문 시 서버가 최종 판정 */
        }
      })();
    }, 300);
    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [cartRevalidationKey, cartRevalidateTick, store?.id, fulfillment, applyLineRevalidation]);

  useEffect(() => {
    /** ORD-C-07 — 같은 입력으로 보냈다가 응답을 못 받은 키가 있으면 재사용, 아니면 새 시도 */
    clientOrderKeyRef.current =
      store?.id && orderSubmitFingerprint
        ? readPendingStoreOrderClientKey(store.id, orderSubmitFingerprint)
        : null;
  }, [orderSubmitFingerprint, store?.id]);

  useEffect(() => {
    deliveryEtaPreviewAbortRef.current?.abort();
    deliveryEtaPreviewAbortRef.current = null;
    setDeliveryEtaLabel(null);
    setDeliveryEtaBusy(false);
    deliveryEtaLastOkKeyRef.current = null;
  }, [storeSlug, fulfillment, deliveryUserAddressIdForSubmit]);

  useEffect(() => {
    if (fulfillment !== "local_delivery") {
      setGlobalRideTimeSource("store");
      return;
    }
    let cancelled = false;
    scheduleStoreCartIdleTask(() => {
      void (async () => {
        const rideT0 = performance.now();
        try {
          const source = await fetchDeliveryRideTimeSourceDeduped();
          if (cancelled) return;
          setGlobalRideTimeSource(source);
          dibayCartFlowV2Log({
            slug: storeSlug,
            ride_time_fetch_ms: Math.round(performance.now() - rideT0),
          });
        } catch {
          if (!cancelled) setGlobalRideTimeSource("store");
        }
      })();
    });
    return () => {
      cancelled = true;
    };
  }, [fulfillment]);

  const loadDeliveryEtaPreview = useCallback(async () => {
    if (!globalRideTimeSource || globalRideTimeSource !== "google") return;
    const slug = storeSlug.trim();
    if (!slug || fulfillment !== "local_delivery") return;
    const aid = deliveryUserAddressIdForSubmit?.trim();
    if (!aid) return;
    const dedupeKey = `${slug}|${aid}`;
    if (deliveryEtaLastOkKeyRef.current === dedupeKey) return;
    deliveryEtaPreviewAbortRef.current?.abort();
    const ac = new AbortController();
    deliveryEtaPreviewAbortRef.current = ac;
    setDeliveryEtaBusy(true);
    try {
      const { status, json } = await fetchStoreDeliveryEtaDeduped(storeSlug, aid, {
        signal: ac.signal,
        trace: {
          component: "StoreCommerceCartPageClient",
          reason: "delivery_eta_preview",
          triggeredBy: "user_click",
        },
      });
      if (ac.signal.aborted) return;
      if (status !== 200) {
        setDeliveryEtaLabel(null);
        return;
      }
      const j = json as { ok?: boolean; etaLabel?: string };
      setDeliveryEtaLabel(typeof j.etaLabel === "string" ? j.etaLabel : null);
      if (j.ok === true) deliveryEtaLastOkKeyRef.current = dedupeKey;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setDeliveryEtaLabel(null);
    } finally {
      if (!ac.signal.aborted) setDeliveryEtaBusy(false);
    }
  }, [storeSlug, fulfillment, deliveryUserAddressIdForSubmit, globalRideTimeSource]);

  /** 배달: 저장 주소 + 프로필 기본 배달만. 장바구니 전용 localStorage 주소는 제거됨 */
  const deliveryAddressReady =
    fulfillment === "local_delivery"
      ? Boolean(deliveryUserAddressIdForSubmit) && isCheckoutDeliveryGeoReady(resolvedCheckoutGeo)
      : isCheckoutDeliveryGeoReady(resolvedCheckoutGeo);

  /** 장바구니 카드 — `+63 900 000 0000` */
  const formattedPhoneDisplay = useMemo(() => {
    const d = parsePhMobileInput(buyerPhone);
    if (d.length === 0) return "";
    return formatPhMobileDisplayPlus63(d);
  }, [buyerPhone]);

  const applyCheckoutBuyerPhone = useCallback(
    (sources: {
      selectedAddressPhone?: string | null;
      defaultDeliveryPhone?: string | null;
      checkoutContactPhone?: string | null;
    }) => {
      setBuyerPhone((prev) =>
        resolveStoreCheckoutBuyerPhoneDigits({
          ...sources,
          profilePhone: profilePhoneDigitsRef.current,
          currentDigits: prev,
        })
      );
    },
    []
  );

  const bootstrapCheckoutIdentity = useCallback(async () => {
    const gen = ++checkoutContactFetchGenRef.current;
    const deferredT0 = performance.now();
    const cachePaint = readStoreCartCheckoutCachePaint();
    if (cachePaint.cachedAddresses?.length) {
      setSavedAddresses(cachePaint.cachedAddresses);
    }
    if (cachePaint.profileDigits) {
      profilePhoneDigitsRef.current = cachePaint.profileDigits;
      applyCheckoutBuyerPhone({ checkoutContactPhone: cachePaint.profileDigits });
      setCheckoutContactReady(true);
    }
    let contactPack: { status: number; json: unknown; ms: number; cached: boolean } | undefined;
    let addressRes:
      | ({ ok: boolean; rows: UserAddressDTO[]; ms: number } & Record<string, unknown>)
      | undefined;
    try {
      const profilePeek = peekMeProfileCached();
      const contactCached = !!peekMeCheckoutContactCached();
      const contactT0 = performance.now();
      const addressesT0 = performance.now();
      const [contactOut, profileRes, addressOut] = await Promise.all([
        fetchMeCheckoutContactDeduped().then((r) => ({
          status: r.status,
          json: r.json,
          ms: Math.round(performance.now() - contactT0),
          cached: contactCached,
        })),
        profilePeek ? Promise.resolve(profilePeek) : fetchMeProfileDeduped(),
        fetchMeAddressesListSingleFlight().then((r) => ({
          ...r,
          ms: Math.round(performance.now() - addressesT0),
        })),
      ]);
      contactPack = contactOut;
      addressRes = addressOut;

      if (gen !== checkoutContactFetchGenRef.current) return;

      if (addressRes.ok) {
        setSavedAddresses(addressRes.rows);
        if (addressRes.rows.length > 0) writeCachedMeAddressList(addressRes.rows);
      } else if (!cachePaint.cachedAddresses?.length) {
        setSavedAddresses([]);
      }

      let profileDigits = "";
      const profileJson = profileRes.json as { ok?: boolean; profile?: ProfileRow | null };
      if (profileRes.status >= 200 && profileRes.status < 300 && profileJson?.ok && profileJson.profile) {
        profileDigits = parsePhMobileInput(resolveProfilePhoneDb09(profileJson.profile) ?? "");
      }
      profilePhoneDigitsRef.current = profileDigits;

      const json = contactPack.json as {
        ok?: boolean;
        contact_phone?: string | null;
        profile_phone?: string | null;
        contact_address?: string | null;
        default_delivery?: {
          user_address_id: string;
          phone: string | null;
          app_region_id: string | null;
          app_city_id: string | null;
          summary_line: string;
          address_detail: string;
        } | null;
      };

      if (!json.ok) {
        setProfileSnap(null);
        applyCheckoutBuyerPhone({ checkoutContactPhone: profileDigits });
        return;
      }

      const contactPhone = parsePhMobileInput(
        json.contact_phone ?? json.profile_phone ?? profileDigits ?? ""
      );
      const dd = json.default_delivery;

      if (dd?.user_address_id) {
        const snap: ProfileContactSnap = {
          userAddressId: dd.user_address_id,
          phone: parsePhMobileInput(dd.phone ?? contactPhone),
          region: dd.app_region_id ?? "",
          city: dd.app_city_id ?? "",
          freeSummaryLine: (dd.summary_line ?? "").trim(),
          addressDetail: (dd.address_detail ?? "").trim(),
        };
        setProfileSnap(snap);
        applyCheckoutBuyerPhone({
          defaultDeliveryPhone: dd.phone ?? contactPhone,
          checkoutContactPhone: contactPhone,
        });
        return;
      }

      let nextRegion = "";
      let nextCity = "";
      let nextFree = "";
      let nextDetail = "";
      const raw = json.contact_address?.trim();
      if (raw) {
        const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? "";
        const rest = raw.split(/\r?\n/).slice(1).join("\n").trim();
        const ids = parseLocationLabelToIds(firstLine);
        if (ids) {
          nextRegion = ids.regionId;
          nextCity = ids.cityId;
          nextDetail = rest;
        } else {
          nextFree = firstLine;
          nextDetail = rest;
        }
      }
      const snap: ProfileContactSnap = {
        userAddressId: null,
        phone: contactPhone,
        region: nextRegion,
        city: nextCity,
        freeSummaryLine: nextFree,
        addressDetail: nextDetail,
      };
      setProfileSnap(snap);
      applyCheckoutBuyerPhone({ checkoutContactPhone: contactPhone });
    } catch {
      if (gen === checkoutContactFetchGenRef.current) setProfileSnap(null);
    } finally {
      if (gen === checkoutContactFetchGenRef.current) {
        setCheckoutContactReady(true);
        if (!cartFlowDeferredLoggedRef.current) {
          cartFlowDeferredLoggedRef.current = true;
          const deferredMs = Math.round(performance.now() - deferredT0);
          dibayCartFlowV2Log({
            slug: storeSlug,
            deferred_ready_ms: deferredMs,
            checkout_contact_fetch_ms: contactPack?.ms ?? null,
            addresses_fetch_ms: addressRes?.ms ?? null,
            cache_hit: contactPack?.cached ? 1 : 0,
            singleflight_hit: contactPack?.cached ? 1 : 0,
            query_count: 2,
            ...dibayCartFlowWorstStage({
              checkout_contact: contactPack?.ms,
              addresses: addressRes?.ms,
            }),
          });
        }
      }
    }
  }, [applyCheckoutBuyerPhone, storeSlug]);

  useEffect(() => {
    if (!checkoutContactReady || !needsAddressAndPhone) return;
    const savedId = parseUserAddressIdFromDeliverySelection(selectedAddressId);
    const row = savedId ? savedAddresses.find((a) => a.id === savedId) : undefined;
    applyCheckoutBuyerPhone({
      selectedAddressPhone: row?.phoneNumber ?? null,
      checkoutContactPhone: profileSnap?.phone ?? null,
    });
  }, [
    checkoutContactReady,
    needsAddressAndPhone,
    selectedAddressId,
    savedAddresses,
    profileSnap?.phone,
    applyCheckoutBuyerPhone,
  ]);

  /** 결제 폼이 보일 때만 연락처·주소 — idle/deferred(첫 cart shell 비차단) */
  useEffect(() => {
    if (!cart.hydrated || lines.length === 0) return;
    scheduleStoreCartIdleTask(() => {
      markCartHydrationStage("checkout_deferred_scheduled_ms");
      void bootstrapCheckoutIdentity();
    });
  }, [cart.hydrated, lines.length, bootstrapCheckoutIdentity]);

  useLayoutEffect(() => {
    if (!checkoutConfirmOpen) return;
    scrollAppShellForStoreCheckoutConfirm(checkoutFooterRef.current);
  }, [checkoutConfirmOpen]);

  useEffect(() => {
    patchPlatformPopupCriticalRuntimeFlags({
      paymentCritical: checkoutConfirmOpen,
      orderSubmitCritical: busy,
      orderConfirmationCritical: checkoutConfirmOpen,
    });
    return () =>
      patchPlatformPopupCriticalRuntimeFlags({
        paymentCritical: false,
        orderSubmitCritical: false,
        orderConfirmationCritical: false,
      });
  }, [checkoutConfirmOpen, busy]);

  useEffect(() => {
    const onAddressesUpdated = () => {
      if (lines.length === 0) return;
      // CUT 7 policy: RETAIN_AND_REVALIDATE (see cart-address-change-policy.ts)
      userPickedDeliveryAddressRef.current = false;
      setDeliveryAddressRevalidatedNotice(true);
      void bootstrapCheckoutIdentity();
    };
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    return () => window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
  }, [bootstrapCheckoutIdentity, lines.length]);

  /** In-place 로그인·로그아웃 — 이전 viewer 기준 연락처·주소 상태를 새 viewer 로 재부트스트랩 */
  const bootstrappedViewerRef = useRef(viewerUserId);
  useEffect(() => {
    if (bootstrappedViewerRef.current === viewerUserId) return;
    bootstrappedViewerRef.current = viewerUserId;
    if (lines.length === 0) return;
    userPickedDeliveryAddressRef.current = false;
    void bootstrapCheckoutIdentity();
  }, [viewerUserId, bootstrapCheckoutIdentity, lines.length]);

  /**
   * API identity is store slug (+ server master address). Local cart selection ids are not
   * request params — address changes invalidate via SAMARKET_ADDRESSES_UPDATED_EVENT.
   */
  const serviceabilitySlug = store?.slug?.trim() || storeSlug.trim();
  const cartNeedsServiceability = fulfillment === "local_delivery" && lines.length > 0;

  useEffect(() => {
    const slug = serviceabilitySlug;
    if (!slug || !cartNeedsServiceability) {
      setDistanceOutOfRange(false);
      setServiceabilityAddressId(undefined);
      return;
    }
    const viewerId = viewerUserId === "guest" ? null : viewerUserId;
    let cancelled = false;
    let ac: AbortController | null = null;
    const run = () => {
      ac?.abort();
      ac = new AbortController();
      setServiceabilityAddressId(undefined);
      void fetchStoreDeliveryServiceabilityClient(slug, ac.signal, { viewerUserId: viewerId }).then(
        (svc) => {
          if (cancelled) return;
          setDistanceOutOfRange(isDeliveryDistanceOrderBlocked(svc, { viewerIsGuest: viewerId == null }));
          setDistanceBlockReason(svc.ok === true ? (svc.reason ?? null) : null);
          setServiceabilityAddressId(svc.ok === true ? (svc.addressId ?? null) : undefined);
        }
      );
    };
    run();
    const onAddressesUpdated = () => run();
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    return () => {
      cancelled = true;
      ac?.abort();
      window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    };
  }, [serviceabilitySlug, cartNeedsServiceability, viewerUserId]);

  useEffect(() => {
    if (!addressBookHydrated) return;
    setSelectedAddressId((sel) => {
      const defaultSel = resolveCartDefaultDeliverySelectionId(savedAddresses, profileSnap);
      if (userPickedDeliveryAddressRef.current) {
        if (isCartDeliverySelectionValid(sel, savedAddresses, profileSnap)) return sel;
        return defaultSel;
      }
      if (defaultSel) return defaultSel;
      if (isCartDeliverySelectionValid(sel, savedAddresses, profileSnap)) return sel;
      return null;
    });
  }, [addressBookHydrated, profileSnap, savedAddresses]);

  const selectDeliveryAddressId = useCallback(
    (selectionId: string) => {
      if (!canAcceptCartDeliverySelectionId(selectionId, savedAddresses, profileSnap)) {
        return;
      }
      userPickedDeliveryAddressRef.current = true;
      setSelectedAddressId(selectionId);
    },
    [savedAddresses, profileSnap],
  );

  useEffect(() => {
    if (!store) return;
    const del = deliveryFulfillmentMode;
    setFulfillment((prev) => {
      if (del && prev === del) return prev;
      if (del && offerPickup) {
        if (store.delivery_available === true) return del;
        return "pickup";
      }
      if (del) return del;
      if (offerPickup) return "pickup";
      return prev;
    });
  }, [store, offerPickup, deliveryFulfillmentMode]);

  const fulfillmentPrefAppliedRef = useRef(false);
  useEffect(() => {
    fulfillmentPrefAppliedRef.current = false;
  }, [storeSlug]);

  /** 매장 메뉴에서 고른 배달/포장 — 자동 보정 effect 뒤에 한 번 적용 */
  useEffect(() => {
    if (!cart.hydrated || !store?.slug || lines.length === 0) return;
    if (fulfillmentPrefAppliedRef.current) return;
    fulfillmentPrefAppliedRef.current = true;
    const pref = readStoreFulfillmentPref(store.slug);
    if (!pref) return;
    if (pref === "local_delivery" && deliveryFulfillmentMode) {
      setFulfillment(deliveryFulfillmentMode);
    } else if (pref === "pickup" && offerPickup) {
      setFulfillment("pickup");
    }
  }, [
    cart.hydrated,
    store?.slug,
    lines.length,
    deliveryFulfillmentMode,
    offerPickup,
  ]);

  const minOrderPhp = commerce.minOrderPhp ?? 0;
  const meetsMin = minOrderPhp <= 0 || subtotalPhp >= minOrderPhp;
  const minShortage = Math.max(0, minOrderPhp - subtotalPhp);
  const deliveryFeeForCheckout = resolveChargedDeliveryFeePhp(commerce, subtotalPhp, fulfillment);

  useEffect(() => {
    const sid = store?.id?.trim() ?? "";
    if (!sid) {
      setCouponQuotes([]);
      return;
    }
    /** v4 W3 PERF-08 — 매장 첫 조회는 즉시, 이후 금액 변경은 300ms debounce + 이전 요청 abort */
    const firstForStore = couponQuotesFetchedStoreIdRef.current !== sid;
    couponQuotesFetchedStoreIdRef.current = sid;
    const cancelFetch = scheduleStoreCartBestEligibleFetch({
      storeId: sid,
      itemGrossPhp: subtotalPhp,
      delayMs: firstForStore ? 0 : STORE_CART_COUPON_QUOTES_DEBOUNCE_MS,
      onError: () => setCouponQuotes([]),
      onResult: (json) => {
        if (!json?.ok) return;
        const quotes = (json.quotes ?? []) as StoreCouponQuote[];
        setCouponQuotes(quotes);
        const session = readStoreCheckoutCouponSession(sid);
        const locked = couponChoiceLockedRef.current;
        const best = pickBestEligibleCouponQuote(quotes);
        const resolved = resolveCartAppliedCoupon({
          quotes,
          sessionUserCouponId: session?.userCouponId ?? null,
          lockedUserCouponId: locked ? appliedUserCouponIdRef.current : null,
          userChoseNone: locked && !appliedUserCouponIdRef.current,
          /** C/D: auto-apply best when no handoff/lock */
          bestUserCouponId: best?.userCouponId ?? null,
        });
        setAppliedUserCouponId(resolved.userCouponId);
        setAppliedCouponCampaignId(resolved.campaignId);
        if (resolved.userCouponId && resolved.campaignId) {
          const q = quotes.find((row) => row.userCouponId === resolved.userCouponId);
          const couponNumber = q?.couponNumber?.trim() || session?.couponNumber?.trim() || "";
          if (couponNumber) {
            writeStoreCheckoutCouponSession({
              storeId: sid,
              campaignId: resolved.campaignId,
              userCouponId: resolved.userCouponId,
              couponNumber,
            });
          }
        } else if (!locked) {
          clearStoreCheckoutCouponSession();
          if (locked && appliedUserCouponIdRef.current && !resolved.userCouponId) {
            couponChoiceLockedRef.current = false;
          }
        } else if (locked && appliedUserCouponIdRef.current && !resolved.userCouponId) {
          couponChoiceLockedRef.current = false;
          clearStoreCheckoutCouponSession();
        }
      },
    });
    return cancelFetch;
  }, [store?.id, subtotalPhp, couponQuotesReloadNonce]);

  useEffect(() => {
    const sid = store?.id?.trim() ?? "";
    if (!sid) {
      setEligibleGifts([]);
      setAppliedGiftInstanceId(null);
      return;
    }
    let cancelled = false;
    void fetch(`/api/me/gift-certificates/checkout-eligible?storeId=${encodeURIComponent(sid)}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { ok?: boolean; gifts?: CheckoutEligibleGift[] } | null) => {
        if (cancelled || !json?.ok) return;
        const gifts = Array.isArray(json.gifts) ? json.gifts : [];
        setEligibleGifts(gifts);
        const still = gifts.some((g) => g.instanceId === appliedGiftInstanceIdRef.current);
        if (!still) setAppliedGiftInstanceId(null);
      })
      .catch(() => {
        if (!cancelled) {
          setEligibleGifts([]);
          setAppliedGiftInstanceId(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [store?.id, eligibleGiftsReloadNonce]);

  const paymentGrandTotalPhp = subtotalPhp + deliveryFeeForCheckout;
  const pickupGrandTotalPhp = subtotalPhp;

  const listSubtotalPhp = useMemo(
    () =>
      lines.reduce((s, l) => {
        const listU = resolveCartLineListUnitPhp(l) ?? l.unitPricePhp;
        return s + listU * l.qty;
      }, 0),
    [lines]
  );
  const discountAmountPhp = Math.max(0, listSubtotalPhp - subtotalPhp);
  const discountPercentOverall =
    listSubtotalPhp > 0 && discountAmountPhp > 0
      ? Math.round((discountAmountPhp / listSubtotalPhp) * 100)
      : 0;

  const freeDeliveryThresholdPhp = commerce.freeDeliveryOverPhp;
  /** 유료 자체배달 + 임계만: self_free_promo는 모드가 달라 여기 도달하지 않음 */
  const showFreeDeliveryProgress =
    fulfillment === "local_delivery" &&
    commerce.deliveryFeeMode === "self" &&
    freeDeliveryThresholdPhp != null &&
    freeDeliveryThresholdPhp > 0;
  const freeDeliveryProgressPct = showFreeDeliveryProgress
    ? Math.min(100, (subtotalPhp / freeDeliveryThresholdPhp!) * 100)
    : 0;
  const freeDeliveryMet =
    showFreeDeliveryProgress && subtotalPhp >= freeDeliveryThresholdPhp!;

  const frontCommerce = useMemo(() => {
    if (!commerceStore) return null;
    return resolveStoreFrontCommerceState(commerceStore.business_hours_json, commerceStore.is_open);
  }, [commerceStore, hoursTick]);

  /** WP8 — 영업 종료 60분 전부터 「마감임박 {HH:mm}에 주문이 마감돼요」 (자동 영업시간 설정 매장만) */
  const closingSoon = useMemo(() => {
    if (!commerceStore || frontCommerce?.isOpenForCommerce === false) return null;
    void hoursTick;
    return resolveStoreClosingSoon(
      readAutoBusinessHoursConfig(commerceStore.business_hours_json),
      new Date()
    );
  }, [commerceStore, frontCommerce, hoursTick]);

  /**
   * WP8 — 「함께 먹으면 좋아요」: 매장 메뉴 응답(이미 받은 캐시 우선, 없으면 같은 dedupe 요청 1회)의
   * 인기 순 → 추천 순. 새 데이터 소스 없음.
   */
  const upsellSlug = store?.slug?.trim() || "";
  const [upsellMenus, setUpsellMenus] = useState<{
    cards: StoreDetailProductCard[];
    popularIds: string[];
    recommendedIds: string[];
  } | null>(null);
  const [upsellExpanded, setUpsellExpanded] = useState(false);
  useEffect(() => {
    if (!upsellSlug) return;
    let cancelled = false;
    const apply = (json: unknown) => {
      const parsed = parseStoreMenusPayload(json);
      if (!parsed.ok || !Array.isArray(parsed.products)) return;
      setUpsellMenus({
        cards: parseStoreDetailProducts(parsed.products),
        popularIds: parsed.popularProductIds ?? [],
        recommendedIds: parsed.recommendedProductIds ?? [],
      });
    };
    const cached = peekStoreMenusPublicCache(upsellSlug);
    if (cached?.status === 200) {
      apply(cached.json);
      return;
    }
    void fetchStoreMenusDeduped(upsellSlug, { fetchPath: "cartUpsell" })
      .then((r) => {
        if (!cancelled && r.status === 200) apply(r.json);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [upsellSlug]);
  const linesProductKey = lines.map((l) => l.productId).join(",");
  const upsellProducts = useMemo(
    () =>
      upsellMenus
        ? pickCartUpsellProducts({
            cards: upsellMenus.cards,
            popularProductIds: upsellMenus.popularIds,
            recommendedProductIds: upsellMenus.recommendedIds,
            excludeProductIds: linesProductKey ? linesProductKey.split(",") : [],
          })
        : [],
    [upsellMenus, linesProductKey]
  );

  const ownerOrderBlocked = store?.can_order_store === false;
  const ownerOrderBlockedMessage = t("store_err_own_store_block");
  const distanceOrderBlocked = fulfillment === "local_delivery" && distanceOutOfRange;
  const distanceBlockCopy = resolveDeliveryDistanceBlockCopyKeys(distanceBlockReason);
  /** S-05 — 판매 미승인(샘플 포함): 담기는 허용, 주문 CTA 만 비활성 + 안내 (서버 `store_not_selling` 과 같은 판정) */
  const salesBlockedReason = resolveStoreSalesBlockedReason({
    salesAllowed:
      store?.id != null && revalidationNotSellingStoreId === store.id ? false : store?.sales_allowed,
    isSampleStore: store?.is_sample_store,
  });
  const salesBlockedMessage = salesBlockedReason
    ? t(storeSalesBlockedMessageKey(salesBlockedReason))
    : null;
  const checkoutBlocked =
    ownerOrderBlocked ||
    salesBlockedReason != null ||
    distanceOrderBlocked ||
    (frontCommerce != null && !frontCommerce.isOpenForCommerce);

  /** 직전 주소의 결과로 새 주소에 「배달 불가」 팝업을 띄우지 않도록 — 현재 선택 주소 결과일 때만 평가 */
  const serviceabilityMatchesSelection =
    serviceabilityAddressId !== undefined &&
    serviceabilityAddressId === parseUserAddressIdFromDeliverySelection(selectedAddressId);

  useEffect(() => {
    if (deliveryAddressRevalidatedNotice && distanceOrderBlocked && serviceabilityMatchesSelection) {
      setDeliveryUnavailableDialogOpen(true);
    }
  }, [deliveryAddressRevalidatedNotice, distanceOrderBlocked, serviceabilityMatchesSelection]);

  const navigateToStoreMenu = useCallback(() => {
    // FLOW: explicit store menu (메뉴 추가) — not HISTORY back.
    // HISTORY would return PRODUCT when stack is STORE→PRODUCT→CART (device-confirmed).
    const slug = store?.slug?.trim() || cartBucket?.storeSlug?.trim() || storeSlug.trim();
    if (!slug) {
      router.push("/stores");
      return;
    }
    markStoreDetailMenuTabsLanding();
    navigateToDeliveryStoreCard(router, {
      storeSlug: slug,
      storeId: store?.id?.trim() || cartBucket?.storeId?.trim() || null,
      saveScroll: false,
    });
  }, [store, cartBucket, storeSlug, router]);

  /** Hooks must run before any `return` below — Rules of Hooks */
  const deliveryFeeSummaryLabel = useMemo(() => {
    if (fulfillment !== "local_delivery") return formatMoneyPhp(0);
    if (commerce.deliveryFeeMode === "courier") {
      const label = commerce.deliveryCourierLabel?.trim();
      return label ? t("store_cod_with_partner", { label }) : t("store_cod_label");
    }
    if (commerce.deliveryFeeMode === "self_free_promo") {
      return (
        <span className="inline-flex flex-col items-end gap-0.5">
          <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
            <span className="text-[13px] font-semibold text-[color:var(--delivery-primary)]">{t("store_free_delivery_applied")}</span>
            {commerce.deliveryFeeStrikeReferencePhp != null &&
            commerce.deliveryFeeStrikeReferencePhp > 0 ? (
              <span className="text-[13px] font-medium text-sam-meta line-through">
                {formatMoneyPhp(commerce.deliveryFeeStrikeReferencePhp)}
              </span>
            ) : null}
          </span>
          <span>{formatMoneyPhp(deliveryFeeForCheckout)}</span>
        </span>
      );
    }
    return formatMoneyPhp(deliveryFeeForCheckout);
  }, [commerce, deliveryFeeForCheckout, fulfillment, t]);

  const openProductSheet = useCallback(
    (productId: string, editCartLine?: StoreCommerceCartLine) => {
      if (!store) return;
      openStoreProductSheetFromCart({
        store: {
          id: store.id,
          store_name: store.store_name,
          slug: store.slug,
          profile_image_url: store.profile_image_url,
          business_hours_json: store.business_hours_json,
          is_open: store.is_open,
          delivery_available: store.delivery_available,
          pickup_available: store.pickup_available,
        },
        productId,
        editCartLine: editCartLine ?? null,
      });
    },
    [store]
  );

  async function submitOrder() {
    /**
     * In-place 로그인·프로필 완료 후 pending action 은 이 호출이 끝난 뒤 재실행되며,
     * 클로저는 로그인 전(guest) 주소·serviceability 상태를 들고 있다 → 제출하지 않고
     * 재부트스트랩만 한다. 사용자는 새 상태로 다시 주문한다.
     */
    let settled = false;
    await requireAction(
      "delivery_order",
      async () => {
        if (settled) {
          void bootstrapCheckoutIdentity();
          return;
        }
        await submitOrderAfterAuth();
      },
      { requireAddress: fulfillment === "local_delivery" }
    );
    settled = true;
  }

  async function submitOrderAfterAuth() {
    if (!store || lines.length === 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setErr(t("store_network_order_retry"));
      return;
    }
    if (busy || orderSubmitFlightRef.current) return;
    if (ownerOrderBlocked) {
      setErr(ownerOrderBlockedMessage);
      return;
    }
    /** CRT-02 — 재검증에서 주문 불가로 확인된 줄이 있으면 서버 왕복 없이 원인 상품을 안내 */
    const blockedLine = lines.find((l) => l.revalidationIssue);
    if (blockedLine?.revalidationIssue) {
      setErr(
        resolveStoreCheckoutClientError(t, blockedLine.revalidationIssue, {
          itemTitle: blockedLine.title,
        })
      );
      return;
    }
    if (salesBlockedMessage) {
      setErr(salesBlockedMessage);
      return;
    }
    if (distanceOrderBlocked) {
      setErr(t(distanceBlockCopy.inlineKey));
      return;
    }
    if (frontCommerce && !frontCommerce.isOpenForCommerce) {
      setErr(
        frontCommerce.inBreak
          ? t("common_break_time_order_blocked", { time: frontCommerce.breakRangeLabel })
          : t("common_preparing_order_blocked")
      );
      return;
    }
    if (!meetsMin) {
      setErr(t("store_min_order_match_short", { amount: formatMoneyPhp(minOrderPhp) }));
      return;
    }
    if (fulfillment === "pickup" && !offerPickup) {
      setErr(t("store_err_pickup_combo"));
      return;
    }
    if (fulfillment === "local_delivery" && !offerDelivery) {
      setErr(t("store_err_delivery_not_offered"));
      return;
    }
    if (fulfillment === "shipping" && !offerShip) {
      setErr(t("store_err_shipping_items_in_cart"));
      return;
    }
    if (region && !city) {
      setErr(t("store_err_region_only_address"));
      return;
    }
    if (needsAddressAndPhone && !isCompletePhMobile(buyerPhone)) {
      setErr(t("common_enter_contact", { placeholder: PH_LOCAL_09_PLACEHOLDER }));
      return;
    }
    if (needsAddressAndPhone && !resolvedCheckoutGeo) {
      setErr(t("store_err_select_delivery_address"));
      return;
    }
    if (fulfillment === "local_delivery" && !deliveryUserAddressIdForSubmit) {
      setErr(t("store_err_saved_address_required"));
      return;
    }
    if (fulfillment === "local_delivery" && !addressDetail.trim()) {
      setErr(t("addr_ui_detail_required"));
      return;
    }
    if (needsAddressAndPhone && !deliveryAddressReady) {
      setErr(
        resolvedCheckoutGeo && summaryForSubmit.trim().length >= 3
          ? t("store_err_delivery_region_city_google_hint")
          : t("store_err_delivery_address_incomplete", { streetLabel: t(STORE_ADDRESS_STREET_LABEL_KEY) })
      );
      return;
    }
    if (
      fulfillment === "pickup" &&
      parsePhMobileInput(buyerPhone) &&
      !isCompletePhMobile(buyerPhone)
    ) {
      setErr(t("common_check_contact_format"));
      return;
    }

    const phoneDigits = parsePhMobileInput(buyerPhone);
    const phoneDisp = isCompletePhMobile(phoneDigits)
      ? formatPhMobileDisplayPlus63(phoneDigits)
      : phoneDigits.length > 0
        ? t("store_checkout_phone_partial", { phone: formatPhMobileDisplayPlus63(phoneDigits) })
        : t("store_checkout_not_entered");
    /** 주소 단일 정의 2단계 — 확인 창 주소 = 전체 단계(저장 행 기준, 없으면 예전 한 줄) */
    const addrDisp =
      formatAddressFullText(
        checkoutDeliveryAddressRow
          ? addressRecordFromUser(checkoutDeliveryAddressRow)
          : { country: "PH", legacyLine: summaryForSubmit || null, unit: addressDetail.trim() || null },
      ) || t("store_checkout_not_entered");
    const payLabel =
      checkoutPaymentOptions.find((o) => o.id === selectedPaymentMethod)?.label ?? selectedPaymentMethod;
    /** CRT-05 — 확인창 총액 = 푸터 결제 예정액(쿠폰·상품권 반영) */
    const payableForConfirm = computeStoreCheckoutPayable({
      grossPhp: fulfillment === "local_delivery" ? paymentGrandTotalPhp : pickupGrandTotalPhp,
      couponQuotes,
      appliedUserCouponId,
      eligibleGifts,
      appliedGiftInstanceId,
    });
    const grandForConfirm = payableForConfirm.payablePhp;
    const consent = giftForfeitConsentRef.current;
    const forfeitConsented =
      payableForConfirm.giftForfeitedPhp <= 0 ||
      (consent !== null &&
        consent.instanceId === appliedGiftInstanceId &&
        payableForConfirm.giftForfeitedPhp <= consent.php);
    if (!forfeitConsented) {
      setPendingCheckoutForfeit({
        giftUsed: payableForConfirm.giftUsedPhp,
        giftForfeited: payableForConfirm.giftForfeitedPhp,
      });
      return;
    }
    setCheckoutConfirmPayload({
      phoneLabel: phoneDisp,
      addressLabel: addrDisp,
      paymentLabel: payLabel,
      orderSummaryLabel: buildStoreCheckoutOrderSummaryLabel(lines, grandForConfirm, t),
      requestLabel: buildStoreCheckoutRequestLabel(buyerNote, t),
      /**
       * CG-01 — 상품권 선택 뒤 수량·쿠폰·수령 방식이 바뀌어 소멸액이 생겨도 확인창에서 마지막으로 보여 준다
       * (선택 시 동의창만으로는 이후 변경분이 빠짐). 정책(1회 전액 소진) 불변.
       */
      giftUsedPhp: payableForConfirm.giftUsedPhp,
      giftForfeitedPhp: payableForConfirm.giftForfeitedPhp,
    });
    setCheckoutConfirmOpen(true);
  }

  async function submitOrderConfirmed() {
    if (!store || lines.length === 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setErr(t("store_network_order_retry"));
      return;
    }
    if (busy || orderSubmitFlightRef.current) return;
    setCheckoutConfirmOpen(false);
    setCheckoutConfirmPayload(null);

    setErr(null);
    orderSubmitFlightRef.current = true;
    setBusy(true);
    dibayPerfRecordOrderSubmitClick(store.id);
    dibayPerfOnOrderApiStart(store.id);
    deliveryPerfTraceLog(DELIVERY_PERF_TAG_CHECKOUT, {
      event: "submit_start",
      store_id: store.id,
      line_count: lines.length,
    });
    try {
      if (!clientOrderKeyRef.current) {
        clientOrderKeyRef.current = generateStoreOrderClientKey();
        dibayPerfRecordOrderIdempotencyKeyCreated(store.id);
      }
      const client_order_key = clientOrderKeyRef.current;
      /** ORD-C-07 — 응답 전 앱 종료·응답 유실 대비: 성공/명시 실패 전까지 보관 */
      writePendingStoreOrderClientKey(store.id, orderSubmitFingerprint, client_order_key);
      const { status, json } = await postMeStoreOrder({
        store_id: store.id,
        /** 재검증 API 와 같은 직렬화 — 서버 `validate-store-order-checkout` 이 스냅샷 단가를 대조 */
        items: lines.map((l) => storeCartLineToOrderItem(l)),
        fulfillment_type: fulfillment,
        buyer_note: buyerNote.trim() || undefined,
        buyer_phone: parsePhMobileInput(buyerPhone) || undefined,
        payment_method: selectedPaymentMethod,
        delivery_address_summary: summaryForSubmit || undefined,
        delivery_address_detail: addressDetail.trim() || undefined,
        ...(fulfillment === "local_delivery" || fulfillment === "shipping" ?
          {
            delivery_region: region.trim() || undefined,
            delivery_city: city.trim() || undefined,
          }
        : {}),
        ...(fulfillment === "local_delivery" && deliveryUserAddressIdForSubmit ?
          { delivery_user_address_id: deliveryUserAddressIdForSubmit }
        : {}),
        ...(appliedCouponCampaignId ? { coupon_campaign_id: appliedCouponCampaignId } : {}),
        ...(appliedUserCouponId ? { user_coupon_id: appliedUserCouponId } : {}),
        ...(checkoutGiftInstanceIdsPayload(appliedGiftInstanceId)
          ? { gift_instance_ids: checkoutGiftInstanceIdsPayload(appliedGiftInstanceId) }
          : {}),
        client_order_key,
      });
      if (status === 401) {
        clientOrderKeyRef.current = null;
        clearPendingStoreOrderClientKey(store.id);
        dibayPerfOnOrderApiDone(store.id);
        if (redirectForBlockedAction(router, t("common_login_required"), pathname || `/stores/${storeSlug}/cart`)) {
          return;
        }
        setErr(t("common_login_required"));
        return;
      }
      const orderJson = json as {
        ok?: boolean;
        error?: string;
        message?: string;
        product_id?: string;
        idempotent?: boolean;
        order?: {
          id?: string;
          order_no?: string;
          payment_amount?: number;
          total_amount?: number;
          discount_amount?: number;
          amount_before_gift?: number;
          gift_redemption_amount?: number;
        };
        roomId?: string | null;
        chatHref?: string | null;
        order_chat_ready?: boolean;
      };
      dibayPerfOnOrderApiDone(store.id, typeof orderJson.order?.id === "string" ? orderJson.order.id : undefined);
      if (orderJson?.ok === true && orderJson.idempotent === true) {
        dibayPerfRecordOrderIdempotencyExistingHit(store.id);
      }
        if (!orderJson?.ok) {
        clientOrderKeyRef.current = null;
        clearPendingStoreOrderClientKey(store.id);
        const code = typeof orderJson.error === "string" ? orderJson.error : "order_failed";
        if (
          code.startsWith("gift_") ||
          code === "invalid_gift_instance_ids" ||
          code === "invalid_gift_instance_id" ||
          code === "invalid_gift_redemption"
        ) {
          setAppliedGiftInstanceId(null);
          setEligibleGiftsReloadNonce((n) => n + 1);
        }
        /**
         * CG-03 — 쿠폰이 주문 시점에 거절되면(만료·회수·최소금액 등) 선택을 풀고 서버 견적을 다시 받는다.
         * 그대로 두면 푸터가 할인 금액을 계속 보여 주고 재시도마다 같은 오류가 난다.
         */
        if (
          code.startsWith("coupon_") ||
          code === "COUPON_REVOKED" ||
          code === "invalid_discount"
        ) {
          couponChoiceLockedRef.current = false;
          clearStoreCheckoutCouponSession();
          setAppliedUserCouponId(null);
          setAppliedCouponCampaignId(null);
          setCouponQuotesReloadNonce((n) => n + 1);
        }
        if (redirectForBlockedAction(router, code, pathname || `/stores/${storeSlug}/cart`)) {
          return;
        }
        /** CRT-02 — 원인 상품명 표시 + 줄 재검증으로 가격 갱신·주문 불가 표시 */
        const failedProductId =
          typeof orderJson.product_id === "string" ? orderJson.product_id.trim() : "";
        const failedTitle = failedProductId
          ? lines.find((l) => l.productId === failedProductId)?.title ?? null
          : null;
        setErr(
          resolveStoreCheckoutClientError(t, code, {
            apiMessage: typeof orderJson.message === "string" ? orderJson.message : null,
            itemTitle: failedTitle,
          })
        );
        if (failedProductId || isStoreCartLineLevelCheckoutError(code)) {
          setCartRevalidateTick((n) => n + 1);
        }
        return;
      }
      const oid = typeof orderJson.order?.id === "string" ? orderJson.order.id : null;
      if (fulfillment === "local_delivery" && deliveryUserAddressIdForSubmit) {
        void fetch(`/api/me/addresses/${encodeURIComponent(deliveryUserAddressIdForSubmit)}/mark-used`, {
          method: "POST",
          credentials: "include",
        });
      }
      clientOrderKeyRef.current = null;
      clearPendingStoreOrderClientKey(store.id);
      clearStoreCheckoutCouponSession();
      setAppliedCouponCampaignId(null);
      setAppliedUserCouponId(null);
      setAppliedGiftInstanceId(null);
      const placed = orderJson.order;
      if (
        oid &&
        placed &&
        typeof placed.order_no === "string" &&
        typeof placed.payment_amount === "number"
      ) {
        setStoreOrderDetailSeed(
          oid,
          buildStoreOrderDetailSeedFromPostSuccess({
            orderId: oid,
            order_no: placed.order_no,
            payment_amount: placed.payment_amount,
            total_amount: placed.total_amount,
            discount_amount: placed.discount_amount,
            amount_before_gift: placed.amount_before_gift,
            gift_redemption_amount: placed.gift_redemption_amount,
            store_id: store.id,
            store_name: store.store_name,
            fulfillment_type: fulfillment,
            idempotent: orderJson.idempotent === true,
          })
        );
      }
      if (!oid) {
        setErr(t("store_err_order_redirect_failed"));
        return;
      }

      setLastCheckoutOrderId(store.id, oid);
      try {
        sessionStorage.setItem(`dibay:buyer_order_placed_wall:${oid}`, String(Date.now()));
      } catch {
        /* ignore */
      }
      window.dispatchEvent(new CustomEvent(KASAMA_BUYER_STORE_ORDERS_HUB_REFRESH));
      navigateToBuyerStoreOrderChat(oid, router, {
        storeSlug,
        storeId: store.id,
        chatHref: typeof orderJson.chatHref === "string" ? orderJson.chatHref : null,
      });
      cart.clearStoreCart(store.id);
    } catch (e) {
      dibayPerfOnOrderApiDone(store.id);
      const key = networkFailureMessageKey(e);
      setErr(t(key === "common_network_error" ? "common_network_error_generic" : key));
    } finally {
      orderSubmitFlightRef.current = false;
      setBusy(false);
    }
  }

  /**
   * ── JSX 분기 return (이 줄 아래) ──
   * useState / useEffect / useMemo / useCallback / useRef / useLayoutEffect 추가 금지.
   * (Rules of Hooks — 과거 useMemo를 여기 두었다가 런타임 크래시 발생)
   */
  if (!cart.hydrated) {
    return (
      <DibayPendingSpinner layout="page" />
    );
  }

  if (lines.length === 0 && !displayStore) {
    if (!storeLoadFailed && storeLoading) {
      return (
        <DibayPendingSpinner layout="page" />
      );
    }
    if (storeLoadFailed) {
      return (
        <StoreCommerceCartPageShell storeSlug={storeSlug} hydrationMeasured={cartShellHydrationReady}>
          <p className="px-4 py-12 text-center text-sm text-sam-muted">{t("common_store_info_load_failed")}</p>
          <div className="px-4 text-center">
            <Link href="/stores" className="text-sm font-medium text-signature">
              {t("common_store")}
            </Link>
          </div>
        </StoreCommerceCartPageShell>
      );
    }
  }

  if (lines.length === 0) {
    const emptyRevisitStoreName = store?.store_name?.trim() || "";
    return (
      <StoreCommerceCartPageShell
        storeSlug={storeSlug}
        header={<StoreCartTopBar onBack={goCartBack} />}
        hydrationMeasured={cartShellHydrationReady}
      >
        <div className="px-4 py-10">
          {/* WP8 — 이 장바구니의 매장을 알면 「담은 메뉴가 없어요 · {매장} 다시 볼까요? [메뉴 보기]」 */}
          {emptyRevisitStoreName ? (
            <div className="text-center" data-store-cart-empty-revisit="1">
              <p className="sam-text-body-lg font-semibold text-sam-fg">{t("store_cart_empty_title")}</p>
              <p className="mt-1 sam-text-body text-sam-muted">
                {t("store_cart_empty_revisit", { storeName: emptyRevisitStoreName })}
              </p>
              <Link
                href={`/stores/${encodeURIComponent(store?.slug ?? storeSlug)}`}
                className="delivery-btn-primary mt-4 inline-flex w-auto min-w-[11.5rem] px-6"
              >
                {t("store_cart_empty_view_menu_btn")}
              </Link>
            </div>
          ) : (
            <div className="text-center">
              <p className="sam-text-body-lg font-semibold text-sam-fg">{t("store_cart_empty")}</p>
              <p className="mt-1 sam-text-body text-sam-muted">{t("store_cart_empty_hint")}</p>
            </div>
          )}
          {otherBuckets.length > 0 ? (
            <div className="mt-4 rounded-ui-rect border border-sam-warning/30 bg-sam-warning-soft px-3 py-3 sam-text-body-secondary leading-relaxed text-sam-fg">
              <p className="font-medium text-sam-fg">
                {t("store_cart_other_store_carts_prefix")}
                {otherBuckets.map((b, i) => (
                  <span key={b.storeId}>
                    {i > 0 ? ", " : null}
                    <Link
                      href={`/stores/${encodeURIComponent(b.storeSlug)}/cart`}
                      className="font-semibold text-signature underline decoration-signature/40"
                    >
                      {b.storeName}
                    </Link>
                  </span>
                ))}
                {t("store_cart_other_store_carts_suffix")}
              </p>
              <ul className="mt-3 space-y-2">
                {otherBuckets.map((b) => (
                  <li key={b.storeId} className="flex flex-wrap items-center gap-2">
                    <span className="sam-text-helper text-sam-fg/90">
                      {t("store_cart_items_line", {
                        name: b.storeName,
                        count: b.itemCount,
                        amount: formatMoneyPhp(b.subtotalPhp),
                      })}
                    </span>
                    <button
                      type="button"
                      data-store-cart-other-bucket-clear={b.storeId}
                      onClick={() =>
                        setOtherBucketClearTarget({ storeId: b.storeId, storeName: b.storeName })
                      }
                      className="inline-flex min-h-[var(--sam-tap-min)] items-center px-1 sam-text-helper font-semibold text-sam-fg underline underline-offset-2"
                    >
                      {t("store_cart_clear_this_store")}
                    </button>
                    <Link
                      href={`/stores/${encodeURIComponent(b.storeSlug)}/cart`}
                      className="sam-text-helper font-semibold text-signature underline"
                    >
                      {t("store_cart_open_cart")}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <StoreCartClearConfirmDialog
            open={otherBucketClearTarget != null}
            storeName={otherBucketClearTarget?.storeName ?? ""}
            onCancel={() => setOtherBucketClearTarget(null)}
            onConfirm={() => {
              const target = otherBucketClearTarget;
              setOtherBucketClearTarget(null);
              if (target) cart.clearStoreCart(target.storeId);
            }}
          />
          <div className="mt-6 flex flex-col items-center gap-3">
            {otherBuckets.length === 0 ? (
              <Link
                href="/stores"
                className="delivery-btn-primary w-auto min-w-[11.5rem] px-6" /* UI-09 X7: 빈 상태 「둘러보기」 = 배달 primary rect (pill·흰 outline 금지) */
              >
                {t("store_browse_stores")}
              </Link>
            ) : null}
            {!emptyRevisitStoreName && (store?.slug || storeSlug) ? (
              <Link
                href={`/stores/${encodeURIComponent(store?.slug ?? storeSlug)}`}
                className="sam-text-body text-sam-muted underline"
              >
                {t("store_view_menu_link", { storeName: store?.store_name ?? storeSlug })}
              </Link>
            ) : null}
          </div>
        </div>
      </StoreCommerceCartPageShell>
    );
  }

  if (!displayStore) {
    return (
      <DibayPendingSpinner layout="page" />
    );
  }

  const shellStore = displayStore;

  const fulfillmentOptions: { value: Fulfillment; label: string }[] = [];
  if (deliveryFulfillmentMode) {
    fulfillmentOptions.push({ value: deliveryFulfillmentMode, label: t("common_delivery_label") });
  }
  if (offerPickup) fulfillmentOptions.push({ value: "pickup", label: t("common_pickup_label") });

  const selectedCouponQuote = couponQuotes.find((q) => q.userCouponId === appliedUserCouponId);
  /** CRT-05 — 푸터·주문 확인창 공통 결제 예정액 */
  const checkoutPayable = computeStoreCheckoutPayable({
    grossPhp: fulfillment === "local_delivery" ? paymentGrandTotalPhp : pickupGrandTotalPhp,
    couponQuotes,
    appliedUserCouponId,
    eligibleGifts,
    appliedGiftInstanceId,
  });
  const couponDiscountPhp = checkoutPayable.couponDiscountPhp;
  const couponTitleForSummary =
    selectedCouponQuote && couponDiscountPhp > 0 ? selectedCouponQuote.title || null : null;
  const couponNumberForSummary =
    selectedCouponQuote && couponDiscountPhp > 0 ? selectedCouponQuote.couponNumber ?? null : null;
  const bestQuote = pickBestEligibleCouponQuote(couponQuotes);
  const cartCouponLines = buildCartCouponLineViews({
    quotes: couponQuotes,
    appliedUserCouponId,
    bestUserCouponId: bestQuote?.userCouponId ?? null,
    storeName: store?.store_name?.trim() || "",
    campaignMetaById: Object.fromEntries(
      couponQuotes.map((q) => [
        q.campaignId,
        {
          providerKey: storeCouponCustomerProviderKey(q.fundingMode),
          benefitLabel: q.title,
        },
      ])
    ),
  });
  const displayGrandBeforeGift = checkoutPayable.amountBeforeGiftPhp;
  const selectedGift = eligibleGifts.find((g) => g.instanceId === appliedGiftInstanceId) ?? null;
  const giftRedemptionPhp = checkoutPayable.giftUsedPhp;
  const displayGrand = checkoutPayable.payablePhp;

  const checkoutStrikeGrand =
    discountAmountPhp > 0
      ? fulfillment === "local_delivery"
        ? listSubtotalPhp + deliveryFeeForCheckout
        : listSubtotalPhp
      : null;

  const checkoutPromoLine =
    discountAmountPhp > 0
      ? discountPercentOverall > 0
        ? t("store_discount_applied", { pct: discountPercentOverall })
        : `${t("store_discount_amount")} ${formatMoneyPhp(discountAmountPhp)}`
      : null;

  const checkoutMinOrderFooterLine =
    minOrderPhp > 0 && lines.length > 0
      ? {
          met: meetsMin,
          text: meetsMin
            ? t("store_min_order_met")
            : t("store_min_order_add_more", { amount: formatMoneyPhp(minShortage) }),
        }
      : null;

  const showFulfillmentHint =
    needsAddressAndPhone && checkoutContactReady && !deliveryAddressReady;

  return (
    <StoreCommerceCartPageShell
      storeSlug={storeSlug}
      header={<StoreCartTopBar onBack={goCartBack} />}
      hydrationMeasured={cartShellHydrationReady}
      footer={
        <StoreCartCheckoutActionBar
          ref={checkoutFooterRef}
          displayGrand={displayGrand}
          strikeGrand={checkoutStrikeGrand}
          promoLine={checkoutPromoLine}
          minOrderLine={checkoutMinOrderFooterLine}
          busy={busy}
          submitDisabled={!meetsMin || fulfillmentOptions.length === 0 || checkoutBlocked}
          disabledReason={
            ownerOrderBlocked
              ? ownerOrderBlockedMessage
              : salesBlockedMessage
                ? salesBlockedMessage
                : distanceOrderBlocked
                ? t(distanceBlockCopy.inlineKey)
                : null
          }
          processingLabel={t("common_processing")}
          submitLabel={
            fulfillment === "pickup" ? t("store_submit_pickup_order") : t("store_submit_delivery_order")
          }
          onSubmit={() => void submitOrder()}
        />
      }
    >

      {cartRevalidatedNotice ? (
        <p
          className="mx-4 mb-2 rounded-ui-rect border border-sam-warning/30 bg-sam-warning-soft px-3 py-2 sam-text-helper font-medium leading-snug text-sam-fg"
          role="status"
          data-cart-revalidated-notice="1"
        >
          {t("store_cart_revalidated_notice")}
        </p>
      ) : null}
      <StoreCartStoreBlock
        store={shellStore}
        lines={lines}
        busy={busy}
        noneLabel={t("common_none")}
        deleteLabel={t("common_delete")}
        onRequestClear={() => setClearCartConfirmOpen(true)}
        onBackToStore={() => void navigateToStoreMenu()}
        onRemoveLine={(lineId) => cart.removeLine(lineId)}
        onChangeOptions={(line) => openProductSheet(line.productId, line)}
        onDecreaseQty={(line) => cart.updateLineQuantity(line.lineId, line.qty - 1)}
        onIncreaseQty={(line) => cart.updateLineQuantity(line.lineId, line.qty + 1)}
        closingSoonHHmm={closingSoon?.closeHHmm ?? null}
      />

      <StoreCartUpsellSection
        products={upsellProducts}
        expanded={upsellExpanded}
        onToggleExpand={() => setUpsellExpanded((v) => !v)}
        onPickProduct={(productId) => openProductSheet(productId)}
      />

      {cartCouponLines.applicable.length > 0 || cartCouponLines.ineligible.length > 0 ? (
        <StoreCartCouponApplyPanel
          applicable={cartCouponLines.applicable}
          ineligible={cartCouponLines.ineligible}
          appliedUserCouponId={appliedUserCouponId}
          sectionTitle={t("store_coupon_cart_section")}
          noneLabel={t("store_coupon_none")}
          onChooseNone={() => {
            couponChoiceLockedRef.current = true;
            appliedUserCouponIdRef.current = null;
            setAppliedUserCouponId(null);
            setAppliedCouponCampaignId(null);
            clearStoreCheckoutCouponSession();
          }}
          onChoose={(line) => {
            couponChoiceLockedRef.current = true;
            appliedUserCouponIdRef.current = line.userCouponId;
            setAppliedUserCouponId(line.userCouponId);
            setAppliedCouponCampaignId(line.campaignId);
            if (store?.id && line.userCouponId) {
              writeStoreCheckoutCouponSession({
                storeId: store.id,
                campaignId: line.campaignId,
                userCouponId: line.userCouponId,
                couponNumber: line.couponNumber ?? "",
              });
            }
          }}
        />
      ) : null}

      <StoreCartGiftApplyPanel
        gifts={eligibleGifts}
        appliedInstanceId={appliedGiftInstanceId}
        amountBeforeGift={displayGrandBeforeGift}
        onChooseNone={() => {
          giftForfeitConsentRef.current = null;
          setAppliedGiftInstanceId(null);
        }}
        onChoose={(gift, forfeitConsentedPhp) => {
          giftForfeitConsentRef.current = { instanceId: gift.instanceId, php: forfeitConsentedPhp };
          setAppliedGiftInstanceId(gift.instanceId);
        }}
      />
      <StoreCartGiftForfeitConsentDialog
        open={pendingCheckoutForfeit !== null}
        giftUsed={pendingCheckoutForfeit?.giftUsed ?? 0}
        giftForfeited={pendingCheckoutForfeit?.giftForfeited ?? 0}
        onCancel={() => setPendingCheckoutForfeit(null)}
        onConfirm={() => {
          const next = pendingCheckoutForfeit;
          setPendingCheckoutForfeit(null);
          if (next && appliedGiftInstanceId) {
            giftForfeitConsentRef.current = { instanceId: appliedGiftInstanceId, php: next.giftForfeited };
            void submitOrderAfterAuth();
          }
        }}
      />

      <StoreCartOrderSummaryCard
        subtotalPhp={subtotalPhp}
        discountAmountPhp={discountAmountPhp}
        discountPercentOverall={discountPercentOverall}
        fulfillmentIsDelivery={fulfillment === "local_delivery"}
        deliveryFeeLabel={deliveryFeeSummaryLabel}
        displayGrand={displayGrand}
        couponDiscountPhp={couponDiscountPhp}
        couponTitle={couponTitleForSummary}
        couponNumber={couponNumberForSummary}
        giftRedemptionPhp={giftRedemptionPhp}
        giftTitle={selectedGift?.title ?? null}
        minOrderPhp={minOrderPhp}
        meetsMin={meetsMin}
        minShortage={minShortage}
        showFreeDeliveryProgress={showFreeDeliveryProgress}
        freeDeliveryThresholdPhp={freeDeliveryThresholdPhp}
        freeDeliveryProgressPct={freeDeliveryProgressPct}
        freeDeliveryMet={freeDeliveryMet}
      />

      <StoreCartFulfillmentHint show={showFulfillmentHint} />

      {otherBuckets.length > 0 ? (
        <div className={`${CART_UI_SECTION_CARD_CLASS} px-4 py-3 text-[13px] text-sam-meta`}>
          {t("store_cart_other_buckets_hint")}
        </div>
      ) : null}

      <StoreCartClearConfirmDialog
        open={clearCartConfirmOpen}
        storeName={shellStore.store_name}
        busy={busy}
        onCancel={() => setClearCartConfirmOpen(false)}
        onConfirm={() => {
          setClearCartConfirmOpen(false);
          if (activeStoreId) cart.clearStoreCart(activeStoreId);
        }}
      />

      <StoreCartDeliveryUnavailableDialog
        open={deliveryUnavailableDialogOpen}
        onDismiss={() => setDeliveryUnavailableDialogOpen(false)}
        onChangeAddress={() => {
          setDeliveryUnavailableDialogOpen(false);
          router.push(buildDeliveryAddressesHrefFromPath(pathname || `/stores/${storeSlug}/cart`, ""));
        }}
      />

      {checkoutConfirmPayload ? (
        <StoreCheckoutSubmitConfirmDialog
          open={checkoutConfirmOpen}
          phoneLabel={checkoutConfirmPayload.phoneLabel}
          addressLabel={checkoutConfirmPayload.addressLabel}
          paymentLabel={checkoutConfirmPayload.paymentLabel}
          orderSummaryLabel={checkoutConfirmPayload.orderSummaryLabel}
          requestLabel={checkoutConfirmPayload.requestLabel}
          giftUsedPhp={checkoutConfirmPayload.giftUsedPhp}
          giftForfeitedPhp={checkoutConfirmPayload.giftForfeitedPhp}
          busy={busy}
          onCancel={() => {
            setCheckoutConfirmOpen(false);
            setCheckoutConfirmPayload(null);
          }}
          onConfirm={() => void submitOrderConfirmed()}
        />
      ) : null}

      <div className={CART_UI_SECTION_CARD_CLASS}>
        <div className={CART_UI_CHECKOUT_INNER_CLASS}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-3">
          <div className="min-w-0 sm:max-w-[8.5rem] sm:shrink-0">
            <p className="sam-text-body font-medium text-sam-muted">{t("store_fulfillment_mode")}</p>
            <div
              className="mt-2 flex flex-wrap gap-2"
              role="radiogroup"
              aria-label={t("store_fulfillment_mode")}
            >
              {fulfillmentOptions.map((o) => (
                <label
                  key={o.value}
                  className={`delivery-choice ${fulfillment === o.value ? "delivery-choice--selected" : ""} ${
                    busy ? "pointer-events-none" : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="cart-checkout-fulfillment"
                    className="delivery-choice__radio"
                    checked={fulfillment === o.value}
                    disabled={busy}
                    onChange={() => {
                      setFulfillment(o.value);
                      if (store?.slug) {
                        if (o.value === "pickup") writeStoreFulfillmentPref(store.slug, "pickup");
                        else writeStoreFulfillmentPref(store.slug, "local_delivery");
                      }
                    }}
                  />
                  <span>{o.label}</span>
                </label>
              ))}
            </div>
            {lines.length > 0 && fulfillmentOptions.length === 0 ? (
              canPickup || canDelivery || canShip ? (
                <p className="mt-2 sam-text-helper leading-snug text-sam-warning">
                  {t("store_fulfillment_mode_unavailable")}
                </p>
              ) : (
                <p className="mt-2 sam-text-helper leading-snug text-sam-warning">
                  {t("store_fulfillment_all_items_blocked")}
                </p>
              )
            ) : null}
          </div>
          <div
            className={`min-w-0 flex-1 ${CART_UI_CHECKOUT_SECTION_DIVIDER_CLASS} sm:border-t-0 sm:border-l sm:border-[var(--delivery-border-section)] sm:pt-0 sm:pl-4`}
          >
            <p className="sam-text-body font-medium text-sam-muted">
              {t("store_payment_method_required")} <span className="text-sam-danger">*</span>
            </p>
            <div
              className="mt-2 flex flex-wrap gap-2"
              role="radiogroup"
              aria-label={t("store_payment_method_aria")}
            >
              {checkoutPaymentOptions.map((opt) => (
                <label
                  key={opt.id}
                  className={`delivery-choice ${selectedPaymentMethod === opt.id ? "delivery-choice--selected" : ""} ${
                    busy ? "pointer-events-none" : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="cart-checkout-payment"
                    className="delivery-choice__radio"
                    checked={selectedPaymentMethod === opt.id}
                    onChange={() => setSelectedPaymentMethod(opt.id)}
                    disabled={busy}
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {fulfillment === "pickup" && offerPickup && storePickupLines.length > 0 ? (
          <div className="rounded-ui-rect border border-[color:var(--delivery-primary-border)] bg-[color:var(--delivery-primary-soft)] px-3 py-2.5">
            <p className="sam-text-helper font-semibold text-[color:var(--delivery-text-main)]">{t("store_pickup_location")}</p>
            <p className="mt-1 sam-text-xxs leading-snug text-[color:var(--delivery-text-sub)]">
              {t("store_pickup_address_at_store_hint")}
            </p>
            <ul className="mt-2 list-none space-y-0.5 sam-text-body-secondary leading-relaxed text-[color:var(--delivery-text-main)]">
              {storePickupLines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            {store?.slug ?
              <Link
                href={`/stores/${encodeURIComponent(store.slug)}/info`}
                className="mt-2 inline-block sam-text-helper font-medium text-signature underline"
              >
                {t("store_label_store_info")}
              </Link>
            : null}
          </div>
        ) : fulfillment === "pickup" && offerPickup ? (
          <p className="rounded-ui-rect border border-sam-warning/15 bg-sam-warning-soft/80 px-3 py-2 sam-text-helper text-sam-fg">
            {t("store_pickup_address_missing")}
          </p>
        ) : null}

        <div
          className={`${CART_UI_CHECKOUT_SECTION_DIVIDER_CLASS} ${
            needsAddressAndPhone ? "flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-4" : ""
          }`}
        >
          <div className={needsAddressAndPhone ? "min-w-0 sm:max-w-[13rem] sm:shrink-0" : undefined}>
            <p className="sam-text-body font-medium text-sam-muted">
              {t("store_contact_optional")}
              {fulfillment === "pickup" ? (
                <span className="font-normal text-sam-meta"> {t("store_optional_paren")}</span>
              ) : (
                <span className="text-sam-danger"> *</span>
              )}
            </p>
            {checkoutContactReady && !isCompletePhMobile(buyerPhone) ? (
              <div className="mt-2 space-y-1">
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  value={formatPhMobileDisplayPlus63(buyerPhone)}
                  onChange={(e) => setBuyerPhone(parsePhMobileInput(e.target.value))}
                  disabled={busy}
                  placeholder={PH_LOCAL_09_PLACEHOLDER}
                  className="w-full max-w-[16rem] rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body tabular-nums text-sam-fg"
                  aria-label={t("store_order_contact_aria")}
                />
                <p className="sam-text-xxs leading-snug text-sam-muted">
                  {t("store_checkout_phone_profile_hint_prefix")}{" "}
                  <Link href="/mypage/account" className="font-medium text-signature underline">
                    {t("store_checkout_phone_profile_hint_account_link")}
                  </Link>
                  {t("store_checkout_phone_profile_hint_suffix")}
                </p>
              </div>
            ) : (
              <p className="mt-2 sam-text-body-lg font-medium tabular-nums tracking-tight text-sam-fg">
                {formattedPhoneDisplay || "—"}
              </p>
            )}
          </div>

          {needsAddressAndPhone ? (
            <div
              className={`min-w-0 flex-1 ${CART_UI_CHECKOUT_SECTION_DIVIDER_CLASS} sm:border-t-0 sm:border-l sm:border-[var(--delivery-border-section)] sm:pt-0 sm:pl-4`}
            >
            <p className="sam-text-body font-medium text-sam-muted">
              {t("store_label_delivery_address")} <span className="text-sam-danger">*</span>
            </p>
            <ul className={CART_UI_ADDRESS_LIST_CLASS}>
              {!checkoutContactReady ? (
                <li className={`${CART_UI_ADDRESS_ROW_CLASS} bg-sam-surface-muted`}>
                  <p className="sam-text-helper text-sam-muted">{t("store_delivery_address_loading")}</p>
                </li>
              ) : null}
              {checkoutContactReady && !profileSnap && savedAddresses.length === 0 ? (
                <li className={`${CART_UI_ADDRESS_ROW_CLASS} bg-sam-warning-soft/80`}>
                  <p className="sam-text-helper leading-snug text-sam-fg">
                    {t("store_cart_login_for_saved_address")}
                  </p>
                </li>
              ) : null}
              {checkoutContactReady && legacyLsNoticeCount > 0 ? (
                <li className={`${CART_UI_ADDRESS_ROW_CLASS} bg-[color:var(--delivery-primary-soft)]`}>
                  <p className="sam-text-helper leading-snug text-[color:var(--delivery-text-main)]">
                    {t("store_cart_legacy_address_notice", { count: legacyLsNoticeCount })}{" "}
                    <button
                      type="button"
                      onClick={() =>
                        router.push(buildDeliveryAddressesHrefFromPath(pathname || `/stores/${storeSlug}/cart`, ""))
                      }
                      className="font-semibold text-signature underline"
                    >
                      {t("store_address_manage_link")}
                    </button>
                    {t("store_cart_legacy_address_suffix")}
                  </p>
                </li>
              ) : null}
              {checkoutContactReady &&
              !savedAddresses.some((a) => a.isDefaultMaster) &&
              savedAddresses.length > 0 ? (
                <li className={`${CART_UI_ADDRESS_ROW_CLASS} bg-sam-warning-soft/80`}>
                  <p className="sam-text-helper leading-snug text-sam-fg">
                    {t("store_cart_pick_or_register_delivery")}{" "}
                    <button
                      type="button"
                      onClick={() =>
                        router.push(buildDeliveryAddressesHrefFromPath(pathname || `/stores/${storeSlug}/cart`, ""))
                      }
                      className="font-semibold text-signature underline"
                    >
                      {t("store_address_manage_link")}
                    </button>
                  </p>
                </li>
              ) : null}
              {checkoutContactReady && profileSnap?.userAddressId ? (
                <li
                  className={`${CART_UI_ADDRESS_ROW_CLASS} ${
                    selectedAddressId === PROFILE_DELIVERY_SELECTION_ID
                      ? CART_UI_ADDRESS_ROW_SELECTED_CLASS
                      : ""
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="radio"
                      name="cart-delivery-addr"
                      className="mt-1"
                      checked={selectedAddressId === PROFILE_DELIVERY_SELECTION_ID}
                      onChange={() => {
                        selectDeliveryAddressId(PROFILE_DELIVERY_SELECTION_ID);
                        applyCheckoutBuyerPhone({
                          checkoutContactPhone: profileSnap?.phone ?? profilePhoneDigitsRef.current,
                        });
                      }}
                      aria-label={
                        profileLinkedAddressRow
                          ? t("store_cart_saved_address_aria", {
                              label: getUserAddressDesignationPlainText(profileLinkedAddressRow),
                              index: 1,
                            })
                          : t("store_cart_profile_default_delivery")
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <StoreCartCheckoutAddressRowBodyLazy
                        row={profileLinkedAddressRow}
                        linkedSamarketStoreDisplayName={
                          profileLinkedAddressRow?.labelType === "shop" &&
                          profileLinkedAddressRow.linkedStoreId?.trim()
                            ? approvedStoresById.get(profileLinkedAddressRow.linkedStoreId.trim()) ?? null
                            : null
                        }
                        profileFallback={profileAddressFallbackParts}
                        emptyFallback={t("store_cart_no_saved_delivery_address")}
                      />
                      {!profileDeliveryReady && profileAddressBodyText ? (
                        <p className="mt-1.5 sam-text-xxs leading-snug text-sam-warning">
                          {t("store_cart_address_check_before_order")}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </li>
              ) : null}
              {savedAddresses
                .filter((a) => a.isDefaultMaster && a.id !== profileSnap?.userAddressId)
                .map((a, idx) => {
                  const selectionId = userAddressDeliverySelectionId(a.id);
                  const isSel = selectedAddressId === selectionId;
                  return (
                    <li
                      key={a.id}
                      className={`${CART_UI_ADDRESS_ROW_CLASS} ${
                        isSel ? CART_UI_ADDRESS_ROW_SELECTED_CLASS : ""
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="radio"
                          name="cart-delivery-addr"
                          className="mt-1"
                          checked={isSel}
                          onChange={() => {
                            selectDeliveryAddressId(selectionId);
                            applyCheckoutBuyerPhone({ selectedAddressPhone: a.phoneNumber ?? null });
                          }}
                          aria-label={t("store_cart_saved_address_aria", {
                            label: getUserAddressDesignationPlainText(a),
                            index: idx + 1,
                          })}
                        />
                        <div className="min-w-0 flex-1">
                          <StoreCartCheckoutAddressRowBodyLazy
                            row={a}
                            linkedSamarketStoreDisplayName={
                              a.labelType === "shop" && a.linkedStoreId?.trim()
                                ? approvedStoresById.get(a.linkedStoreId.trim()) ?? null
                                : null
                            }
                            emptyFallback="—"
                          />
                        </div>
                      </div>
                    </li>
                  );
                })}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  router.push(buildDeliveryAddressesHrefFromPath(pathname || `/stores/${storeSlug}/cart`, ""))
                }
                className="inline-flex items-center rounded-[var(--delivery-radius)] border border-[color:var(--delivery-primary)] bg-[color:var(--delivery-bg-card)] px-3 py-2 sam-text-body-secondary font-bold text-[color:var(--delivery-primary)] shadow-sm"
              >
                {t("store_cart_save_from_address_manage")}
              </button>
            </div>
            {!deliveryAddressReady && checkoutContactReady && (profileSnap || savedAddresses.length > 0) ? (
              <p className="mt-2 sam-text-xxs leading-snug text-sam-warning">
                {resolvedCheckoutGeo && summaryForSubmit.trim().length >= 3
                  ? t("store_err_delivery_region_unverified")
                  : t("store_cart_verify_delivery_address", { streetLabel: t(STORE_ADDRESS_STREET_LABEL_KEY) })}
              </p>
            ) : null}
            {checkoutContactReady && profileSnap && !profileDeliveryReady && savedAddresses.length === 0 ? (
              <p className="mt-2 sam-text-xxs leading-snug text-sam-warning">
                {t("store_cart_address_too_short")}{" "}
                <button
                  type="button"
                  onClick={() =>
                    router.push(buildDeliveryAddressesHrefFromPath(pathname || `/stores/${storeSlug}/cart`, ""))
                  }
                  className="font-semibold underline"
                >
                  {t("store_cart_profile_address_manage")}
                </button>
                {t("store_cart_address_add_suffix")}
              </p>
            ) : null}
            {fulfillment === "local_delivery" && deliveryAddressReady ? (
              <div className="mt-2">
                {globalRideTimeSource === "store" ? (
                  storeModeStaticEtaLabel && storeModeStaticEtaLabel.trim() ? (
                    <p className="sam-text-xxs font-semibold leading-snug text-sam-fg">
                      {t("store_cart_eta_ref", { label: storeModeStaticEtaLabel })}
                      <span className="ml-1 font-normal text-sam-muted">{t("store_prep_time_store_basis")}</span>
                    </p>
                  ) : (
                    <p className="sam-text-xxs leading-snug text-sam-muted">{t("store_cart_eta_manual_hint")}</p>
                  )
                ) : deliveryEtaLabel ? (
                  <p className="sam-text-xxs font-semibold leading-snug text-sam-fg">
                    {t("store_cart_eta_ref", { label: deliveryEtaLabel })}
                    <span className="ml-1 font-normal text-sam-muted">{t("store_route_motorcycle_basis")}</span>
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={busy || deliveryEtaBusy}
                    onClick={() => void loadDeliveryEtaPreview()}
                    className="sam-text-xxs font-semibold leading-snug text-sam-fg underline decoration-sam-muted underline-offset-2 disabled:opacity-50"
                  >
                    {t("store_cart_eta_confirm")}
                  </button>
                )}
              </div>
            ) : null}
            </div>
          ) : null}
        </div>
        <div className={CART_UI_CHECKOUT_SECTION_DIVIDER_CLASS}>
          <label htmlFor="cart-buyer-note" className="sam-text-body font-medium text-sam-muted">
            {t("store_request_optional_label")}
          </label>
          <textarea
            id="cart-buyer-note"
            rows={2}
            value={buyerNote}
            disabled={busy}
            onChange={(e) => setBuyerNote(e.target.value)}
            data-delivery-fs-16=""
            className="mt-2 w-full min-h-[96px] resize-none rounded-[var(--delivery-radius)] border border-[var(--delivery-border-section)] bg-[color:var(--delivery-bg-card)] px-3 py-2.5 text-[color:var(--delivery-text-main)] outline-none focus:border-[color:var(--delivery-primary)] focus:ring-2 focus:ring-[color:var(--delivery-primary)]/20 disabled:bg-[color:var(--delivery-bg-muted)]"
            maxLength={STORE_ORDER_NOTE_MAX_LENGTH}
          />
          <p className="mt-1 sam-text-xxs leading-snug text-sam-muted">
            {t("store_checkout_request_owner_hint")}
          </p>
        </div>

        {fulfillment === "local_delivery" && commerce.deliveryCourierLabel?.trim() ? (
          <p className="sam-text-xxs leading-snug text-sam-muted">
            {t("store_delivery_courier_line", { label: commerce.deliveryCourierLabel.trim() })}
          </p>
        ) : null}
        {deliveryAddressRevalidatedNotice && fulfillment === "local_delivery" && !distanceOrderBlocked ? (
          <p className="rounded border border-[color:var(--delivery-primary-border)] bg-[color:var(--delivery-primary-soft)] px-3 py-2 sam-text-helper font-medium leading-snug text-[color:var(--delivery-text-main)]">
            {t("store_cart_delivery_address_revalidated")}
          </p>
        ) : null}
        {distanceOrderBlocked ? (
          <div className="space-y-2 rounded-ui-rect border border-sam-warning/30 bg-sam-warning-soft px-3 py-2">
            <p className="sam-text-helper font-bold leading-snug text-sam-fg">
              {t(distanceBlockCopy.titleKey)}
            </p>
            <p className="sam-text-helper font-medium leading-snug text-sam-fg">
              {t(distanceBlockCopy.bodyKey)}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  router.push(buildDeliveryAddressesHrefFromPath(pathname || `/stores/${storeSlug}/cart`, ""))
                }
                className={`${DELIVERY_TOUCH_TEXT_LINK_CLASS} rounded-[var(--delivery-radius)] border border-[color:var(--delivery-primary)] bg-[color:var(--delivery-bg-card)] px-2.5 py-1.5 sam-text-xxs font-bold text-[color:var(--delivery-primary)]`}
              >
                {t("store_cart_out_of_range_change_address")}
              </button>
              <button
                type="button"
                onClick={() => setClearCartConfirmOpen(true)}
                className={`${DELIVERY_TOUCH_TEXT_LINK_CLASS} rounded-[var(--delivery-radius)] border border-sam-border bg-sam-surface px-2.5 py-1.5 sam-text-xxs font-bold text-sam-fg`}
              >
                {t("store_cart_out_of_range_clear_cart")}
              </button>
              <button
                type="button"
                onClick={() => void navigateToStoreMenu()}
                className={`${DELIVERY_TOUCH_TEXT_LINK_CLASS} rounded-[var(--delivery-radius)] border border-sam-border bg-sam-surface px-2.5 py-1.5 sam-text-xxs font-bold text-sam-fg`}
              >
                {t("store_cart_out_of_range_back_store")}
              </button>
            </div>
          </div>
        ) : null}
        {salesBlockedMessage ? (
          <p
            className="rounded-ui-rect border border-sam-warning/15 bg-sam-warning-soft px-3 py-2 sam-text-helper font-medium leading-snug text-sam-warning"
            data-store-cart-sales-blocked={salesBlockedReason ?? undefined}
          >
            {salesBlockedMessage}
          </p>
        ) : null}
        {checkoutBlocked && frontCommerce && !distanceOrderBlocked && !salesBlockedMessage ? (
          <p className="rounded-ui-rect border border-sam-warning/30 bg-sam-warning-soft px-3 py-2 sam-text-helper font-medium leading-snug text-sam-fg">
            {frontCommerce.inBreak
              ? t("store_menu_blocked_break", { range: frontCommerce.breakRangeLabel })
              : t("store_err_preparing")}
          </p>
        ) : null}
        {err ? (
          <p className="mb-2 sam-text-body-secondary text-sam-danger" role="alert">
            {err}
          </p>
        ) : null}
        </div>
      </div>
    </StoreCommerceCartPageShell>
  );
}
