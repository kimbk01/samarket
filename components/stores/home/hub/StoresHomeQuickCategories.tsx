"use client";

import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  fetchStoresTaxonomyDeduped,
  clearStoresTaxonomyClientCache,
  isStoresTaxonomyClientCacheFresh,
} from "@/lib/stores/store-delivery-api-client";
import type { StoreTaxonomyCategory } from "@/lib/stores/store-taxonomy-types";
import {
  readStoresHomeTaxonomyFromClientCache,
  resolveStoresHomeTaxonomyFromApi,
  STORES_HOME_TAXONOMY_EMPTY,
  type StoresHomeTaxonomyState,
} from "@/lib/stores/stores-home-taxonomy-client";
import {
  getStoresHomeCategoryChromeSnapshot,
  patchStoresHomeCategoryChrome,
  reconcileHomeCategoryPrimaries,
  subscribeStoresHomeCategoryChrome,
} from "@/lib/stores/stores-home-category-chrome-store";
import {
  sortTaxonomyCategories,
  sortTaxonomyTopicsForCategory,
} from "@/lib/stores/store-taxonomy-canonical";
import { useMainHubPtrDomain } from "@/lib/layout/use-main-hub-ptr-domain";
import { addStoresHomePullRefreshHandler } from "@/lib/stores/stores-home-pull-refresh-store";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/** 1차 업종 1개 — 누르면 업종 페이지 (메뉴 판은 `DeliveryHomeMenuBoard`) */
type DeliveryHomeMenuEntry = StoreTaxonomyCategory & { homeHref: string; homePrimarySlug: string };

const RESTAURANT_SLUG = "restaurant";

function resolveSubsForPrimary(
  taxonomy: StoresHomeTaxonomyState | null,
  primary: StoreTaxonomyCategory | undefined
) {
  if (!taxonomy || !primary) return [];
  const catId = String(primary.id ?? "").trim();
  if (!catId) return [];
  return sortTaxonomyTopicsForCategory(taxonomy.topics, catId);
}

/**
 * CONTRACT — taxonomy load + chrome store taxonomy patch only.
 * 디픽 S13(2026-12-05): 핸들러를 읽던 sticky 업종 칩(`StoresHomeCategoryStickyBelow`) 삭제와 함께 핸들러 등록·미리받기 콜백 삭제.
 * pickedPrimary/activePrimary authority: `stores-home-category-chrome-store`.
 */
export function StoresHomeQuickCategories() {
  const { t, language } = useI18n();
  const activePtrDomain = useMainHubPtrDomain();
  const isStoresHubRoot = activePtrDomain === "stores";
  const [taxonomy, setTaxonomy] = useState<StoresHomeTaxonomyState | null>(null);
  const [taxonomyReady, setTaxonomyReady] = useState(false);
  const cacheAppliedRef = useRef(false);

  const activeSlug = useSyncExternalStore(
    subscribeStoresHomeCategoryChrome,
    () => getStoresHomeCategoryChromeSnapshot().activeSlug,
    () => RESTAURANT_SLUG
  );

  useLayoutEffect(() => {
    if (!isStoresHubRoot) return;
    return addStoresHomePullRefreshHandler(async () => {
      clearStoresTaxonomyClientCache(language);
      try {
        const { status, json: jRaw } = await fetchStoresTaxonomyDeduped({
          language,
          clientCallSource: "stores_home_mount",
        });
        const httpOk =
          status >= 200 && status < 300 && (jRaw as { ok?: boolean } | null)?.ok !== false;
        if (!httpOk) return "error";
        const next = resolveStoresHomeTaxonomyFromApi(jRaw, STORES_HOME_TAXONOMY_EMPTY);
        /* 빈 카테고리 응답은 커밋하지 않음(기존 동작) — 표시 중 카테고리 유지 */
        if (next.categories.length === 0) return "success";
        setTaxonomy(next);
        setTaxonomyReady(true);
        cacheAppliedRef.current = true;
        return "success";
      } catch {
        /* 네트워크 실패 — 표시 중 카테고리 유지 (D11: unhandled rejection 제거) */
        return "error";
      }
    });
  }, [isStoresHubRoot, language]);

  useLayoutEffect(() => {
    const cached = readStoresHomeTaxonomyFromClientCache(language);
    if (!cached || cached.categories.length === 0) return;
    cacheAppliedRef.current = true;
    setTaxonomy(cached);
    setTaxonomyReady(true);
  }, [language]);

  useLayoutEffect(() => {
    if (isStoresTaxonomyClientCacheFresh(language)) {
      const warmed = readStoresHomeTaxonomyFromClientCache(language);
      if (warmed && warmed.categories.length > 0) {
        cacheAppliedRef.current = true;
        setTaxonomy(warmed);
        setTaxonomyReady(true);
        return;
      }
    }
    let cancelled = false;
    void (async () => {
      try {
        const { json: jRaw } = await fetchStoresTaxonomyDeduped({
          language,
          clientCallSource: "stores_home_mount",
        });
        if (cancelled) return;
        const cached = readStoresHomeTaxonomyFromClientCache(language);
        const next = resolveStoresHomeTaxonomyFromApi(jRaw, cached ?? STORES_HOME_TAXONOMY_EMPTY);
        if (next.categories.length === 0) return;
        setTaxonomy(next);
        setTaxonomyReady(true);
        cacheAppliedRef.current = true;
      } catch {
        /* seed/fallback 금지 — 캐시 없으면 skeleton 유지 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [language]);

  /** 업종 chrome store 용 1차 목록 — 고객 홈 아이콘은 `DeliveryHomeMenuBoard`(메뉴) 가 그린다 */
  const primaries = useMemo<DeliveryHomeMenuEntry[]>(() => {
    if (!taxonomy) return [];
    return sortTaxonomyCategories(taxonomy.categories).map((c) => {
      const slug = String(c.slug ?? "").trim().toLowerCase();
      return { ...c, homeHref: `/stores/browse/${encodeURIComponent(slug)}?sub=all`, homePrimarySlug: slug };
    });
  }, [taxonomy]);

  const topics = taxonomy?.topics ?? [];

  const activePrimary = primaries.find((p) => p.slug === activeSlug);

  const subs = useMemo(
    () => resolveSubsForPrimary(taxonomy, activePrimary),
    [taxonomy, activePrimary]
  );

  useLayoutEffect(() => {
    if (primaries.length === 0) return;
    reconcileHomeCategoryPrimaries(primaries);
  }, [primaries]);

  useLayoutEffect(() => {
    patchStoresHomeCategoryChrome({
      taxonomyReady,
      primaries,
      topics,
      /** activeSlug 기준 파생 — selectHomePrimary 원자 pair 와 동일 규칙 */
      subs,
      language,
      primaryAriaLabel: t("store_primary_industry_aria"),
    });
  }, [language, primaries, topics, subs, t, taxonomyReady]);

  return null;
}
