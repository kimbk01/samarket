"use client";
import { DibaySpinner } from "@/components/ui/DibaySpinner";

import { useCallback, useEffect, useState } from "react";
import { useRefetchOnPageShowRestore } from "@/lib/ui/use-refetch-on-page-show";
import { usePathname } from "next/navigation";
import { StoreDetailBackLink } from "@/components/stores/StoreDetailBackRow";
import { StoreDetailStickyTopRow } from "@/components/stores/StoreDetailStickyTopRow";
import {
  STORE_DETAIL_STICKY_HEADER,
  STORE_DETAIL_STICKY_TOP_SAFE,
} from "@/lib/stores/store-detail-ui";
import { APP_TIER1_BAR_INNER_ALIGNED_CLASS } from "@/lib/ui/app-content-layout";
import { storeAddressRecord } from "@/lib/stores/store-location-label";
import { formatAddress } from "@/lib/addresses/address-format";
import { resolveStoreDisplayStatus } from "@/lib/stores/store-discovery-eligibility";
import type { StoreDisplayStatus } from "@/lib/stores/store-display-status-label";
import {
  readStoreFulfillmentPref,
  writeStoreFulfillmentPref,
  STORE_FULFILLMENT_PREF_CHANGED_EVENT,
  type StoreFulfillmentPrefChangedDetail,
} from "@/lib/stores/store-fulfillment-pref";
import { fetchStorePublicBySlugDeduped } from "@/lib/stores/store-delivery-api-client";
import { readStorePublicSalesFlags } from "@/lib/stores/store-public-page-hydrate";
import { resolveStoreBrowseListHrefFromStore } from "@/lib/stores/resolve-store-browse-list-href";
import { useStoreFavoriteToggle } from "@/lib/stores/use-store-favorite-toggle";

type StoreHead = {
  id: string;
  store_name: string;
  slug: string;
  business_type?: string | null;
  store_categories?: { slug: string; name: string } | { slug: string; name: string }[] | null;
  phone: string | null;
  district: string | null;
  city: string | null;
  region: string | null;
  profile_image_url: string | null;
  rating_avg?: number | null;
  review_count?: number | null;
  business_hours_json?: unknown;
  is_open?: boolean | null;
  delivery_available?: boolean | null;
  pickup_available?: boolean | null;
};

export function StoreSlugStickyBar({ slug }: { slug: string }) {
  const pathname = usePathname();
  const decoded = decodeURIComponent((slug || "").trim());

  const [store, setStore] = useState<StoreHead | null>(null);
  const [loading, setLoading] = useState(true);
  const [favoriteSeed, setFavoriteSeed] = useState({ viewerFavorited: false, favoriteCount: 0 });
  const { viewerFavorited, favoriteBusy, toggleFavorite, favoriteCount } = useStoreFavoriteToggle(
    decoded,
    favoriteSeed
  );
  const [recentOrderCount, setRecentOrderCount] = useState(0);
  /** D4 — 판매 승인·샘플 (상세 요약과 같은 meta) */
  const [salesFlags, setSalesFlags] = useState<{ salesAllowed: boolean | null; isSampleStore: boolean }>({
    salesAllowed: null,
    isSampleStore: false,
  });
  const [openTick, setOpenTick] = useState(0);
  const [fulfillmentMode, setFulfillmentMode] = useState<"pickup" | "local_delivery">("pickup");
  const isSameStoreHead = (a: StoreHead | null, b: StoreHead | null): boolean => {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
      a.id === b.id &&
      a.slug === b.slug &&
      a.store_name === b.store_name &&
      a.profile_image_url === b.profile_image_url &&
      a.is_open === b.is_open &&
      a.delivery_available === b.delivery_available &&
      a.pickup_available === b.pickup_available &&
      a.rating_avg === b.rating_avg &&
      a.review_count === b.review_count
    );
  };

  const storeRoot = `/stores/${encodeURIComponent(decoded)}`;
  const infoPath = `/stores/${encodeURIComponent(decoded)}/info`;
  const reviewsPath = `${storeRoot}/reviews`;
  const browseListHref = resolveStoreBrowseListHrefFromStore(
    store ? { slug: store.slug, store_categories: store.store_categories, business_type: store.business_type ?? null } : { slug: decoded, store_categories: null, business_type: null }
  );
  const fallbackHref =
    pathname === infoPath || (pathname?.startsWith(`${infoPath}/`) ?? false)
      ? storeRoot
      : pathname === reviewsPath || (pathname?.startsWith(`${reviewsPath}/`) ?? false)
        ? storeRoot
        : browseListHref;

  const isStoreMenuRoot = pathname === storeRoot;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const id = window.setInterval(() => setOpenTick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  /** sessionStorage·이벤트 detail은 API `store.slug` 기준. URL `decoded`와 다를 수 있어 둘 다 매칭 */
  const prefKey = (store?.slug ?? decoded).trim();

  useEffect(() => {
    if (!prefKey) return;
    const v = readStoreFulfillmentPref(prefKey);
    if (v) setFulfillmentMode(v);
  }, [prefKey]);

  useEffect(() => {
    const onPref = (e: Event) => {
      const d = (e as CustomEvent<StoreFulfillmentPrefChangedDetail>).detail;
      if (!d) return;
      const ev = d.slug.trim();
      const dec = decoded.trim();
      const api = store?.slug?.trim() ?? "";
      const match =
        ev === dec ||
        (!!api && ev === api) ||
        ev.toLowerCase() === dec.toLowerCase() ||
        (!!api && ev.toLowerCase() === api.toLowerCase());
      if (!match) return;
      setFulfillmentMode(d.mode);
    };
    window.addEventListener(STORE_FULFILLMENT_PREF_CHANGED_EVENT, onPref);
    return () => window.removeEventListener(STORE_FULFILLMENT_PREF_CHANGED_EVENT, onPref);
  }, [decoded, store?.slug]);

  /** 배달/포장 자동 보정은 `StoreDetailPublic` 한 곳에서만 수행(이중 write·이벤트 중복 방지) */

  const loadSticky = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = !!opts?.silent;
      if (!decoded) {
        if (!silent) {
          setLoading((prev) => (prev ? false : prev));
          setStore((prev) => (prev === null ? prev : null));
        }
        return;
      }
      if (!silent) setLoading((prev) => (prev ? prev : true));
      try {
        const { json } = await fetchStorePublicBySlugDeduped(decoded);
        const j = json as {
          ok?: boolean;
          store?: StoreHead;
          meta?: {
            viewer_favorited?: boolean;
            favorite_count?: unknown;
            recent_order_count?: unknown;
            canSell?: unknown;
            isSampleStore?: unknown;
          };
        };
        if (!j?.ok || !j.store) {
          if (!silent) {
            setStore((prev) => (prev === null ? prev : null));
            setFavoriteSeed((prev) =>
              prev.viewerFavorited === false && prev.favoriteCount === 0 ? prev : { viewerFavorited: false, favoriteCount: 0 }
            );
            setRecentOrderCount((prev) => (prev === 0 ? prev : 0));
            setSalesFlags((prev) =>
              prev.salesAllowed === null && !prev.isSampleStore ? prev : { salesAllowed: null, isSampleStore: false }
            );
          }
        } else {
          const nextStore = j.store;
          const nextViewerFavorited = !!j.meta?.viewer_favorited;
          const nextFavoriteCount = Number(j.meta?.favorite_count) || 0;
          const nextRecentOrderCount = Number(j.meta?.recent_order_count) || 0;
          setStore((prev) => (isSameStoreHead(prev, nextStore) ? prev : nextStore));
          setFavoriteSeed((prev) =>
            prev.viewerFavorited === nextViewerFavorited && prev.favoriteCount === nextFavoriteCount
              ? prev
              : { viewerFavorited: nextViewerFavorited, favoriteCount: nextFavoriteCount }
          );
          setRecentOrderCount((prev) => (prev === nextRecentOrderCount ? prev : nextRecentOrderCount));
          const nextSales = readStorePublicSalesFlags(j.meta);
          setSalesFlags((prev) =>
            prev.salesAllowed === nextSales.salesAllowed && prev.isSampleStore === nextSales.isSampleStore
              ? prev
              : nextSales
          );
        }
      } catch {
        if (!silent) setStore((prev) => (prev === null ? prev : null));
      } finally {
        if (!silent) setLoading((prev) => (prev ? false : prev));
      }
    },
    [decoded]
  );

  useEffect(() => {
    void loadSticky();
  }, [loadSticky]);

  useRefetchOnPageShowRestore(() => void loadSticky({ silent: true }));

  const locationSubtitle = store ? formatAddress(storeAddressRecord(store), "area") : null;

  void openTick;
  /** S23 — 상단 줄 상태 알약도 목록·상세와 같은 4가지 · D4 판매 중지·샘플도 상세 요약과 같은 입력 */
  const displayStatus: StoreDisplayStatus = store
    ? resolveStoreDisplayStatus({
        business_hours_json: store.business_hours_json,
        is_open: store.is_open ?? null,
        sales_allowed: salesFlags.salesAllowed,
        is_sample_store: salesFlags.isSampleStore,
        delivery_available: store.delivery_available ?? null,
      })
    : "open";
  const deliveryAvailable = store?.delivery_available === true;
  const pickupAvailable = store?.pickup_available !== false;

  const onMenuSearchFocus = useCallback(() => {
    const el = document.getElementById("store-menu-search");
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      el?.focus();
      if (el && "select" in el && typeof (el as HTMLInputElement).select === "function") {
        (el as HTMLInputElement).select();
      }
    }, 280);
  }, []);

  const orderChrome =
    isStoreMenuRoot && store
      ? {
          displayStatus,
          deliveryAvailable,
          pickupAvailable,
          fulfillmentMode,
          onFulfillmentChange: (mode: "pickup" | "local_delivery") => {
            writeStoreFulfillmentPref(store.slug, mode);
          },
          onMenuSearchFocus,
        }
      : null;

  return (
    <div className={`${STORE_DETAIL_STICKY_HEADER} ${STORE_DETAIL_STICKY_TOP_SAFE} w-full`}>
      <div className={APP_TIER1_BAR_INNER_ALIGNED_CLASS}>
        {loading || !store ? (
          <div
            className={`flex flex-col gap-1 py-0.5 ${isStoreMenuRoot ? "min-h-[84px]" : "min-h-[44px]"}`}
          >
            <div className="flex min-h-[length:var(--delivery-header-action)] items-center gap-1.5">
              <StoreDetailBackLink storeSlug={decoded} fallbackHref={fallbackHref} />
              <div className="min-w-0 flex-1 py-0.5">
                {loading ? (
                  <DibaySpinner size="sm" />
                ) : (
                  <p className="truncate sam-text-body font-semibold text-sam-muted">{decoded}</p>
                )}
              </div>
            </div>
            {isStoreMenuRoot && loading ? (
              <div className="h-8 w-full animate-pulse rounded-ui-rect bg-sam-surface-muted" aria-hidden />
            ) : null}
          </div>
        ) : (
          <StoreDetailStickyTopRow
            fallbackHref={fallbackHref}
            commerceCartStoreId={store.id}
            storeSlug={store.slug}
            storeName={store.store_name}
            areaLine={locationSubtitle}
            phone={store.phone}
            profileImageUrl={store.profile_image_url}
            ratingAvg={
              store.rating_avg != null && Number.isFinite(Number(store.rating_avg))
                ? Number(store.rating_avg)
                : null
            }
            reviewCount={Number(store.review_count) || 0}
            favoriteCount={favoriteCount}
            recentOrderCount={recentOrderCount}
            viewerFavorited={viewerFavorited}
            favoriteBusy={favoriteBusy}
            onFavoriteClick={() => void toggleFavorite()}
            orderChrome={orderChrome}
          />
        )}
      </div>
    </div>
  );
}
