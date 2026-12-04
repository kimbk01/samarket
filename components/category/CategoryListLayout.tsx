"use client";
import { peekMarketCategoryHasTopicRow } from "@/lib/lounge/lounge-first-fold-memory";
import { MarketTopicRowHeaderPlaceholder } from "@/components/market/MarketTopicRowPlaceholder";
import { MarketListPendingGrid } from "@/components/market/MarketListPendingGrid";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CategoryType } from "@/lib/categories/types";
import type { CategoryWithSettings } from "@/lib/categories/types";
import type { PostWithMeta } from "@/lib/posts/schema";
import {
  getCategoryBySlugOrId,
  toCategoryWithSettings,
} from "@/lib/categories/getCategoryById";
import { mapChildCategoryRow, type CategoryDbRow as TradeChildDbRow } from "@/lib/categories/getChildCategories";
import { writeCategoryCache } from "@/lib/categories/category-memory-cache";
import { getCategoryHref } from "@/lib/categories/getCategoryHref";
import { AppBackButton } from "@/components/navigation/AppBackButton";
import { useRegisterMainTier1Header } from "@/lib/layout/use-register-main-tier1-header";
import { CATEGORY_TYPE_MESSAGE_KEYS } from "@/lib/types/category-label-i18n";
import { APP_MAIN_GUTTER_X_CLASS } from "@/lib/ui/app-content-layout";
import { DibaySpinner } from "@/components/ui/DibaySpinner";
import type { TradeCategoryServerSeed } from "@/lib/market/trade-category-server-seed";
import { buildMarketBootstrapQueryKey } from "@/lib/market/build-market-bootstrap-query-key";
import {
  hydrateTradeMarketCategoryPeekCache,
  peekTradeMarketClientShell,
} from "@/lib/market/peek-trade-market-client-shell";
import { parseMarketplacePublicTradeState } from "@/lib/trade/marketplace/public-listing-status";
import { normalizeMarketSlugParam } from "@/lib/categories/tradeMarketPath";
import { parseTradeFeedSortQuery } from "@/lib/posts/parse-trade-feed-sort-query";

const noopSubscribe = () => () => {};
/** 칩 줄 자리 — 기기 기억은 하이드레이션 뒤에만 읽는다(서버·첫 그림 = 없음, 속성 불일치 방지) */
function CategoryPendingTopicRow({ categoryKey }: { categoryKey: string }) {
  const show = useSyncExternalStore(noopSubscribe, () => peekMarketCategoryHasTopicRow(categoryKey), () => false);
  return show ? <MarketTopicRowHeaderPlaceholder /> : null;
}

function tradeSeedMatchesMarketSlug(seed: TradeCategoryServerSeed, slugOrId: string): boolean {
  const n = normalizeMarketSlugParam(slugOrId);
  if (!n) return false;
  if (seed.category.id === n) return true;
  const slug = seed.category.slug?.trim().normalize("NFC");
  return !!slug && slug === n;
}

type ExpectedType = CategoryType;

interface CategoryListLayoutProps {
  /** URL 세그먼트 (id 또는 slug) */
  slugOrId: string;
  /** 이 페이지가 기대하는 카테고리 type (불일치 시 올바른 경로로 리다이렉트) */
  expectedType: ExpectedType;
  /** RSC에서 채운 거래 마켓 부트스트랩 — 있으면 첫 `fetch(market-bootstrap)` 생략 */
  tradeServerSeed?: TradeCategoryServerSeed | null;
  /** 뒤로가기 링크 (미주입 시 history.back) */
  backHref?: string;
  children: (
    category: CategoryWithSettings,
    extra?: {
      tradeBootstrapChildren?: CategoryWithSettings[];
      /** 피드 SQL 필터용 직계 하위 id/slug 전체(bootstrap) — 칩 목록과 분리 */
      tradeBootstrapChildrenForFilter?: { id: string; slug: string | null }[];
      tradeBootstrapFeed?: {
        posts: PostWithMeta[];
        hasMore: boolean;
        feedKey: string;
        favoriteMap?: Record<string, boolean>;
      } | null;
    }
  ) => React.ReactNode;
}

export function CategoryListLayout({
  slugOrId,
  expectedType,
  backHref,
  children,
  tradeServerSeed = null,
}: CategoryListLayoutProps) {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchParamsRef = useRef(searchParams);
  /**
   * 거래 마켓만: `load` 의존성에 쿼리 문자열을 넣어 주제·정렬 변경 시 부트스트랩 소프트 리싱크 실행.
   * (philife 등 비-trade 에서는 빈 문자열로 고정해 쿼리만 바뀔 때 `getCategoryBySlugOrId` 재호출 방지)
   */
  const tradeMarketSearchSyncKey = expectedType === "trade" ? searchParams.toString() : "";
  const isTradeSeeded = expectedType === "trade" && tradeServerSeed != null;
  const tradeClientShellPeek = useMemo(() => {
    if (expectedType !== "trade" || isTradeSeeded) return null;
    const topic = (searchParams.get("topic")?.trim() ?? "").normalize("NFC");
    const fsRaw = searchParams.get("fs")?.trim().toLowerCase() ?? "";
    const sort = parseTradeFeedSortQuery(fsRaw || null);
    const tradeStateRaw = searchParams.get("tradeState")?.trim() ?? "";
    const tradeState = parseMarketplacePublicTradeState(tradeStateRaw);
    return peekTradeMarketClientShell(slugOrId, { topic, sort, tradeState });
  }, [expectedType, isTradeSeeded, slugOrId, tradeMarketSearchSyncKey, searchParams]);

  const [category, setCategory] = useState<CategoryWithSettings | null>(() =>
    isTradeSeeded ? tradeServerSeed!.category : (tradeClientShellPeek?.category ?? null)
  );
  const [tradeBootstrapChildren, setTradeBootstrapChildren] = useState<CategoryWithSettings[] | undefined>(
    () =>
      isTradeSeeded
        ? tradeServerSeed!.tradeBootstrapChildren
        : tradeClientShellPeek?.tradeBootstrapChildren
  );
  const [tradeBootstrapFeed, setTradeBootstrapFeed] = useState<
    | {
        posts: PostWithMeta[];
        hasMore: boolean;
        feedKey: string;
        favoriteMap?: Record<string, boolean>;
      }
    | null
    | undefined
  >(() =>
      isTradeSeeded
        ? (tradeServerSeed!.tradeBootstrapFeed ?? null)
        : (tradeClientShellPeek?.tradeBootstrapFeed ?? undefined)
    );
  const [tradeBootstrapChildrenForFilter, setTradeBootstrapChildrenForFilter] = useState<
    { id: string; slug: string | null }[] | undefined
  >(() =>
    isTradeSeeded
      ? tradeServerSeed!.tradeBootstrapChildrenForFilter
      : tradeClientShellPeek?.tradeBootstrapChildrenForFilter
  );
  const [status, setStatus] = useState<"loading" | "found" | "not_found" | "redirect">(() => {
    if (isTradeSeeded || tradeClientShellPeek) return "found";
    return "loading";
  });
  /** `load` 콜백 deps 에 category 를 넣지 않기 위해 — 일자리 `queryKey` 정규화 시 이중 fetch 방지 */
  const categoryRef = useRef<CategoryWithSettings | null>(null);
  categoryRef.current = category;

  useEffect(() => {
    searchParamsRef.current = searchParams;
  }, [searchParams]);

  useEffect(() => {
    if (expectedType !== "trade" || !tradeServerSeed) return;
    hydrateTradeMarketCategoryPeekCache(
      tradeServerSeed.category,
      tradeServerSeed.tradeBootstrapChildren
    );
    writeCategoryCache(`children:${tradeServerSeed.category.id}`, tradeServerSeed.tradeBootstrapChildren);
  }, [expectedType, tradeServerSeed]);

  const bootstrapFetchAbortRef = useRef<AbortController | null>(null);
  /** 시드 없이 부트스트랩만 맞춘 뒤에도 같은 슬러그면 쿼리 변경 시 전면 로딩으로 되돌아가지 않게 함 */
  const tradeResolvedSlugNormRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!slugOrId?.trim()) {
      if (expectedType === "trade") tradeResolvedSlugNormRef.current = null;
      setStatus("not_found");
      return;
    }

    const slugNorm = normalizeMarketSlugParam(slugOrId);

    const topic = (searchParamsRef.current.get("topic")?.trim() ?? "").normalize("NFC");
    const fsPad = searchParamsRef.current.get("fs")?.trim().toLowerCase() ?? "";
    const urlKey = buildMarketBootstrapQueryKey(
      slugOrId,
      topic,
      null,
      fsPad || null,
      null,
      null,
      null,
      null,
      { omitJobListFilters: true }
    );

    if (expectedType === "trade" && tradeServerSeed && tradeServerSeed.queryKey === urlKey) {
      tradeResolvedSlugNormRef.current = slugNorm;
      setCategory(tradeServerSeed.category);
      setTradeBootstrapChildren(tradeServerSeed.tradeBootstrapChildren);
      setTradeBootstrapChildrenForFilter(tradeServerSeed.tradeBootstrapChildrenForFilter);
      setTradeBootstrapFeed(tradeServerSeed.tradeBootstrapFeed ?? null);
      setStatus("found");
      return;
    }

    const softTradeResync =
      expectedType === "trade" &&
      tradeServerSeed != null &&
      tradeSeedMatchesMarketSlug(tradeServerSeed, slugOrId) &&
      tradeServerSeed.queryKey !== urlKey;

    const softTradeQueryOnly =
      expectedType === "trade" &&
      tradeServerSeed == null &&
      tradeResolvedSlugNormRef.current != null &&
      tradeResolvedSlugNormRef.current === slugNorm;

    const softShellKeepTradeChrome = softTradeResync || softTradeQueryOnly;

    const sortForPeek = parseTradeFeedSortQuery(fsPad || null);
    const tradeStateRaw = (searchParamsRef.current.get("tradeState")?.trim() ?? "");
    const tradeStateForPeek = parseMarketplacePublicTradeState(tradeStateRaw);
    const instantClientShell =
      expectedType === "trade" && !softShellKeepTradeChrome
        ? peekTradeMarketClientShell(slugOrId, { topic, sort: sortForPeek, tradeState: tradeStateForPeek })
        : null;
    const keepTradeChrome = softShellKeepTradeChrome || instantClientShell != null;

    bootstrapFetchAbortRef.current?.abort();
    const ac = new AbortController();
    bootstrapFetchAbortRef.current = ac;
    const signal = ac.signal;

    if (instantClientShell) {
      tradeResolvedSlugNormRef.current = slugNorm;
      setCategory(instantClientShell.category);
      setTradeBootstrapChildren(instantClientShell.tradeBootstrapChildren);
      setTradeBootstrapChildrenForFilter(instantClientShell.tradeBootstrapChildrenForFilter);
      setTradeBootstrapFeed(instantClientShell.tradeBootstrapFeed ?? null);
      setStatus("found");
    }

    if (!keepTradeChrome) {
      if (expectedType === "trade") {
        tradeResolvedSlugNormRef.current = null;
      }
      setStatus("loading");
      setTradeBootstrapChildren(undefined);
      setTradeBootstrapChildrenForFilter(undefined);
      setTradeBootstrapFeed(undefined);
    }

    if (expectedType === "trade") {
      try {
        const fs = searchParamsRef.current.get("fs")?.trim().toLowerCase();
        const qs = new URLSearchParams();
        qs.set("q", slugOrId.trim());
        qs.set("includePosts", "1");
        if (topic) qs.set("topic", topic);
        if (fs === "popular" || fs === "pay_desc" || fs === "chat_desc" || fs === "near") {
          qs.set("fs", fs);
        }
        const liveParams = searchParamsRef.current;
        for (const [key, value] of liveParams.entries()) {
          if (!/^filters\[[a-z][a-z0-9_]*\]$/i.test(key)) continue;
          const token = value.trim();
          if (!token) continue;
          qs.set(key, token);
        }
        const res = await fetch(`/api/categories/market-bootstrap?${qs.toString()}`, {
          credentials: "include",
          cache: "no-store",
          signal,
        });
        if (signal.aborted) return;
        const j = (await res.json()) as {
          ok?: boolean;
          category?: Record<string, unknown>;
          children?: Record<string, unknown>[];
          childrenForFilter?: { id?: string; slug?: unknown }[];
          initialFeed?: {
            posts: PostWithMeta[];
            hasMore: boolean;
            feedKey: string;
            favoriteMap?: Record<string, boolean>;
          };
          error?: string;
        };
        if (res.ok && j.ok && j.category) {
          const c = toCategoryWithSettings(j.category as unknown as Parameters<typeof toCategoryWithSettings>[0]);
          if (c.type !== expectedType) {
            if (expectedType === "trade") tradeResolvedSlugNormRef.current = null;
            setStatus("redirect");
            router.replace(getCategoryHref(c));
            return;
          }
          const children = (j.children ?? []).map((row) => mapChildCategoryRow(row as unknown as TradeChildDbRow));
          writeCategoryCache(`children:${c.id}`, children);
          hydrateTradeMarketCategoryPeekCache(c, children);
          const childrenForFilter = (j.childrenForFilter ?? [])
            .map((row) => ({
              id: String(row?.id ?? ""),
              slug: typeof row?.slug === "string" ? row.slug : null,
            }))
            .filter((r) => r.id.length > 0);
          if (signal.aborted) return;
          tradeResolvedSlugNormRef.current = slugNorm;
          setCategory(c);
          setTradeBootstrapChildren(children);
          setTradeBootstrapChildrenForFilter(childrenForFilter);
          setTradeBootstrapFeed(j.initialFeed ?? null);
          setStatus("found");
          return;
        }
      } catch (e) {
        if (signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
        /* 폴백: 기존 클라이언트 조회 */
      }
    }

    if (signal.aborted) return;
    const c = await getCategoryBySlugOrId(slugOrId.trim());
    if (signal.aborted) return;
    if (!c) {
      if (expectedType === "trade") tradeResolvedSlugNormRef.current = null;
      setStatus("not_found");
      return;
    }
    if (c.type !== expectedType) {
      if (expectedType === "trade") tradeResolvedSlugNormRef.current = null;
      setStatus("redirect");
      router.replace(getCategoryHref(c));
      return;
    }
    if (expectedType === "trade") {
      tradeResolvedSlugNormRef.current = slugNorm;
    }
    if (expectedType === "trade") {
      hydrateTradeMarketCategoryPeekCache(c);
    }
    setCategory(c);
    setTradeBootstrapChildren(undefined);
    setTradeBootstrapChildrenForFilter(undefined);
    setTradeBootstrapFeed(null);
    setStatus("found");
  }, [slugOrId, expectedType, router, tradeServerSeed]);

  useEffect(() => {
    void load();
    return () => bootstrapFetchAbortRef.current?.abort();
  }, [load, tradeMarketSearchSyncKey]);

  /**
   * 거래(중고) 마켓 외: 카테고리 제목·종류·뒤로를 전역 1단에 등록 — 1단 아래 두 번째 뒤로 줄(서브헤더) 없음 (크롬 S2 2026-11-02).
   * 거래 마켓은 기존대로 메인 1단만.
   */
  const registerTier1Title = expectedType !== "trade" && (status === "loading" || status === "found");
  const foundCategory = status === "found" ? category : null;
  const tier1Header = useMemo(
    () =>
      registerTier1Title
        ? {
            ...(foundCategory ? { title: foundCategory.name } : { titleText: "common_loading" }),
            subtitle: foundCategory ? t(CATEGORY_TYPE_MESSAGE_KEYS[foundCategory.type]) : undefined,
            backHref,
            preferHistoryBack: true,
            showHubQuickActions: false,
          }
        : null,
    [registerTier1Title, foundCategory, backHref, t]
  );
  useRegisterMainTier1Header(tier1Header);

  if (status === "loading") {
    /** 거래 마켓: 전면 문구·중앙 로딩은 탭 덮어쓰기 애니메이션을 가림 → 배경만 유지 */
    if (expectedType === "trade") {
      /** 마켓 카테고리 첫 진입 — 스피너 대신 목록과 같은 사진 격자(칩 줄은 기억이 있을 때만 · 감사 L6·L7) */
      return (
        <div className="min-h-screen bg-sam-app" aria-busy="true">
          <CategoryPendingTopicRow categoryKey={slugOrId} />
          <MarketListPendingGrid marker="category-layout-pending" />
        </div>
      );
    }
    return (
      <div className="min-h-[200px] flex items-center justify-center sam-text-body text-sam-muted">
        <DibaySpinner size="lg" />
      </div>
    );
  }

  if (status === "not_found" || status === "redirect") {
    if (status === "not_found") {
      return (
        <div className={`${APP_MAIN_GUTTER_X_CLASS} py-8 text-center`}>
          <p className="sam-text-body font-medium text-sam-fg">{t("ui_category_not_found")}</p>
          <div className="mt-4 flex justify-center">
            <AppBackButton />
          </div>
        </div>
      );
    }
    return null;
  }

  if (!category) return null;

  /** 거래(type=trade): 스티키 1·2단 바로 아래 간격은 MarketCategoryFeed 토큰만 쓰고, 여기서 pt 를 두지 않음 */
  const tradeInnerY = expectedType === "trade" ? "pt-0 pb-4" : "py-4";

  return (
    <div className="min-h-screen bg-sam-app">
      <div className={`${APP_MAIN_GUTTER_X_CLASS} ${tradeInnerY}`}>
        {children(category, {
          tradeBootstrapChildren: expectedType === "trade" ? tradeBootstrapChildren : undefined,
          tradeBootstrapChildrenForFilter:
            expectedType === "trade" ? tradeBootstrapChildrenForFilter : undefined,
          tradeBootstrapFeed: expectedType === "trade" ? tradeBootstrapFeed : undefined,
        })}
      </div>
    </div>
  );
}
