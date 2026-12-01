import type { StoreBrowseServerSortId } from "@/lib/stores/store-discovery-browse-sort";
import {
  popularityWindowDaysFromProductConfig,
  type StoresPopularityWindowDays,
} from "@/lib/stores/store-discovery-popular-store";
import {
  rankingCriteriaFromProductConfig,
  resolveStoresBrowseRankingCriteria,
  type StoresBrowseAdminRankingCriterionId,
} from "@/lib/stores/stores-browse-ranking-criteria";
import {
  customerSortAvailabilityFromProductConfig,
  resolveStoresBrowseCustomerSortAvailability,
  type StoresBrowseCustomerSortAvailability,
} from "@/lib/stores/stores-browse-customer-sort-availability";
import {
  discoveryShelfFromProductConfig,
  resolveStoresBrowseDiscoveryShelfConfig,
  type StoresBrowseDiscoveryShelfConfig,
} from "@/lib/stores/stores-browse-discovery-shelf";
import {
  bannerAdsFromProductConfig,
  type Stage2BannerAdsPolicy,
  STAGE2_BANNER_ADS_DEFAULT,
} from "@/lib/stores/advertising/delivery-ad-stage2-surface-contract";

export const STORES_BROWSE_DEFAULT_SORT_IDS: readonly StoreBrowseServerSortId[] = [
  "default",
  "popular",
  "rating",
  "reviews",
  "fast",
  "distance",
];

export function parseBrowseDefaultSort(raw: unknown): StoreBrowseServerSortId {
  if (typeof raw === "string" && (STORES_BROWSE_DEFAULT_SORT_IDS as readonly string[]).includes(raw)) {
    return raw as StoreBrowseServerSortId;
  }
  return "default";
}

function defaultSortFromProductConfig(cfg: Record<string, unknown> | null | undefined): StoreBrowseServerSortId | null {
  if (!cfg || typeof cfg !== "object") return null;
  if (!("defaultSort" in cfg)) return null;
  return parseBrowseDefaultSort(cfg.defaultSort);
}

export type StoresBrowseScopePresentationMode = "card_benefit_integrated" | "hidden";

export type StoresBrowseTriState = true | false | "inherit";

export type StoresBrowseScopePolicyRow = {
  scopeKey: string;
  primarySlug: string;
  subSlug: string | null;
  /** Primary: category surface on/off. Sub: sub filter on/off */
  enabled: boolean;
  displayTitleKo: string | null;
  displayTitleEn: string | null;
  adEnabled: boolean | "inherit";
  couponEnabled: boolean | "inherit";
  maxInsertion: number | null | "inherit";
  intervalEveryN: number | null | "inherit";
  presentationMode: StoresBrowseScopePresentationMode | "inherit";
  scheduleStart: string | null | "inherit";
  scheduleEnd: string | null | "inherit";
  productConfig?: Record<string, unknown> | null;
};

export type StoresBrowseScopePolicyResolved = {
  scopeKey: string;
  enabled: boolean;
  displayTitleKo: string | null;
  displayTitleEn: string | null;
  adEnabled: boolean;
  couponEnabled: boolean;
  maxInsertion: number | null;
  intervalEveryN: number;
  presentationMode: StoresBrowseScopePresentationMode;
  scheduleStart: string | null;
  scheduleEnd: string | null;
  defaultSort: StoreBrowseServerSortId;
  popularityWindowDays: StoresPopularityWindowDays;
  rankingCriteria: StoresBrowseAdminRankingCriterionId[];
  customerSortAvailability: StoresBrowseCustomerSortAvailability;
  discoveryShelf: StoresBrowseDiscoveryShelfConfig;
  /**
   * Stage 2 — Banner ads (separate from native `adEnabled` insertion).
   * Secondary inherits primary unless override productConfig.bannerAds is present.
   */
  bannerAds: Stage2BannerAdsPolicy;
};

/** 업종 매장 홍보 최대 수 기본값 — 정책이 비었을 때 (7-20) */
export const STORES_BROWSE_DEFAULT_MAX_INSERTION = 5;

export const STORES_BROWSE_PLATFORM_DEFAULT_POLICY: Omit<
  StoresBrowseScopePolicyResolved,
  "scopeKey"
> = {
  enabled: true,
  displayTitleKo: null,
  displayTitleEn: null,
  adEnabled: false,
  couponEnabled: false,
  /**
   * 업종 매장 홍보 최대 수 기본값 (광고 설계 v4 7-20 · 2026-12-01) — 업종 정책이 비면 5 (예전 null = 제한 없음 → 목록이 홍보로 덮일 수 있었다).
   * 홈 기본 5 와 같은 값 · 판매 상한(`store-sponsored-capacity.ts`)과 같은 값. 정책에 0 을 넣으면 0 그대로.
   */
  maxInsertion: STORES_BROWSE_DEFAULT_MAX_INSERTION,
  intervalEveryN: 8,
  presentationMode: "card_benefit_integrated",
  scheduleStart: null,
  scheduleEnd: null,
  defaultSort: "default",
  popularityWindowDays: 30,
  rankingCriteria: resolveStoresBrowseRankingCriteria(null),
  customerSortAvailability: resolveStoresBrowseCustomerSortAvailability(null),
  discoveryShelf: resolveStoresBrowseDiscoveryShelfConfig(null),
  bannerAds: STAGE2_BANNER_ADS_DEFAULT,
};

export function buildBrowsePrimaryScopeKey(primarySlug: string): string {
  return primarySlug.trim().toLowerCase();
}

export function buildBrowseSubScopeKey(primarySlug: string, subSlug: string): string {
  return `${primarySlug.trim().toLowerCase()}/${subSlug.trim().toLowerCase()}`;
}

export function parseBrowseScopeKey(scopeKey: string): { primarySlug: string; subSlug: string | null } {
  const trimmed = scopeKey.trim().toLowerCase();
  const slash = trimmed.indexOf("/");
  if (slash <= 0) return { primarySlug: trimmed, subSlug: null };
  return {
    primarySlug: trimmed.slice(0, slash),
    subSlug: trimmed.slice(slash + 1) || null,
  };
}

function resolveTriState<T>(
  value: T | "inherit",
  inherited: T
): T {
  return value === "inherit" ? inherited : value;
}

function resolveTriStateNullable(
  value: number | null | "inherit",
  inherited: number | null
): number | null {
  return value === "inherit" ? inherited : value;
}

function resolveIntervalEveryN(value: number | null | "inherit", inherited: number): number {
  if (value === "inherit" || value == null) return inherited;
  return value;
}

function resolvePresentation(
  value: StoresBrowseScopePresentationMode | "inherit",
  inherited: StoresBrowseScopePresentationMode
): StoresBrowseScopePresentationMode {
  return value === "inherit" ? inherited : value;
}

/**
 * Secondary override authority: row exists AND at least one field is non-inherit.
 * Pure inherit stubs (legacy UPSERT) are NOT overrides — treat as no row.
 * 5-B CP-04 — 2차를 끄기만 한 행(나머지 전부 상속)도 별도 설정이다 (끄기가 사라지지 않게).
 */
export function isBrowseScopeSubOverrideRow(row: StoresBrowseScopePolicyRow | null | undefined): boolean {
  if (!row || row.subSlug == null) return false;
  if (row.enabled === false) return true;
  if (row.adEnabled !== "inherit") return true;
  if (row.couponEnabled !== "inherit") return true;
  if (row.presentationMode !== "inherit") return true;
  if (row.maxInsertion != null) return true;
  if (row.intervalEveryN != null) return true;
  if (row.displayTitleKo != null && row.displayTitleKo.trim() !== "") return true;
  if (row.displayTitleEn != null && row.displayTitleEn.trim() !== "") return true;
  if (row.scheduleStart != null) return true;
  if (row.scheduleEnd != null) return true;
  const cfg = row.productConfig;
  if (cfg && typeof cfg === "object" && Object.keys(cfg).length > 0) return true;
  return false;
}

/**
 * Resolve: sub override → primary → platform default.
 * `sub=all` uses primary scope only.
 */
export function resolveBrowseScopePolicy(input: {
  primarySlug: string;
  subSlug: string | null;
  primaryRow: StoresBrowseScopePolicyRow | null;
  subRow: StoresBrowseScopePolicyRow | null;
}): StoresBrowseScopePolicyResolved {
  const platform = STORES_BROWSE_PLATFORM_DEFAULT_POLICY;
  const primaryResolved: StoresBrowseScopePolicyResolved = {
    scopeKey: buildBrowsePrimaryScopeKey(input.primarySlug),
    enabled: input.primaryRow?.enabled ?? platform.enabled,
    displayTitleKo: input.primaryRow?.displayTitleKo ?? platform.displayTitleKo,
    displayTitleEn: input.primaryRow?.displayTitleEn ?? platform.displayTitleEn,
    adEnabled: input.primaryRow?.adEnabled === "inherit" || input.primaryRow?.adEnabled == null
      ? platform.adEnabled
      : input.primaryRow.adEnabled === true,
    couponEnabled:
      input.primaryRow?.couponEnabled === "inherit" || input.primaryRow?.couponEnabled == null
        ? platform.couponEnabled
        : input.primaryRow.couponEnabled === true,
    maxInsertion:
      input.primaryRow?.maxInsertion === "inherit" || input.primaryRow?.maxInsertion == null
        ? platform.maxInsertion
        : input.primaryRow.maxInsertion,
    intervalEveryN:
      input.primaryRow?.intervalEveryN === "inherit" || input.primaryRow?.intervalEveryN == null
        ? platform.intervalEveryN
        : (input.primaryRow.intervalEveryN as number),
    presentationMode:
      input.primaryRow?.presentationMode === "inherit" || input.primaryRow?.presentationMode == null
        ? platform.presentationMode
        : input.primaryRow.presentationMode,
    scheduleStart:
      input.primaryRow?.scheduleStart === "inherit" || input.primaryRow?.scheduleStart == null
        ? platform.scheduleStart
        : input.primaryRow.scheduleStart,
    scheduleEnd:
      input.primaryRow?.scheduleEnd === "inherit" || input.primaryRow?.scheduleEnd == null
        ? platform.scheduleEnd
        : input.primaryRow.scheduleEnd,
    defaultSort: defaultSortFromProductConfig(input.primaryRow?.productConfig ?? null) ?? platform.defaultSort,
    popularityWindowDays:
      popularityWindowDaysFromProductConfig(input.primaryRow?.productConfig ?? null) ??
      platform.popularityWindowDays,
    rankingCriteria: resolveStoresBrowseRankingCriteria(
      rankingCriteriaFromProductConfig(input.primaryRow?.productConfig ?? null)
    ),
    customerSortAvailability: resolveStoresBrowseCustomerSortAvailability(
      customerSortAvailabilityFromProductConfig(input.primaryRow?.productConfig ?? null)
    ),
    discoveryShelf: resolveStoresBrowseDiscoveryShelfConfig(
      discoveryShelfFromProductConfig(input.primaryRow?.productConfig ?? null)
    ),
    bannerAds: bannerAdsFromProductConfig(input.primaryRow?.productConfig ?? null),
  };

  const sub = input.subSlug?.trim().toLowerCase();
  if (!sub || sub === "all") {
    return primaryResolved;
  }

  const effectiveSub = isBrowseScopeSubOverrideRow(input.subRow) ? input.subRow : null;
  if (!effectiveSub) {
    return { ...primaryResolved, scopeKey: buildBrowseSubScopeKey(input.primarySlug, sub) };
  }

  const subCfg = effectiveSub.productConfig;
  const subHasBannerAds =
    subCfg &&
    typeof subCfg === "object" &&
    !Array.isArray(subCfg) &&
    "bannerAds" in subCfg;

  return {
    scopeKey: buildBrowseSubScopeKey(input.primarySlug, sub),
    /** Primary OFF always wins — secondary cannot surface when parent industry is off. */
    enabled: primaryResolved.enabled && effectiveSub.enabled,
    displayTitleKo: effectiveSub.displayTitleKo ?? primaryResolved.displayTitleKo,
    displayTitleEn: effectiveSub.displayTitleEn ?? primaryResolved.displayTitleEn,
    adEnabled: resolveTriState(effectiveSub.adEnabled, primaryResolved.adEnabled),
    couponEnabled: resolveTriState(effectiveSub.couponEnabled, primaryResolved.couponEnabled),
    /** P-04 — 2차 별도 설정의 빈 값(null) = 1차 상속 (DB 는 "inherit" 를 저장 못 함). */
    maxInsertion:
      effectiveSub.maxInsertion == null
        ? primaryResolved.maxInsertion
        : resolveTriStateNullable(effectiveSub.maxInsertion, primaryResolved.maxInsertion),
    intervalEveryN: resolveIntervalEveryN(effectiveSub.intervalEveryN, primaryResolved.intervalEveryN),
    presentationMode: resolvePresentation(effectiveSub.presentationMode, primaryResolved.presentationMode),
    /** P-03 — 2차 별도 설정의 빈 기간(null) = 1차 기간 상속 (1차 기간이 끝나면 2차도 닫힌다). */
    scheduleStart:
      effectiveSub.scheduleStart == null
        ? primaryResolved.scheduleStart
        : resolveTriState(effectiveSub.scheduleStart, primaryResolved.scheduleStart),
    scheduleEnd:
      effectiveSub.scheduleEnd == null
        ? primaryResolved.scheduleEnd
        : resolveTriState(effectiveSub.scheduleEnd, primaryResolved.scheduleEnd),
    /** Ranking, shelf, window, defaultSort are always primary-owned. Secondary JSON cannot override them. */
    defaultSort: primaryResolved.defaultSort,
    popularityWindowDays: primaryResolved.popularityWindowDays,
    rankingCriteria: primaryResolved.rankingCriteria,
    customerSortAvailability: primaryResolved.customerSortAvailability,
    discoveryShelf: primaryResolved.discoveryShelf,
    bannerAds: subHasBannerAds
      ? bannerAdsFromProductConfig(subCfg)
      : primaryResolved.bannerAds,
  };
}
