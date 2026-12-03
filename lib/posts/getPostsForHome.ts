"use client";

import { setTradeRadiusOptionsKmFromServer } from "@/lib/trade/location/trade-radius-options";
import { pruneByExpiresAtAndMaxSize } from "@/lib/http/memory-map-prune";
import { forgetSingleFlightsWhere, runSingleFlight } from "@/lib/http/run-single-flight";
import { ENTRY_SHARED_FLIGHT_DEADLINE_MS, runWithSharedFlightDeadline } from "@/lib/http/shared-flight-deadline";
import { dropPostFromTradeFeedClientCache, invalidateAllTradeFeedClientCache } from "@/lib/posts/trade-feed-client-cache";
import { recordAppWidePhaseLastMs, samarketRuntimeDebugEnabled } from "@/lib/runtime/samarket-runtime-debug";
import { recordTradeListPayloadBytes } from "@/lib/trade/trade-c2c-perf-metrics";
import { resolveTradeLguUrlTokenToCanonical } from "@/lib/trade/location/national/legacy-product-alias-canonical";
import {
  sanitizeTradeBrowseRadiusKm,
  tradeBrowseRadiusCacheSegment,
} from "@/lib/trade/location/trade-browse-radius";
import {
  appendMarketplaceLocationSearchParams,
  appendMarketplaceQuerySearchParams,
  marketplaceQueryCacheSegment,
  parseMarketplacePriceBound,
  sanitizeMarketplaceQueryText,
} from "@/lib/trade/marketplace/query-contract";
import {
  appendCompositionFilterSearchParams,
  compositionFilterCacheSegment,
  type CompositionFilterSelection,
} from "@/lib/trade/category-form/composition-filter-query";
import { parseMarketplacePublicTradeState } from "@/lib/trade/marketplace/public-listing-status";
import { DIBAY_MARKET_FRESH_FEED_HEADER } from "@/lib/trade/marketplace/market-fresh-feed-header";
import type { PostWithMeta } from "./schema";

export type HomePostSort = "latest" | "popular" | "distance";
export type HomeTradeStateFilter = "latest" | "active" | "reserved" | "sold";

export interface GetPostsForHomeOptions {
  page?: number;
  sort?: HomePostSort;
  /** 타입 필터. null/미지정 시 전체 등록 상품 조회 */
  type?: "trade" | "community" | "service" | "feature" | null;
  /**
   * 거래 1차 메뉴(중고거래·부동산 등) UUID — 서버에서 하위 카테고리까지 펼쳐 필터.
   * 미지정이면 전체 거래 피드.
   *
   * - `tradeMarketParentIds`를 지정하면 이 값은 "primary root"로 취급됩니다.
   */
  tradeMarketParentId?: string | null;
  /**
   * ROOT multi selection용.
   * - 서버에서 root → 하위 카테고리 확장 및 topic-by-root 우선순위에 사용됩니다.
   */
  tradeMarketParentIds?: string[] | null;
  /**
   * ROOT별 optional child(topic) selection.
   * - 값은 슬러그 또는 UUID 키를 그대로 전달(서버에서 카테고리 id로 resolve)합니다.
   * - root에 topic이 없으면 해당 root key 자체를 생략합니다.
   */
  tradeTopicByParent?: Record<string, string | null> | null;
  /** 전체 거래 정렬/상태 필터 */
  tradeState?: HomeTradeStateFilter;
  /** Trade LGU City scope (`pasig`, …). Requires locationAll=false */
  lguCityId?: string | null;
  /** Browse radius km — only with lguCityId */
  radiusKm?: number | null;
  /** Explicit nationwide. Missing location + missing this = do not fetch. */
  locationAll?: boolean;
  q?: string | null;
  priceMin?: number | null;
  priceMax?: number | null;
  compositionFilters?: CompositionFilterSelection | null;
  /** PTR: server ranked-window + API cache bust (internal header only). */
  forceFreshRankedWindow?: boolean;
  /**
   * 거래 C L-5: 새 글 확인(조용한 재조회) — 클라이언트 메모리·저장소 캐시를 읽지 않고 HTTP 캐시도 거치지 않는다(`cache: "no-store"`).
   * 결과는 평소처럼 캐시에 쓴다. 서버 순위 창은 건드리지 않는다(fresh 헤더 없음).
   */
  bypassClientCache?: boolean;
  /**
   * 다음 페이지 키 — 앞 페이지 응답의 `nextCursor`(거래 목록 keyset). 있으면 page 대신 이 키로 이어 읽어
   * 새 글·삭제가 생겨도 중복·누락이 없다.
   */
  cursor?: string | null;
}

export interface GetPostsForHomeResult {
  posts: PostWithMeta[];
  hasMore: boolean;
  favoriteMap: Record<string, boolean>;
  /** 다음 페이지 키(서버 `nextCursor`) — 다음 요청의 `cursor` */
  nextCursor?: string | null;
  /**
   * 네트워크 오류·non-2xx·JSON 파싱 실패 — `posts:[]` 는 "빈 목록"이 아니라 "결과 없음".
   * 캐시에 쓰지 않는다. 호출부는 기존 목록을 유지해야 한다(PTR D2).
   */
  failed?: true;
  /**
   * 기기 저장 캐시(session·local, 최대 24h)에서 되살린 결과 — 네트워크 확인 전.
   * 호출부는 바로 그린 뒤 `bypassClientCache` 로 다시 받아 새 글을 맞춘다(2026-10-28 실기).
   */
  fromDeviceCache?: true;
}

function failedHomePostsResult(): GetPostsForHomeResult {
  return { posts: [], hasMore: false, favoriteMap: {}, failed: true };
}

const HOME_POSTS_TTL_MS = 45_000;
const HOME_POSTS_SESSION_CACHE_KEY_PREFIX = "samarket:home-posts:v1:";
const HOME_POSTS_LOCAL_TTL_MS = 1000 * 60 * 60 * 24;
const HOME_POSTS_LOCAL_CACHE_KEY_PREFIX = "samarket:home-posts:local:v1:";

type HomePostsCacheEntry = {
  data: GetPostsForHomeResult;
  expiresAt: number;
};

const homePostsCache = new Map<string, HomePostsCacheEntry>();
const HOME_CLIENT_POSTS_CACHE_MAX_KEYS = 80;

/** `invalidateHomePostsCache` 시 증가 — 무효화 직후 끝나는 in-flight 가 stale 캐시를 쓰지 않게 함 */
let homePostsInvalidationGeneration = 0;

function capHomePostsClientCache(): void {
  pruneByExpiresAtAndMaxSize(homePostsCache, Date.now(), HOME_CLIENT_POSTS_CACHE_MAX_KEYS);
}

function canUseSessionStorage(): boolean {
  return typeof window !== "undefined" && typeof window.sessionStorage !== "undefined";
}

function canUseLocalStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function makeSessionCacheKey(cacheKey: string): string {
  return `${HOME_POSTS_SESSION_CACHE_KEY_PREFIX}${cacheKey}`;
}

function makeLocalCacheKey(cacheKey: string): string {
  return `${HOME_POSTS_LOCAL_CACHE_KEY_PREFIX}${cacheKey}`;
}

function readHomePostsSessionCache(cacheKey: string): GetPostsForHomeResult | null {
  if (!canUseSessionStorage()) return null;
  try {
    const raw = window.sessionStorage.getItem(makeSessionCacheKey(cacheKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      expiresAt?: number;
      data?: GetPostsForHomeResult;
    };
    if (!parsed || typeof parsed.expiresAt !== "number" || !Number.isFinite(parsed.expiresAt) || !parsed.data) {
      return null;
    }
    /** local reader 와 동일: `expiresAt < now` 만료(ms). `=== now` 는 아직 hit. */
    if (parsed.expiresAt < Date.now()) {
      try {
        window.sessionStorage.removeItem(makeSessionCacheKey(cacheKey));
      } catch {
        /* ignore */
      }
      return null;
    }
    const data = parsed.data;
    if (!Array.isArray(data.posts) || typeof data.favoriteMap !== "object" || data.favoriteMap == null) {
      return null;
    }
    return {
      posts: data.posts,
      hasMore: data.hasMore === true,
      nextCursor: typeof data.nextCursor === "string" ? data.nextCursor : null,
      favoriteMap: data.favoriteMap ?? {},
    };
  } catch {
    return null;
  }
}

function readHomePostsLocalCache(cacheKey: string): GetPostsForHomeResult | null {
  if (!canUseLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(makeLocalCacheKey(cacheKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      expiresAt?: number;
      data?: GetPostsForHomeResult;
    };
    if (!parsed || typeof parsed.expiresAt !== "number" || !parsed.data) return null;
    if (parsed.expiresAt < Date.now()) {
      try {
        window.localStorage.removeItem(makeLocalCacheKey(cacheKey));
      } catch {
        /* ignore */
      }
      return null;
    }
    const data = parsed.data;
    if (!Array.isArray(data.posts) || typeof data.favoriteMap !== "object") return null;
    return {
      posts: data.posts,
      hasMore: data.hasMore === true,
      nextCursor: typeof data.nextCursor === "string" ? data.nextCursor : null,
      favoriteMap: data.favoriteMap ?? {},
    };
  } catch {
    return null;
  }
}

function writeHomePostsSessionCache(cacheKey: string, data: GetPostsForHomeResult): void {
  if (!canUseSessionStorage()) return;
  try {
    window.sessionStorage.setItem(
      makeSessionCacheKey(cacheKey),
      JSON.stringify({
        expiresAt: Date.now() + HOME_POSTS_TTL_MS,
        data,
      })
    );
  } catch {
    /* quota/private mode */
  }
}

/** 기기에 남기는 목록 저장본 최대 개수(조건별 키) — 예전에는 상한이 없어 조건을 바꿀 때마다 쌓였다(감사 `lounge-entry-full-audit` §2 B8) */
export const HOME_POSTS_LOCAL_MAX_KEYS = 12;

function writeHomePostsLocalCache(cacheKey: string, data: GetPostsForHomeResult): void {
  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.setItem(
      makeLocalCacheKey(cacheKey),
      JSON.stringify({
        expiresAt: Date.now() + HOME_POSTS_LOCAL_TTL_MS,
        data,
      })
    );
    pruneHomePostsLocalCache();
  } catch {
    /** 저장 공간이 이미 찼으면(상한 전부터 쌓인 키) 오래된 것부터 지우고 한 번 더 — 재감사 */
    try {
      pruneHomePostsLocalCache(HOME_POSTS_LOCAL_MAX_KEYS - 1);
      window.localStorage.setItem(
        makeLocalCacheKey(cacheKey),
        JSON.stringify({ expiresAt: Date.now() + HOME_POSTS_LOCAL_TTL_MS, data })
      );
    } catch {
      /* quota/private mode */
    }
  }
}

/** 상한을 넘으면 만료 시각이 가장 이른(= 가장 오래 전에 쓴) 저장본부터 지운다. 만료 시각은 값 앞부분만 읽는다(전체 JSON 해석 없음). */
function pruneHomePostsLocalCache(maxKeys: number = HOME_POSTS_LOCAL_MAX_KEYS): void {
  const st = window.localStorage;
  const rows: { key: string; exp: number }[] = [];
  for (let i = 0; i < st.length; i++) {
    const key = st.key(i);
    if (!key || !key.startsWith(HOME_POSTS_LOCAL_CACHE_KEY_PREFIX)) continue;
    const head = (st.getItem(key) ?? "").slice(0, 40);
    const m = head.match(/"expiresAt":(\d+)/);
    rows.push({ key, exp: m ? Number(m[1]) : 0 });
  }
  if (rows.length <= maxKeys) return;
  rows.sort((a, b) => a.exp - b.exp);
  for (const r of rows.slice(0, rows.length - maxKeys)) {
    try {
      st.removeItem(r.key);
    } catch {
      /* ignore */
    }
  }
}

function normalizeOptions(options: GetPostsForHomeOptions = {}) {
  const page = Math.max(1, options.page ?? 1);
  const sort = options.sort === "popular" || options.sort === "distance" ? options.sort : "latest";
  const typeFilter = options.type ?? null;
  const tradeMarketParentIds =
    options.tradeMarketParentIds && Array.isArray(options.tradeMarketParentIds)
      ? options.tradeMarketParentIds.map((x) => x?.trim()).filter(Boolean)
      : null;
  const primaryTradeMarketParentId =
    tradeMarketParentIds && tradeMarketParentIds.length > 0
      ? tradeMarketParentIds[0]!
      : options.tradeMarketParentId?.trim() || null;
  const tradeMarketParent = primaryTradeMarketParentId;
  const topicPairs =
    options.tradeTopicByParent && typeof options.tradeTopicByParent === "object" ? options.tradeTopicByParent : null;
  const tradeState = parseMarketplacePublicTradeState(options.tradeState);
  const lguCityId = options.lguCityId?.trim() || null;
  const locationAll = options.locationAll === true && !lguCityId;
  const radiusKm = lguCityId
    ? options.radiusKm == null
      ? null
      : sanitizeTradeBrowseRadiusKm(options.radiusKm)
    : null;
  const q = sanitizeMarketplaceQueryText(options.q);
  const priceMin = parseMarketplacePriceBound(options.priceMin ?? undefined);
  const priceMax = parseMarketplacePriceBound(options.priceMax ?? undefined);
  const compositionFilters = options.compositionFilters ?? {};
  const marketKey = (() => {
    if (!tradeMarketParentIds || tradeMarketParentIds.length === 0) return tradeMarketParent ?? "all";
    const rootsKey = [...new Set(tradeMarketParentIds)].sort().join(",");
    const pairs: string[] = [];
    if (topicPairs) {
      for (const [rid, t] of Object.entries(topicPairs)) {
        const rootId = rid?.trim();
        const topicKey = t?.trim();
        if (!rootId || !topicKey) continue;
        if (!tradeMarketParentIds.includes(rootId)) continue;
        pairs.push(`${rootId}:${topicKey}`);
      }
    }
    pairs.sort();
    const topicsKey = pairs.length > 0 ? `:t:${pairs.join(",")}` : "";
    return `roots:${rootsKey}${topicsKey}`;
  })();
  const loc = (() => {
    if (lguCityId) {
      const cid = resolveTradeLguUrlTokenToCanonical(lguCityId);
      if (!cid) return `loc:invalid:${lguCityId}`;
      return `loc:lgu:${cid}:${tradeBrowseRadiusCacheSegment(radiusKm)}`;
    }
    if (locationAll) return "loc:all";
    return "loc:unset";
  })();
  const querySegment = marketplaceQueryCacheSegment({ q, priceMin, priceMax, sort });
  const cfSegment = compositionFilterCacheSegment(compositionFilters);
  const cursor = page > 1 ? options.cursor?.trim() || null : null;
  /** v10: 거래 목록 DB 함수(`trade_list_page`) + keyset `cursor` */
  const cacheKey = `${page}:${sort}:${typeFilter ?? "all"}:m:${marketKey}:ts:${tradeState}:${loc}:${querySegment}${
    Object.keys(compositionFilters).length > 0 ? `:${cfSegment}` : ""
  }${cursor ? `:c:${cursor}` : ""}:v11`;
  return {
    page,
    sort,
    typeFilter,
    tradeMarketParent,
    tradeMarketParentIds,
    tradeTopicByParent: topicPairs,
    tradeState,
    lguCityId,
    radiusKm,
    locationAll,
    q,
    priceMin,
    priceMax,
    compositionFilters,
    canFetch: Boolean(lguCityId || locationAll),
    cursor,
    cacheKey,
    forceFreshRankedWindow: options.forceFreshRankedWindow === true,
    bypassClientCache: options.bypassClientCache === true,
  };
}

function applyHomePostsRequestParams(
  params: URLSearchParams,
  opts: ReturnType<typeof normalizeOptions>
): void {
  if (opts.typeFilter) params.set("type", opts.typeFilter);
  if (opts.tradeMarketParent) params.set("tradeMarketParent", opts.tradeMarketParent);
  if (opts.tradeMarketParentIds && opts.tradeMarketParentIds.length > 0) {
    // UUID 리스트
    params.set("tradeMarketParentIds", [...new Set(opts.tradeMarketParentIds)].sort().join(","));
    if (opts.tradeTopicByParent) {
      const pairs: string[] = [];
      for (const [rid, t] of Object.entries(opts.tradeTopicByParent)) {
        const rootId = rid?.trim();
        const topicKey = t?.trim();
        if (!rootId || !topicKey) continue;
        if (!opts.tradeMarketParentIds.includes(rootId)) continue;
        pairs.push(`${rootId}:${topicKey}`);
      }
      pairs.sort();
      if (pairs.length > 0) params.set("tradeTopicByParent", pairs.join(","));
    }
  }
  if (opts.tradeState && opts.tradeState !== "latest") params.set("tradeState", opts.tradeState);
  appendMarketplaceLocationSearchParams(params, {
    locationAll: opts.locationAll,
    lguCityId: opts.lguCityId,
    radiusKm: opts.radiusKm,
  });
  appendMarketplaceQuerySearchParams(params, {
    q: opts.q,
    priceMin: opts.priceMin,
    priceMax: opts.priceMax,
  });
  appendCompositionFilterSearchParams(params, opts.compositionFilters);
  if (opts.cursor) params.set("cursor", opts.cursor);
}

function restoreHomePostsFromStorageToMemory(cacheKey: string): GetPostsForHomeResult | null {
  const sessionHit = readHomePostsSessionCache(cacheKey);
  const localHit = sessionHit ?? readHomePostsLocalCache(cacheKey);
  if (!localHit) return null;
  /**
   * STATE CLASSIFICATION — durable empty `posts=[]` is NOT authoritative READY_EMPTY.
   * Rejecting empty restore forces network revalidation (same as memory peek which
   * already requires posts.length > 0). True zero is owned only after network settle.
   */
  if (!Array.isArray(localHit.posts) || localHit.posts.length === 0) {
    return null;
  }
  homePostsCache.set(cacheKey, {
    data: localHit,
    expiresAt: Date.now() + HOME_POSTS_TTL_MS,
  });
  capHomePostsClientCache();
  return localHit;
}

export function peekCachedPostsForHome(
  options: GetPostsForHomeOptions = {}
): GetPostsForHomeResult | null {
  const { cacheKey } = normalizeOptions(options);
  const cached = homePostsCache.get(cacheKey);
  if (cached && cached.data.posts.length > 0) {
    return cached.data;
  }
  return restoreHomePostsFromStorageToMemory(cacheKey);
}

/** Exact browse cache key — SSOT with `normalizeOptions` (list transition / replace). */
export function getHomePostsBrowseCacheKey(options: GetPostsForHomeOptions = {}): string {
  return normalizeOptions(options).cacheKey;
}

export function isCachedPostsForHomeFresh(
  options: GetPostsForHomeOptions = {}
): boolean {
  const { cacheKey } = normalizeOptions(options);
  const cached = homePostsCache.get(cacheKey);
  return !!cached && cached.expiresAt > Date.now();
}

/**
 * 정확 키 캐시 미스 시에도 최근 성공 목록을 즉시 보여주기 위한 fallback.
 * - 만료되지 않은 항목 중 가장 최근 항목을 선택
 * - 빈 목록은 제외(빈값 깜빡임 방지)
 */
export function peekRecentHomePostsFallback(): GetPostsForHomeResult | null {
  let latest: { at: number; data: GetPostsForHomeResult } | null = null;
  for (const entry of homePostsCache.values()) {
    if (!entry.data.posts?.length) continue;
    if (!latest || entry.expiresAt > latest.at) {
      latest = { at: entry.expiresAt, data: entry.data };
    }
  }
  return latest?.data ?? null;
}

/** RSC 시드와 클라이언트 캐시 키를 맞춰 첫 로드 후 재방문 시 중복 요청을 줄인다 */
export function primeHomePostsCache(
  options: GetPostsForHomeOptions = {},
  data: GetPostsForHomeResult
): void {
  const { cacheKey } = normalizeOptions(options);
  homePostsCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + HOME_POSTS_TTL_MS,
  });
  capHomePostsClientCache();
  writeHomePostsSessionCache(cacheKey, data);
  writeHomePostsLocalCache(cacheKey, data);
}

function dropPostFromHomePostsStorage(storage: Storage, prefix: string, id: string): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      const raw = storage.getItem(key);
      if (!raw || !raw.includes(id)) continue;
      const parsed = JSON.parse(raw) as { expiresAt?: number; data?: GetPostsForHomeResult };
      if (!parsed?.data || !Array.isArray(parsed.data.posts)) continue;
      const posts = parsed.data.posts.filter((p) => p.id !== id);
      if (posts.length === parsed.data.posts.length) continue;
      storage.setItem(key, JSON.stringify({ ...parsed, data: { ...parsed.data, posts } }));
    }
  } catch {
    /* quota/private mode */
  }
}

/**
 * 설계 §1-3: 관리자·판매자 숨김·삭제 방송을 받은 글 1건을 기기 목록 캐시(메모리·세션·로컬 24시간)와
 * 카테고리 피드 캐시에서 뺀다 — 앱을 다시 열어도 캐시 목록에 다시 나오지 않는다.
 */
export function dropPostFromHomePostsCache(postId: string): void {
  const id = postId.trim();
  if (!id) return;
  for (const [k, entry] of homePostsCache) {
    if (!entry.data.posts.some((p) => p.id === id)) continue;
    homePostsCache.set(k, { ...entry, data: { ...entry.data, posts: entry.data.posts.filter((p) => p.id !== id) } });
  }
  dropPostFromTradeFeedClientCache(id);
  if (canUseSessionStorage()) dropPostFromHomePostsStorage(window.sessionStorage, HOME_POSTS_SESSION_CACHE_KEY_PREFIX, id);
  if (canUseLocalStorage()) dropPostFromHomePostsStorage(window.localStorage, HOME_POSTS_LOCAL_CACHE_KEY_PREFIX, id);
}

/** `HomeProductList`·`PostListByCategory` 가 네트워크로 다시 채우도록 구독 */
export const TRADE_POST_LIST_CACHE_INVALIDATED = "samarket:trade-post-list-cache-invalidated:v1" as const;

export type InvalidateHomePostsCacheOptions = {
  /**
   * false — `TRADE_POST_LIST_CACHE_INVALIDATED` 미발행.
   * PTR 등 핸들러가 직접 `await load()` 할 때 이벤트·핸들러 이중 `load()` 방지.
   */
  notifyListReload?: boolean;
};

/**
 * 글 등록/수정 직후 거래 목록이 즉시 갱신되도록 캐시를 비운다.
 * - 홈 `/market` — in-memory + sessionStorage(`samarket:home-posts:v1:*`)
 * - 카테고리 `/market/…` — trade 피드 클라이언트 캐시(`trade-feed-client-cache`)
 * - 이미 마운트된 목록은 커스텀 이벤트로 `load()` 재실행
 */
export function invalidateHomePostsCache(options?: InvalidateHomePostsCacheOptions): void {
  const notifyListReload = options?.notifyListReload !== false;
  forgetSingleFlightsWhere((k) => typeof k === "string" && k.startsWith("home-posts-fetch:"));
  homePostsInvalidationGeneration += 1;
  homePostsCache.clear();
  invalidateAllTradeFeedClientCache();
  if (!canUseSessionStorage()) {
    if (notifyListReload) dispatchTradePostListCacheInvalidated();
    return;
  }
  try {
    const prefix = HOME_POSTS_SESSION_CACHE_KEY_PREFIX;
    const removeKeys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      removeKeys.push(key);
    }
    for (const key of removeKeys) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
  if (canUseLocalStorage()) {
    try {
      const prefix = HOME_POSTS_LOCAL_CACHE_KEY_PREFIX;
      const removeKeys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (!key || !key.startsWith(prefix)) continue;
        removeKeys.push(key);
      }
      for (const key of removeKeys) {
        window.localStorage.removeItem(key);
      }
    } catch {
      /* ignore */
    }
  }
  if (notifyListReload) dispatchTradePostListCacheInvalidated();
}

function dispatchTradePostListCacheInvalidated(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(TRADE_POST_LIST_CACHE_INVALIDATED));
  } catch {
    /* ignore */
  }
}

/**
 * 홈/물건 등록 리스트용 게시글 조회 (어드민 posts와 동일 테이블)
 * - status: hidden 제외, sold(거래완료)는 홈 목록 미노출
 *
 * **계약 (재발 방지 — `docs/trade-lightweight-design.md` §9, `TRADE_HOME_LIST_INVARIANT_IDS`):**
 * - 동일 `cacheKey`로 prewarm·`HomeProductList`가 합류하려면 **`opts.signal` 없이** 호출한다.
 *   `signal`이 있으면 내부 `runSingleFlight(\`home-posts-fetch:${cacheKey}\`)`를 타지 않아 **이중 fetch**가 난다.
 * - `peekCachedPostsForHome`는 메모리 미스 시에도 sessionStorage 복원을 시도한다.
 */
export async function getPostsForHome(
  options: GetPostsForHomeOptions = {},
  opts: { signal?: AbortSignal } = {}
): Promise<GetPostsForHomeResult> {
  const normalized = normalizeOptions(options);
  const { page, sort, cacheKey, canFetch } = normalized;
  if (!canFetch) {
    return { posts: [], hasMore: false, favoriteMap: {} };
  }
  const genAtEnter = homePostsInvalidationGeneration;
  const cached = normalized.bypassClientCache ? undefined : homePostsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    if (genAtEnter !== homePostsInvalidationGeneration) {
      homePostsCache.delete(cacheKey);
      return getPostsForHome(options, opts);
    }
    return cached.data;
  }
  if (!cached && !normalized.bypassClientCache) {
    const storageRestored = restoreHomePostsFromStorageToMemory(cacheKey);
    if (storageRestored) {
      if (genAtEnter !== homePostsInvalidationGeneration) {
        homePostsCache.delete(cacheKey);
        if (canUseSessionStorage()) {
          try {
            window.sessionStorage.removeItem(makeSessionCacheKey(cacheKey));
          } catch {
            /* ignore */
          }
        }
        if (canUseLocalStorage()) {
          try {
            window.localStorage.removeItem(makeLocalCacheKey(cacheKey));
          } catch {
            /* ignore */
          }
        }
        return getPostsForHome(options, opts);
      }
      return { ...storageRestored, fromDeviceCache: true };
    }
  }

  if (opts.signal) {
    try {
      const params = new URLSearchParams({
        page: String(page),
        sort,
      });
      applyHomePostsRequestParams(params, normalized);

      const dbg = samarketRuntimeDebugEnabled();
      const wallT0 = dbg ? performance.now() : 0;
      const tNet0 = dbg ? performance.now() : 0;
      const res = await fetch(`/api/philife/posts?${params.toString()}`, {
        credentials: "include",
        signal: opts.signal,
        /**
         * 거래 목록은 브라우저 HTTP 캐시를 거치지 않는다 — 중복 요청 방지는 앱 메모리 캐시(45초)·단일 비행이 맡는다.
         * (2026-10-28 실기: 앱을 다시 켠 뒤 「중고거래 · 전체」에 5분 전 올린 글이 당겨서 새로고침 전까지 안 보임)
         */
        cache: "no-store" as const,
        headers: normalized.forceFreshRankedWindow
          ? { [DIBAY_MARKET_FRESH_FEED_HEADER]: "1" }
          : undefined,
      });
      if (dbg) {
        recordAppWidePhaseLastMs("trade_home_posts_fetch_network_ms", Math.round(performance.now() - tNet0));
      }
      if (!res.ok) {
        return failedHomePostsResult();
      }

      const tJson0 = dbg ? performance.now() : 0;
      const data = (await res.json()) as {
        posts?: PostWithMeta[];
        hasMore?: boolean;
        nextCursor?: string | null;
        favoriteMap?: Record<string, boolean>;
        radiusOptionsKm?: unknown;
      };
      /** 거래 D: 서버가 보낸 어드민 반경 선택지 — 📍 시트가 같은 값으로 그린다 */
      if (data.radiusOptionsKm !== undefined) setTradeRadiusOptionsKmFromServer(data.radiusOptionsKm);
      if (dbg) {
        recordAppWidePhaseLastMs("trade_home_posts_fetch_json_ms", Math.round(performance.now() - tJson0));
        try {
          recordTradeListPayloadBytes(new TextEncoder().encode(JSON.stringify(data)).length);
        } catch {
          /* ignore estimate errors */
        }
      }
      const tBuild0 = dbg ? performance.now() : 0;
      const result = {
        posts: Array.isArray(data.posts) ? data.posts : [],
        hasMore: data.hasMore === true,
        nextCursor: typeof data.nextCursor === "string" ? data.nextCursor : null,
        favoriteMap: data.favoriteMap && typeof data.favoriteMap === "object" ? data.favoriteMap : {},
      };
      if (genAtEnter !== homePostsInvalidationGeneration) {
        return getPostsForHome(options, {});
      }
      homePostsCache.set(cacheKey, {
        data: result,
        expiresAt: Date.now() + HOME_POSTS_TTL_MS,
      });
      capHomePostsClientCache();
      writeHomePostsSessionCache(cacheKey, result);
      writeHomePostsLocalCache(cacheKey, result);
      if (dbg) {
        recordAppWidePhaseLastMs("trade_home_posts_result_build_ms", Math.round(performance.now() - tBuild0));
        recordAppWidePhaseLastMs("trade_home_posts_fetch_wall_ms", Math.round(performance.now() - wallT0));
      }
      return result;
    } catch {
      return failedHomePostsResult();
    }
  }

  return runSingleFlight(`home-posts-fetch:${cacheKey}`, async () => {
    const genAt = homePostsInvalidationGeneration;
    const again = normalized.bypassClientCache ? undefined : homePostsCache.get(cacheKey);
    if (again && again.expiresAt > Date.now()) {
      if (genAt !== homePostsInvalidationGeneration) {
        return getPostsForHome(options, opts);
      }
      return again.data;
    }

    try {
      const params = new URLSearchParams({
        page: String(page),
        sort,
      });
      applyHomePostsRequestParams(params, normalized);

      const dbg = samarketRuntimeDebugEnabled();
      const wallT0 = dbg ? performance.now() : 0;
      const tNet0 = dbg ? performance.now() : 0;
      let tJson0 = 0;
      /** 공유 비행(prewarm·목록 합류)은 자체 마감으로만 끊는다 — 마감 초과·본문 중단은 아래 catch 에서 실패 결과 */
      const data = await runWithSharedFlightDeadline(
        "trade_home_posts",
        ENTRY_SHARED_FLIGHT_DEADLINE_MS,
        async (signal) => {
          const res = await fetch(`/api/philife/posts?${params.toString()}`, {
            credentials: "include",
            cache: "no-store" as const,
            signal,
            headers: normalized.forceFreshRankedWindow
              ? { [DIBAY_MARKET_FRESH_FEED_HEADER]: "1" }
              : undefined,
          });
          if (dbg) {
            recordAppWidePhaseLastMs("trade_home_posts_fetch_network_ms", Math.round(performance.now() - tNet0));
          }
          if (!res.ok) return null;
          tJson0 = dbg ? performance.now() : 0;
          return (await res.json()) as {
            posts?: PostWithMeta[];
            hasMore?: boolean;
            nextCursor?: string | null;
            favoriteMap?: Record<string, boolean>;
            radiusOptionsKm?: unknown;
          };
        }
      );
      if (!data) {
        return failedHomePostsResult();
      }
      /** 거래 D: 서버가 보낸 어드민 반경 선택지 — 📍 시트가 같은 값으로 그린다 */
      if (data.radiusOptionsKm !== undefined) setTradeRadiusOptionsKmFromServer(data.radiusOptionsKm);
      if (dbg) {
        recordAppWidePhaseLastMs("trade_home_posts_fetch_json_ms", Math.round(performance.now() - tJson0));
        try {
          recordTradeListPayloadBytes(new TextEncoder().encode(JSON.stringify(data)).length);
        } catch {
          /* ignore estimate errors */
        }
      }
      const tBuild0 = dbg ? performance.now() : 0;
      const result = {
        posts: Array.isArray(data.posts) ? data.posts : [],
        hasMore: data.hasMore === true,
        nextCursor: typeof data.nextCursor === "string" ? data.nextCursor : null,
        favoriteMap: data.favoriteMap && typeof data.favoriteMap === "object" ? data.favoriteMap : {},
      };
      if (genAt !== homePostsInvalidationGeneration) {
        return getPostsForHome(options, opts);
      }
      homePostsCache.set(cacheKey, {
        data: result,
        expiresAt: Date.now() + HOME_POSTS_TTL_MS,
      });
      capHomePostsClientCache();
      writeHomePostsSessionCache(cacheKey, result);
      writeHomePostsLocalCache(cacheKey, result);
      if (dbg) {
        recordAppWidePhaseLastMs("trade_home_posts_result_build_ms", Math.round(performance.now() - tBuild0));
        recordAppWidePhaseLastMs("trade_home_posts_fetch_wall_ms", Math.round(performance.now() - wallT0));
      }
      return result;
    } catch {
      return failedHomePostsResult();
    }
  });
}
