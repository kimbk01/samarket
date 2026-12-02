"use client";

import type { ReactNode } from "react";
import { useMemo } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { StoresHomeFoodCard } from "@/components/stores/home/hub/StoresHomeFoodCard";
import { StoresHomePrimaryStoreRowListSection } from "@/components/stores/home/hub/StoresHomePrimaryStoreRowListSection";
import { StoresHomeSectionShell } from "@/components/stores/home/hub/StoresHomeSectionShell";
import { StoresHomeStoreCardList } from "@/components/stores/home/hub/StoresHomeStoreCard";
import { StoresHomeHighRatingFoodCard } from "@/components/stores/home/presentation/StoresHomeHighRatingFoodCard";
import { StoresHomeBrandCircularCard } from "@/components/stores/home/presentation/StoresHomeBrandCircularCard";
import { StoresHomeStoreHorizontalCard } from "@/components/stores/home/presentation/StoresHomeStoreHorizontalCard";
import { StoresHomeStoreTeaserCard } from "@/components/stores/home/presentation/StoresHomeStoreTeaserCard";
import { StoresHomeTimesaleRowCardList } from "@/components/stores/home/presentation/StoresHomeTimesaleRowCard";
import { DeliveryAdSponsoredBeacon } from "@/components/stores/advertising/DeliveryAdSponsoredBeacon";
import {
  resolveHomeShelfStoreImage,
} from "@/lib/stores/product/stores-home-shelf-image-resolve";
import {
  storeHomeFeedItemToShelfEntry,
} from "@/lib/stores/product/stores-home-store-to-shelf-entry";
import type { StoresHomeCompositionSlotKey } from "@/lib/stores/composition/stores-composition-home-slots";
import type { StoresHomeInsertionMeta } from "@/lib/stores/composition/stores-composition-home-insertion-meta";
import type { StoresHomeFeedComposition } from "@/lib/stores/stores-home-composer";
import { STORES_HOME_RAIL_SCROLL } from "@/lib/stores/stores-home-ui";
import { buildHomeSampleStoreIdSet } from "@/components/stores/home/presentation/stores-home-entry-sample";
import type { BrowseFeaturedCardItem } from "@/lib/stores/browse-featured-items-types";
import type { BrowseFeaturedMenuHydrationPhase } from "@/lib/stores/use-browse-featured-items-hydration";
import { storesHomeShelfByComposerSlot } from "@/lib/stores/product/stores-home-shelf-product-catalog";
import {
  resolveHomeShelfForComposerSlot,
  resolveHomeShelfSubtitle,
  resolveHomeShelfTitle,
  type StoresHomeShelfResolvedConfig,
} from "@/lib/stores/product/stores-home-shelf-product-resolve";
import { resolveHomeShelfShowAllHrefForShelf } from "@/lib/stores/product/stores-home-shelf-product-config";
import {
  buildHomeInsertionBenefitMaps,
  orderHomeRestStoresForPaidInsertion,
  resolveHomeShelfCardBenefit,
} from "@/lib/stores/product/stores-home-shelf-card-benefit";
import { resolveHomeShelfFoodEntryImage } from "@/lib/stores/product/stores-home-shelf-image-resolve";
import type { StoresHomeFoodEntry } from "@/lib/stores/stores-home-feed-sections";
import type { StoreHomeFeedItem } from "@/lib/stores/store-home-feed-types";

function resolveShelfConfig(
  slot: StoresHomeCompositionSlotKey,
  shelves: readonly StoresHomeShelfResolvedConfig[] | undefined
): StoresHomeShelfResolvedConfig | null {
  const fromMeta = shelves?.find((s) => s.composerSlot === slot);
  if (fromMeta) return fromMeta;
  const def = storesHomeShelfByComposerSlot(slot);
  if (!def) return null;
  return resolveHomeShelfForComposerSlot(slot, [])!;
}

function renderFoodEntryCard(
  presentation: StoresHomeShelfResolvedConfig["presentation"],
  entry: StoresHomeFoodEntry,
  img: { imageUrl: string | null; loading: boolean },
  benefit: ReturnType<typeof resolveHomeShelfCardBenefit> | undefined,
  markStoreCardPerf?: boolean,
  isSampleStore?: boolean
) {
  const key = `${entry.storeId}-${entry.productId}`;
  switch (presentation) {
    case "store_horizontal":
      return (
        <StoresHomeStoreHorizontalCard
          key={key}
          entry={entry}
          imageUrl={img.imageUrl}
          loadingImage={img.loading}
          benefit={benefit}
          isSampleStore={isSampleStore}
        />
      );
    case "high_rating_horizontal":
      return (
        <StoresHomeHighRatingFoodCard
          key={key}
          entry={entry}
          imageUrl={img.imageUrl}
          loadingImage={img.loading}
          benefit={benefit}
          isSampleStore={isSampleStore}
        />
      );
    case "brand_circular":
      return (
        <StoresHomeBrandCircularCard
          key={key}
          entry={entry}
          imageUrl={img.imageUrl}
          loadingImage={img.loading}
          benefit={benefit}
          isSampleStore={isSampleStore}
        />
      );
    case "store_teaser_horizontal":
      return (
        <StoresHomeStoreTeaserCard
          key={key}
          entry={entry}
          imageUrl={img.imageUrl}
          loadingImage={img.loading}
          benefit={benefit}
          isSampleStore={isSampleStore}
        />
      );
    case "editorial_grid":
      return (
        <StoresHomeFoodCard
          key={key}
          entry={entry}
          imageUrl={img.imageUrl}
          loadingImage={img.loading}
          presentation="grid"
          benefit={benefit}
          isSampleStore={isSampleStore}
        />
      );
    case "food_horizontal":
    default:
      return (
        <StoresHomeFoodCard
          key={key}
          entry={entry}
          imageUrl={img.imageUrl}
          loadingImage={img.loading}
          markStoreCardPerf={markStoreCardPerf}
          benefit={benefit}
          isSampleStore={isSampleStore}
        />
      );
  }
}

function renderFoodRail(
  entries: readonly StoresHomeFoodEntry[],
  shelf: StoresHomeShelfResolvedConfig,
  hydratedByStoreId: ReadonlyMap<string, BrowseFeaturedCardItem[]>,
  benefitMaps: ReturnType<typeof buildHomeInsertionBenefitMaps>,
  benefitLabels: Parameters<typeof resolveHomeShelfCardBenefit>[0]["labels"],
  markFirst?: boolean,
  sampleStoreIds?: ReadonlySet<string>
) {
  return (
    <div className={STORES_HOME_RAIL_SCROLL}>
      {entries.map((entry, idx) => {
        const ad = benefitMaps.adsByStoreId.get(entry.storeId);
        const img = resolveHomeShelfFoodEntryImage(
          entry,
          hydratedByStoreId.get(entry.storeId),
          shelf.productConfig.imageSource,
          ad?.imageUrl ?? null
        );
        const benefit = resolveHomeShelfCardBenefit({
          storeId: entry.storeId,
          couponIntegration: shelf.couponIntegration,
          adIntegration: shelf.adIntegration,
          badgeMode: shelf.productConfig.badgeMode,
          benefitLineMode: shelf.productConfig.benefitLineMode,
          maps: benefitMaps,
          isSampleStore: sampleStoreIds?.has(entry.storeId) === true,
          labels: benefitLabels,
        });
        return renderFoodEntryCard(
          shelf.presentation,
          entry,
          img,
          benefit,
          markFirst && idx === 0,
          sampleStoreIds?.has(entry.storeId) === true
        );
      })}
    </div>
  );
}

export function StoresHomeCompositionSlotSection({
  slot,
  composition,
  hydratedByStoreId,
  getPhase,
  registerListItem,
  markFirstFoodCardPerf,
  shelfProduct,
  homeInsertions,
  feedStores,
}: {
  slot: StoresHomeCompositionSlotKey;
  composition: StoresHomeFeedComposition;
  hydratedByStoreId: ReadonlyMap<string, BrowseFeaturedCardItem[]>;
  getPhase: (storeId: string) => BrowseFeaturedMenuHydrationPhase;
  registerListItem: (storeId: string, node: HTMLElement | null) => void;
  markFirstFoodCardPerf?: boolean;
  shelfProduct?: readonly StoresHomeShelfResolvedConfig[];
  homeInsertions?: StoresHomeInsertionMeta;
  /** Full home-feed pool for resolving paid_ad rows outside rest organics. */
  feedStores?: readonly StoreHomeFeedItem[];
}) {
  const { t, language } = useI18n();
  const shelf = resolveShelfConfig(slot, shelfProduct);
  const benefitMaps = useMemo(
    () => buildHomeInsertionBenefitMaps(homeInsertions),
    [homeInsertions]
  );
  /** v4 W3 PL-02 — 엔트리에 샘플 필드가 없을 때 같은 응답의 매장 행으로 판정 */
  const sampleStoreIds = useMemo(() => buildHomeSampleStoreIdSet(feedStores), [feedStores]);
  const benefitLabels = useMemo(
    () => ({
      sponsored: t("store_insertion_sponsored"),
      sampleSponsored: t("store_insertion_sample_ad"),
      coupon: t("store_badge_coupon"),
      couponDiscount: (discount: string) => t("store_insertion_coupon_discount", { discount }),
      couponMinOrder: (amount: string) => t("store_insertion_coupon_min_order", { amount }),
      adHeadline: (headline: string) => headline,
    }),
    [t]
  );

  const title =
    shelf ? resolveHomeShelfTitle(shelf, language === "ko" ? "ko" : "en") : t("store_feed_stores_title");
  const subtitle = shelf ? resolveHomeShelfSubtitle(shelf, language === "ko" ? "ko" : "en") : null;
  const showAllHref = shelf ? resolveHomeShelfShowAllHrefForShelf(shelf) : null;
  const showAllLabel =
    language === "ko"
      ? shelf?.productConfig.showAllLabelKo?.trim() || t("store_browse_view_all")
      : shelf?.productConfig.showAllLabelEn?.trim() || t("store_browse_view_all");

  const wrap = (node: ReactNode) => (
    <div
      data-composition-slot={slot}
      data-stores-home-composition-slot={slot}
      data-stores-home-shelf-id={shelf?.shelfId}
      data-stores-home-presentation={shelf?.presentation}
      data-stores-home-entity-type={shelf?.productConfig.entityType}
    >
      {node}
    </div>
  );

  if (!shelf) return null;
  if (!shelf.customerVisible) return null;

  /** H-01 — 켜진 선반은 매장 0곳이어도 제목 + 빈 상태 (Owner 2026-10-29 10:05). */
  const emptyShelf = () =>
    wrap(
      <StoresHomeSectionShell title={title} subtitle={subtitle} actionHref={showAllHref} actionLabel={showAllLabel}>
        <p className="px-4 py-3 text-[13px] text-sam-muted" data-stores-home-shelf-empty>
          {t("store_empty_store_list")}
        </p>
      </StoresHomeSectionShell>
    );

  switch (slot) {
    case "slot0Food": {
      const entries =
        shelf.max != null ? composition.slot0Food.slice(0, shelf.max) : composition.slot0Food;
      if (entries.length === 0) return emptyShelf();
      return wrap(
        <StoresHomeSectionShell title={title} subtitle={subtitle} actionHref={showAllHref} actionLabel={showAllLabel}>
          {renderFoodRail(
            entries,
            shelf,
            hydratedByStoreId,
            benefitMaps,
            benefitLabels,
            markFirstFoodCardPerf,
            sampleStoreIds
          )}
        </StoresHomeSectionShell>
      );
    }
    case "slot1Stores": {
      const stores =
        shelf.max != null ? composition.slot1Stores.slice(0, shelf.max) : composition.slot1Stores;
      if (stores.length === 0) return emptyShelf();
      return wrap(
        <StoresHomePrimaryStoreRowListSection
          stores={stores}
          hydratedByStoreId={hydratedByStoreId}
          getPhase={getPhase}
          registerListItem={registerListItem}
          title={title}
          subtitle={subtitle}
          actionHref={showAllHref}
          actionLabel={showAllLabel}
          presentation={shelf.presentation}
          locale={language === "ko" ? "ko" : "en"}
          imageSource={shelf.productConfig.imageSource}
          benefitMaps={benefitMaps}
          benefitLabels={benefitLabels}
          couponIntegration={shelf.couponIntegration}
          adIntegration={shelf.adIntegration}
          badgeMode={shelf.productConfig.badgeMode}
          benefitLineMode={shelf.productConfig.benefitLineMode}
        />
      );
    }
    case "slot2Food":
    case "newStoreFood":
    case "campaignFood":
    case "slot3Food":
    case "slot4Food": {
      const raw =
        slot === "slot2Food" ? composition.slot2Food
        : slot === "newStoreFood" ? composition.newStoreFood
        : slot === "campaignFood" ? composition.campaignFood
        : slot === "slot3Food" ? composition.slot3Food
        : composition.slot4Food;
      const entries = shelf.max != null ? raw.slice(0, shelf.max) : raw;
      if (entries.length === 0) return emptyShelf();
      return wrap(
        <StoresHomeSectionShell title={title} subtitle={subtitle} actionHref={showAllHref} actionLabel={showAllLabel}>
          {renderFoodRail(entries, shelf, hydratedByStoreId, benefitMaps, benefitLabels, markFirstFoodCardPerf, sampleStoreIds)}
        </StoresHomeSectionShell>
      );
    }
    case "slot5Food": {
      const entries =
        shelf.max != null ? composition.slot5Food.slice(0, shelf.max) : composition.slot5Food;
      if (entries.length === 0) return emptyShelf();
      return wrap(
        <StoresHomeSectionShell title={title} subtitle={subtitle} actionHref={showAllHref} actionLabel={showAllLabel}>
          {shelf.presentation === "editorial_grid" ?
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {entries.map((entry) => {
                const img = resolveHomeShelfFoodEntryImage(
                  entry,
                  hydratedByStoreId.get(entry.storeId),
                  shelf.productConfig.imageSource
                );
                const benefit = resolveHomeShelfCardBenefit({
                  storeId: entry.storeId,
                  couponIntegration: shelf.couponIntegration,
                  adIntegration: shelf.adIntegration,
                  badgeMode: shelf.productConfig.badgeMode,
                  benefitLineMode: shelf.productConfig.benefitLineMode,
                  maps: benefitMaps,
                  isSampleStore: sampleStoreIds.has(entry.storeId),
                  labels: benefitLabels,
                });
                return (
                  <StoresHomeFoodCard
                    key={`featured-${entry.storeId}-${entry.productId}`}
                    entry={entry}
                    imageUrl={img.imageUrl}
                    loadingImage={img.loading}
                    presentation="grid"
                    benefit={benefit}
                    isSampleStore={sampleStoreIds.has(entry.storeId)}
                  />
                );
              })}
            </div>
          : renderFoodRail(entries, shelf, hydratedByStoreId, benefitMaps, benefitLabels, markFirstFoodCardPerf, sampleStoreIds)}
        </StoresHomeSectionShell>
      );
    }
    case "slot6NearbyStores":
    case "slot6RestStores": {
      const raw =
        slot === "slot6NearbyStores" ? composition.slot6NearbyStores : composition.slot6RestStores;
      const stores = shelf.max != null ? raw.slice(0, shelf.max) : raw;
      if (stores.length === 0) return emptyShelf();
      const isRestPaidSurface = slot === "slot6RestStores";
      if (
        shelf.presentation === "store_horizontal" ||
        shelf.presentation === "store_teaser_horizontal"
      ) {
        const ordered = isRestPaidSurface
          ? orderHomeRestStoresForPaidInsertion(
              stores as StoreHomeFeedItem[],
              homeInsertions,
              feedStores
            )
          : (stores as StoreHomeFeedItem[]).map((store) => ({
              store,
              isSponsored: false as const,
              campaignId: undefined as string | undefined,
              exposureToken: undefined as string | undefined,
            }));
        return wrap(
          <StoresHomeSectionShell title={title} subtitle={subtitle} actionHref={showAllHref} actionLabel={showAllLabel}>
            <div className={STORES_HOME_RAIL_SCROLL}>
              {ordered.map(({ store, isSponsored, campaignId, exposureToken }) => {
                const entry = storeHomeFeedItemToShelfEntry(store);
                const imageUrl = resolveHomeShelfStoreImage(store, shelf.productConfig.imageSource);
                const benefitBase = resolveHomeShelfCardBenefit({
                  storeId: store.id,
                  couponIntegration: shelf.couponIntegration,
                  adIntegration: isSponsored ? "sponsored_badge" : "off",
                  badgeMode: isSponsored ? "sponsored" : shelf.productConfig.badgeMode,
                  benefitLineMode: shelf.productConfig.benefitLineMode,
                  isSampleStore: store.isSampleStore === true,
                  maps: isSponsored
                    ? {
                        ...benefitMaps,
                        adsByStoreId: new Map([
                          [
                            store.id,
                            {
                              id: campaignId ?? `sponsored-${store.id}`,
                              storeId: store.id,
                              title: "",
                              headline: "",
                              bodyCopy: null,
                              imageUrl: null,
                              placement: "stores_home",
                            },
                          ],
                        ]),
                      }
                    : benefitMaps,
                  labels: benefitLabels,
                });
                const benefit =
                  isSponsored && benefitBase
                    ? { ...benefitBase, sponsored: true }
                    : isSponsored
                      ? {
                          imageBadgeLabel:
                            store.isSampleStore === true ? benefitLabels.sampleSponsored : benefitLabels.sponsored,
                          imageBadgeClassName: "bg-amber-500/90 text-white",
                          benefitLine: null,
                          sponsored: true,
                        }
                      : benefitBase;
                const card =
                  shelf.presentation === "store_teaser_horizontal" ? (
                    <StoresHomeStoreTeaserCard
                      entry={entry}
                      imageUrl={imageUrl}
                      loadingImage={false}
                      benefit={benefit}
                      isSampleStore={store.isSampleStore === true}
                    />
                  ) : (
                    <StoresHomeStoreHorizontalCard
                      entry={entry}
                      imageUrl={imageUrl}
                      loadingImage={false}
                      benefit={benefit}
                      isSampleStore={store.isSampleStore === true}
                    />
                  );
                if (isSponsored && campaignId && exposureToken) {
                  return (
                    <DeliveryAdSponsoredBeacon
                      key={`ad-${campaignId}`}
                      campaignId={campaignId}
                      exposureToken={exposureToken}
                    >
                      {card}
                    </DeliveryAdSponsoredBeacon>
                  );
                }
                return (
                  <div key={store.id}>
                    {card}
                  </div>
                );
              })}
            </div>
          </StoresHomeSectionShell>
        );
      }
      if (shelf.presentation === "timesale_vertical") {
        return wrap(
          <StoresHomeSectionShell title={title} subtitle={subtitle} actionHref={showAllHref} actionLabel={showAllLabel}>
            <StoresHomeTimesaleRowCardList
              stores={stores as StoreHomeFeedItem[]}
              locale={language === "ko" ? "ko" : "en"}
              registerListItem={registerListItem}
              imageSource={shelf.productConfig.imageSource}
              benefitMaps={benefitMaps}
              benefitLabels={benefitLabels}
              couponIntegration={shelf.couponIntegration}
              adIntegration={isRestPaidSurface ? shelf.adIntegration : "off"}
              badgeMode={shelf.productConfig.badgeMode}
              benefitLineMode={shelf.productConfig.benefitLineMode}
              homeInsertions={isRestPaidSurface ? homeInsertions : undefined}
              feedStores={isRestPaidSurface ? feedStores : undefined}
            />
          </StoresHomeSectionShell>
        );
      }
      return wrap(
        <StoresHomeSectionShell title={title} subtitle={subtitle} actionHref={showAllHref} actionLabel={showAllLabel}>
          <StoresHomeStoreCardList
            stores={stores}
            hydratedByStoreId={hydratedByStoreId}
            getPhase={getPhase}
            registerListItem={registerListItem}
            homeInsertions={isRestPaidSurface ? homeInsertions : undefined}
            feedStores={isRestPaidSurface ? feedStores : undefined}
            benefitMaps={benefitMaps}
            benefitLabels={benefitLabels}
            couponIntegration={shelf.couponIntegration}
          />
        </StoresHomeSectionShell>
      );
    }
    default:
      return null;
  }
}
