/**
 * 배달·매장(스토어 커머스) 클라이언트 API — 동일 URL 동시 요청 합류(runSingleFlight).
 * 컴포넌트에 `fetch("/api/stores/...")` 를 흩뿌리지 않고 한곳에서 유지한다.
 */
import { getRuntimeAppLanguage } from "@/lib/i18n/runtime-app-language";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { forgetSingleFlight, getSingleFlightPromise, runSingleFlight } from "@/lib/http/run-single-flight";
import { getBoundAuthUserId } from "@/lib/auth/client-instance-id";
import { BoundedMap, ExpiringBoundedMap } from "@/lib/http/expiring-bounded-map";
import { ENTRY_SHARED_FLIGHT_DEADLINE_MS, runWithSharedFlightDeadline } from "@/lib/http/shared-flight-deadline";
import {
  deliveryCustomerOrderDetailCacheKey,
  deliveryCustomerOrderEventsCacheKey,
} from "@/lib/delivery/shared/contracts/delivery-order-cache-namespace";
import {
  markStoresHomeHubSummaryNetwork,
  resolveStoresHomePrewarmLanguage,
  type StoresHomeClientCallSource,
} from "@/lib/stores/stores-home-network-guards";
import {
  beginMenusColdFillClientSession,
  markMenusColdFillClientCacheHit,
  markMenusColdFillFetchHeaders,
  markMenusColdFillJsonParsed,
  markMenusColdFillResponseDownload,
} from "@/lib/stores/menus-cold-fill-deep-breakdown";
import { logDeliveryFetchTrace } from "@/lib/dibay/delivery-waterfall-trace";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/lib/addresses/addresses-updated-event";
import {
  STORE_BANNERS_PUBLIC_CACHE_TTL_MS,
  STORE_MENUS_PUBLIC_CACHE_TTL_MS,
  STORE_SUMMARY_PUBLIC_CACHE_TTL_MS,
} from "@/lib/stores/store-delivery-client-cache-ttl";
import { parseStoresBrowseDiscoveryShelfPayload } from "@/lib/stores/stores-browse-discovery-shelf";

/**
 * P0-D 캐시 상한 (Owner 4단계 D 2026-11-09). TTL 값은 그대로 — 실제 크기를 묶는 것은 쓰기 시점 만료 정리이고,
 * 상한은 「TTL(12~45초) 안에 그 수를 넘게 새로 방문하는 탐색 경로가 없는」 안전장치다(데이터 유형별):
 * - 매장 slug 단위 응답(공개·요약·메뉴·리뷰·리뷰 요약·배너·공지): 50 — 메뉴 JSON 이 커서 가장 보수적으로.
 * - 상품 단위: 100 — 한 매장 안에서 상품 상세를 연속 탐색.
 * - 매장 탐색 검색·필터 조합: 50.
 * - 배송지 ETA·내 주문 상세·이벤트(개인): 50.
 * - 분류(언어별): 8. 허브 요약(사용자 범위 키, SWR): 4.
 * 실제 기기 메모리 영향은 측정 전(NOT_PROVEN) — 반복 측정 계획은 SSOT 메모리 계약 §4.
 */
const DELIVERY_STORE_SLUG_CACHE_MAX = 50;
const DELIVERY_PRODUCT_CACHE_MAX = 100;
const DELIVERY_BROWSE_CACHE_MAX = 50;
const DELIVERY_ETA_CACHE_MAX = 50;
const DELIVERY_ORDER_CACHE_MAX = 50;
const DELIVERY_TAXONOMY_CACHE_MAX = 8;
const DELIVERY_HUB_SUMMARY_CACHE_MAX = 4;
const STORE_PUBLIC_CACHE_TTL_MS = 15_000;
const storePublicCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_STORE_SLUG_CACHE_MAX);
const STORE_PRODUCT_PUBLIC_CACHE_TTL_MS = 15_000;
const storeProductPublicCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_PRODUCT_CACHE_MAX);
const STORE_REVIEWS_PUBLIC_CACHE_TTL_MS = 15_000;
const storeReviewsPublicCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_STORE_SLUG_CACHE_MAX);
const storeSummaryPublicCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_STORE_SLUG_CACHE_MAX);
const storeMenusPublicCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_STORE_SLUG_CACHE_MAX);
const STORE_REVIEWS_SUMMARY_CACHE_TTL_MS = 30_000;
const storeReviewsSummaryCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_STORE_SLUG_CACHE_MAX);
const STORE_HUB_SUMMARY_CACHE_TTL_MS = 12_000;
/** 만료 값도 SWR 로 읽는다(`readMeStoreOrdersHubSummaryCache` isFresh) → 만료 정리 없이 크기 상한만. */
const storeHubSummaryCache = new BoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_HUB_SUMMARY_CACHE_MAX);
const storeBannersPublicCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_STORE_SLUG_CACHE_MAX);
const STORE_NOTICES_PUBLIC_CACHE_TTL_MS = 12_000;
const storeNoticesPublicCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_STORE_SLUG_CACHE_MAX);
/** v4 W3 PERF-03 — `GET /api/stores/:slug/delivery-eta` (slug+배송지) 짧은 TTL */
const STORE_DELIVERY_ETA_CLIENT_CACHE_TTL_MS = 30_000;
const storeDeliveryEtaCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_ETA_CACHE_MAX);
/** 공개 taxonomy(마스터) — 어드민 `/api/admin/...` 와 별도. 재진입·다중 컴포넌트 마운트 왕복 억제 */
const STORE_TAXONOMY_PUBLIC_CACHE_TTL_MS = 5 * 60 * 1000;
/**
 * 만료 값도 읽는다(`peekStoresTaxonomyClientCacheAnyAge` — 업종판 첫 그림) → 만료 정리 없이 크기 상한만.
 * 「새 값만」 읽기는 각 함수가 `expiresAt` 을 직접 비교한다 (설계 `app-resume-hub-flicker-design-2026-12-04` 2-1).
 */
const storeTaxonomyPublicCache = new BoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_TAXONOMY_CACHE_MAX);

function storesTaxonomyPublicCacheKey(language?: string): string {
  return `taxonomy:${resolveStoresHomePrewarmLanguage(language)}`;
}

function storesTaxonomySingleFlightKey(language?: string): string {
  return `stores:api:taxonomy:${resolveStoresHomePrewarmLanguage(language)}`;
}

function storesHomeClientCallSourceHeader(
  source?: StoresHomeClientCallSource
): HeadersInit | undefined {
  if (!source) return undefined;
  return { "x-samarket-client-call-source": source };
}

function trimSlug(slug: string): string {
  return slug.trim();
}

export type StoreApiJsonResponse = { status: number; json: unknown };

function routesTraceClientLog(fields: {
  pathname: string;
  component: string;
  reason: string;
  triggeredBy: string;
  duplicateKey: string;
  cacheHit: boolean;
  event: string;
}): void {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return;
  try {
    console.info(
      "[ROUTES_TRACE]",
      JSON.stringify({
        pathname: fields.pathname,
        component: fields.component,
        reason: fields.reason,
        origin: null,
        destination: null,
        triggeredBy: fields.triggeredBy,
        duplicateKey: fields.duplicateKey,
        cacheHit: fields.cacheHit,
        devMode: true,
        timestamp: new Date().toISOString(),
        event: fields.event,
        travelMode: null,
      })
    );
  } catch {
    /* noop */
  }
}

type StoreHubSummaryCacheSnapshot = {
  value: StoreApiJsonResponse | null;
  isFresh: boolean;
};

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function withAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

/**
 * 공유 GET 의 헤더·본문 읽기를 한 마감으로 묶는다 — 멈춘 응답이 단일 비행 키를 영구 점유하지 않게.
 * `callerSignal` 은 기존처럼 공유 fetch 를 함께 끊는 호출처(프리워밍·장바구니 ETA)만 넘긴다.
 */
function runStoreGetWithDeadline<T>(
  label: string,
  work: (signal: AbortSignal) => Promise<T>,
  callerSignal?: AbortSignal
): Promise<T> {
  return runWithSharedFlightDeadline(label, ENTRY_SHARED_FLIGHT_DEADLINE_MS, async (deadlineSignal) => {
    if (!callerSignal) return work(deadlineSignal);
    const ac = new AbortController();
    const abort = () => ac.abort();
    if (callerSignal.aborted) ac.abort();
    callerSignal.addEventListener("abort", abort, { once: true });
    deadlineSignal.addEventListener("abort", abort, { once: true });
    try {
      return await work(ac.signal);
    } finally {
      callerSignal.removeEventListener("abort", abort);
      deadlineSignal.removeEventListener("abort", abort);
    }
  });
}

/**
 * P0-B 개인정보성 캐시 계정 격리 (Owner 4단계 B 2026-11-09).
 * 대상: 허브 요약 · 주문 상세 · 주문 이벤트 · 배송지 ETA · 주문 목록 요청.
 * - 키·단일 비행 키에 「현재 기기 로그인 사용자 + 폐기 세대(epoch)」 범위를 붙인다 → 계정이 바뀌면 이전 항목에 닿지 않는다.
 * - 로그아웃·계정 전환 wipe(`wipeDeliveryPrivateClientCaches`)는 세대를 올리고 Map 을 비운다.
 * - 요청 시작 범위와 응답 도착 시 범위가 다르면(그사이 로그아웃·전환) 응답을 캐시에 넣지 않고 「범위 변경」 결과를 돌려준다.
 * - TTL 값은 바꾸지 않는다.
 */
let deliveryPrivateCacheEpoch = 0;

export const DELIVERY_PRIVATE_SCOPE_CHANGED_STATUS = 409;
export const DELIVERY_PRIVATE_SCOPE_CHANGED_ERROR = "auth_scope_changed";

/**
 * 이전 계정 범위에서 시작된 요청의 늦은 응답인지 — 호출부는 이 응답으로 화면 상태를 바꾸지 않는다
 * (오류 문구·원시 코드 표시 금지, 기존 상태 비우기 금지). 새 범위의 요청이 화면을 채운다.
 */
export function isDeliveryPrivateScopeChangedResponse(res: { status: number; json: unknown }): boolean {
  const err = (res.json as { error?: unknown } | null)?.error;
  return res.status === DELIVERY_PRIVATE_SCOPE_CHANGED_STATUS && err === DELIVERY_PRIVATE_SCOPE_CHANGED_ERROR;
}

function deliveryPrivateScope(): string {
  return `${getBoundAuthUserId() ?? "anon"}#${deliveryPrivateCacheEpoch}`;
}

function scopedPrivateKey(scope: string, key: string): string {
  return `${scope}|${key}`;
}

function deliveryPrivateScopeChangedResponse(): StoreApiJsonResponse {
  return {
    status: DELIVERY_PRIVATE_SCOPE_CHANGED_STATUS,
    json: { ok: false, error: DELIVERY_PRIVATE_SCOPE_CHANGED_ERROR },
  };
}

function readStoreHubSummaryCache(cacheKey: string): StoreHubSummaryCacheSnapshot {
  const hit = storeHubSummaryCache.get(scopedPrivateKey(deliveryPrivateScope(), cacheKey));
  if (!hit) return { value: null, isFresh: false };
  return { value: hit.value, isFresh: hit.expiresAt > Date.now() };
}

function peekStoreHubSummaryCache(cacheKey: string): StoreApiJsonResponse | null {
  const snapshot = readStoreHubSummaryCache(cacheKey);
  if (!snapshot.value || !snapshot.isFresh) return null;
  return snapshot.value;
}

export function peekMeStoreOrdersHubSummaryCache(): StoreApiJsonResponse | null {
  const cacheKey = "hub_summary=1";
  const cached = peekStoreHubSummaryCache(cacheKey);
  if (!cached) return null;
  return { status: cached.status, json: cached.json };
}

export function readMeStoreOrdersHubSummaryCache(): { value: StoreApiJsonResponse | null; isFresh: boolean } {
  const snapshot = readStoreHubSummaryCache("hub_summary=1");
  if (!snapshot.value) return { value: null, isFresh: false };
  return {
    value: { status: snapshot.value.status, json: snapshot.value.json },
    isFresh: snapshot.isFresh,
  };
}

/** PTR·강제 reload — buyer hub 카드 캐시·single-flight 무효화 */
export function invalidateMeStoreOrdersHubSummaryCache(): void {
  const scope = deliveryPrivateScope();
  storeHubSummaryCache.delete(scopedPrivateKey(scope, "hub_summary=1"));
  forgetSingleFlight(scopedPrivateKey(scope, "me:store-orders:hub-summary:get"));
}

/**
 * 로그아웃·계정 전환 — 배달 개인정보성 캐시 전부 폐기 + 세대 증가(진행 중 응답은 도착해도 버려진다).
 * `lib/auth/client-session-wipe.ts` 가 호출한다.
 */
export function wipeDeliveryPrivateClientCaches(): void {
  deliveryPrivateCacheEpoch += 1;
  storeHubSummaryCache.clear();
  meStoreOrderDetailCache.clear();
  meStoreOrderEventsCache.clear();
  storeDeliveryEtaCache.clear();
}

/** 테스트 전용 — 현재 범위 문자열 */
export function getDeliveryPrivateScopeForTests(): string {
  return deliveryPrivateScope();
}

function primeStoreHubSummaryCache(cacheKey: string, value: StoreApiJsonResponse): void {
  cacheKey = scopedPrivateKey(deliveryPrivateScope(), cacheKey);
  /**
   * CUT-B — cache 401 briefly so mount + prewarm do not double-fetch guest hub_summary.
   * 200 keeps normal TTL; other errors stay uncached.
   */
  if (value.status === 401) {
    storeHubSummaryCache.set(cacheKey, {
      expiresAt: Date.now() + 10_000,
      value,
    });
    return;
  }
  if (value.status !== 200) {
    storeHubSummaryCache.delete(cacheKey);
    return;
  }
  storeHubSummaryCache.set(cacheKey, {
    expiresAt: Date.now() + STORE_HUB_SUMMARY_CACHE_TTL_MS,
    value,
  });
}

/**
 * 서버에서 받은 동일 페이로드를 주입 — 최초 클라 `fetchStorePublicBySlugDeduped` 가 네트워크 없이 캐시 히트.
 * (RSC `fetchStorePublicInitialOnServer` 와 짝)
 */
export function primeStorePublicCache(slug: string, response: StoreApiJsonResponse): void {
  const s = trimSlug(slug);
  if (!s) return;
  const value = { status: response.status, json: response.json };
  if (response.status !== 200) {
    storePublicCache.delete(s);
    return;
  }
  storePublicCache.set(s, { expiresAt: Date.now() + STORE_PUBLIC_CACHE_TTL_MS, value });
}

/** RSC 등에서 `GET /api/stores/:slug/summary` 선조회 — Phase 2 클라 첫 fetch 합류용 */
export function primeStoreSummaryCache(slug: string, response: StoreApiJsonResponse): void {
  const s = trimSlug(slug);
  if (!s) return;
  const value = { status: response.status, json: response.json };
  if (response.status !== 200) {
    storeSummaryPublicCache.delete(s);
    return;
  }
  storeSummaryPublicCache.set(s, { expiresAt: Date.now() + STORE_SUMMARY_PUBLIC_CACHE_TTL_MS, value });
}

function peekSlugPublicCache(
  map: Map<string, { expiresAt: number; value: StoreApiJsonResponse }>,
  slug: string
): StoreApiJsonResponse | null {
  const s = trimSlug(slug);
  if (!s) return null;
  const hit = map.get(s);
  if (!hit || hit.expiresAt <= Date.now()) {
    if (hit) map.delete(s);
    return null;
  }
  return { status: hit.value.status, json: hit.value.json };
}

/** 탭·마운트 직후 동기 적용 — `fetchStorePublicBySlugDeduped` 왕복 전 */
export function peekStorePublicCache(slug: string): StoreApiJsonResponse | null {
  return peekSlugPublicCache(storePublicCache, slug);
}

/** 탭·마운트 직후 동기 적용 — `fetchStoreSummaryDeduped` 왕복 전 */
export function peekStoreSummaryPublicCache(slug: string): StoreApiJsonResponse | null {
  return peekSlugPublicCache(storeSummaryPublicCache, slug);
}

export function peekStoreMenusPublicCache(slug: string): StoreApiJsonResponse | null {
  return peekSlugPublicCache(storeMenusPublicCache, slug);
}

export function peekStoreBannersPublicCache(slug: string): StoreApiJsonResponse | null {
  return peekSlugPublicCache(storeBannersPublicCache, slug);
}

export function peekStoreNoticesPublicCache(slug: string): StoreApiJsonResponse | null {
  return peekSlugPublicCache(storeNoticesPublicCache, slug);
}

function deliveryFetchTracePathname(): string {
  return typeof window !== "undefined" ? window.location.pathname : "";
}

/** GET /api/stores/:slug/summary — 매장 메타만 (메뉴 없음) */
export async function fetchStoreSummaryDeduped(
  slug: string,
  opts?: { signal?: AbortSignal }
): Promise<StoreApiJsonResponse> {
  const s = trimSlug(slug);
  if (!s) return { status: 400, json: { ok: false } };
  if (opts?.signal?.aborted) return Promise.reject(abortError());
  const cached = storeSummaryPublicCache.get(s);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(`stores:api:summary:${s}`, async () => {
    if (opts?.signal?.aborted) throw abortError();
    const inFlightCached = storeSummaryPublicCache.get(s);
    if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
      return { status: inFlightCached.value.status, json: inFlightCached.value.json };
    }
    const { ok, value } = await runStoreGetWithDeadline(
      "stores_summary",
      async (signal) => {
        const res = await withAbortSignal(
          fetch(`/api/stores/${encodeURIComponent(s)}/summary`, { cache: "no-store", signal }),
          opts?.signal
        );
        if (opts?.signal?.aborted) throw abortError();
        logDeliveryFetchTrace({
          api: `/api/stores/${s}/summary`,
          component: "store-delivery-api-client",
          reason: "fetchStoreSummaryDeduped_network",
          pathname: deliveryFetchTracePathname(),
        });
        const json = await res.json().catch(() => ({}));
        return { ok: res.ok, value: { status: res.status, json } };
      },
      opts?.signal
    );
    if (ok) {
      storeSummaryPublicCache.set(s, { expiresAt: Date.now() + STORE_SUMMARY_PUBLIC_CACHE_TTL_MS, value });
    } else {
      storeSummaryPublicCache.delete(s);
    }
    return value;
  });
}

/** GET /api/stores/:slug/menus — 메뉴 목록 (options_json 제외) */
export async function fetchStoreMenusDeduped(
  slug: string,
  opts?: { fetchPath?: string; signal?: AbortSignal }
): Promise<StoreApiJsonResponse> {
  const s = trimSlug(slug);
  const fetchPath = opts?.fetchPath ?? "fetchStoreMenusDeduped";
  if (!s) return { status: 400, json: { ok: false } };
  if (opts?.signal?.aborted) return Promise.reject(abortError());
  const cached = storeMenusPublicCache.get(s);
  if (cached && cached.expiresAt > Date.now()) {
    beginMenusColdFillClientSession(s, fetchPath);
    markMenusColdFillClientCacheHit(s, fetchPath);
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(`stores:api:menus:${s}`, async () => {
    if (opts?.signal?.aborted) throw abortError();
    const inFlightCached = storeMenusPublicCache.get(s);
    if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
      beginMenusColdFillClientSession(s, fetchPath);
      markMenusColdFillClientCacheHit(s, fetchPath);
      return { status: inFlightCached.value.status, json: inFlightCached.value.json };
    }
    beginMenusColdFillClientSession(s, fetchPath);
    const { res, text } = await runStoreGetWithDeadline(
      "stores_menus",
      async (signal) => {
        const r = await withAbortSignal(
          fetch(`/api/stores/${encodeURIComponent(s)}/menus`, { cache: "no-store", signal }),
          opts?.signal
        );
        if (opts?.signal?.aborted) throw abortError();
        logDeliveryFetchTrace({
          api: `/api/stores/${s}/menus`,
          component: "store-delivery-api-client",
          reason: "fetchStoreMenusDeduped_network",
          pathname: deliveryFetchTracePathname(),
        });
        markMenusColdFillFetchHeaders(s);
        return { res: r, text: await r.text() };
      },
      opts?.signal
    );
    markMenusColdFillResponseDownload(s, text.length);
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = {};
    }
    markMenusColdFillJsonParsed(s);
    const value = { status: res.status, json };
    if (res.ok) {
      storeMenusPublicCache.set(s, { expiresAt: Date.now() + STORE_MENUS_PUBLIC_CACHE_TTL_MS, value });
    } else {
      storeMenusPublicCache.delete(s);
    }
    return value;
  });
}

/** GET /api/stores/:slug/reviews-summary — 평균·최근 3건·분포 */
export async function fetchStoreReviewsSummaryDeduped(slug: string): Promise<StoreApiJsonResponse> {
  const s = trimSlug(slug);
  if (!s) return { status: 400, json: { ok: false } };
  const cached = storeReviewsSummaryCache.get(s);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(`stores:api:reviews-summary:${s}`, async () => {
    const inFlightCached = storeReviewsSummaryCache.get(s);
    if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
      return { status: inFlightCached.value.status, json: inFlightCached.value.json };
    }
    const { res, json } = await runStoreGetWithDeadline("stores_reviews_summary", async (signal) => {
      const r = await fetch(`/api/stores/${encodeURIComponent(s)}/reviews-summary`, { cache: "no-store", signal });
      logDeliveryFetchTrace({
        api: `/api/stores/${s}/reviews-summary`,
        component: "store-delivery-api-client",
        reason: "fetchStoreReviewsSummaryDeduped_network",
      });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value = { status: res.status, json };
    if (res.ok) {
      storeReviewsSummaryCache.set(s, { expiresAt: Date.now() + STORE_REVIEWS_SUMMARY_CACHE_TTL_MS, value });
    } else {
      storeReviewsSummaryCache.delete(s);
    }
    return value;
  });
}

/** GET /api/stores/:slug — 매장 상세·스티키바·카트 진입 등 동시 마운트 시 합류 */
export async function fetchStorePublicBySlugDeduped(slug: string): Promise<StoreApiJsonResponse> {
  const s = trimSlug(slug);
  if (!s) return { status: 400, json: { ok: false } };
  const cached = storePublicCache.get(s);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(`stores:api:public:${s}`, async () => {
    const inFlightCached = storePublicCache.get(s);
    if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
      return { status: inFlightCached.value.status, json: inFlightCached.value.json };
    }
    const { res, json } = await runStoreGetWithDeadline("stores_public", async (signal) => {
      const r = await fetch(`/api/stores/${encodeURIComponent(s)}`, { cache: "no-store", signal });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value = { status: res.status, json };
    if (res.ok) {
      storePublicCache.set(s, { expiresAt: Date.now() + STORE_PUBLIC_CACHE_TTL_MS, value });
    } else {
      storePublicCache.delete(s);
    }
    return value;
  });
}

export function invalidateStoreProductPublicCache(productId?: string): void {
  const id = productId?.trim();
  if (!id) {
    storeProductPublicCache.clear();
    return;
  }
  storeProductPublicCache.delete(id);
}

/** GET /api/stores/products/:productId */
export async function fetchStoreProductPublicDeduped(
  productId: string,
  opts?: { force?: boolean }
): Promise<StoreApiJsonResponse> {
  const id = productId.trim();
  if (!id) return { status: 400, json: { ok: false } };
  const force = opts?.force === true;
  if (!force) {
    const cached = storeProductPublicCache.get(id);
    if (cached && cached.expiresAt > Date.now()) {
      return { status: cached.value.status, json: cached.value.json };
    }
  } else {
    storeProductPublicCache.delete(id);
  }
  const flightKey = force ? `stores:api:product:${id}:fresh` : `stores:api:product:${id}`;
  return runSingleFlight(flightKey, async () => {
    if (!force) {
      const inFlightCached = storeProductPublicCache.get(id);
      if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
        return { status: inFlightCached.value.status, json: inFlightCached.value.json };
      }
    }
    const { res, json } = await runStoreGetWithDeadline("stores_product", async (signal) => {
      const r = await fetch(`/api/stores/products/${encodeURIComponent(id)}`, { cache: "no-store", signal });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value = { status: res.status, json };
    if (res.ok) {
      storeProductPublicCache.set(id, { expiresAt: Date.now() + STORE_PRODUCT_PUBLIC_CACHE_TTL_MS, value });
    } else {
      storeProductPublicCache.delete(id);
    }
    return value;
  });
}

/** GET /api/stores/:slug/reviews */
export async function fetchStoreReviewsPublicDeduped(storeSlug: string): Promise<StoreApiJsonResponse> {
  const s = trimSlug(storeSlug);
  if (!s) return { status: 400, json: { ok: false } };
  const cached = storeReviewsPublicCache.get(s);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(`stores:api:reviews:${s}`, async () => {
    const inFlightCached = storeReviewsPublicCache.get(s);
    if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
      return { status: inFlightCached.value.status, json: inFlightCached.value.json };
    }
    const { res, json } = await runStoreGetWithDeadline("stores_reviews", async (signal) => {
      const r = await fetch(`/api/stores/${encodeURIComponent(s)}/reviews`, { cache: "no-store", signal });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value = { status: res.status, json };
    if (res.ok) {
      storeReviewsPublicCache.set(s, { expiresAt: Date.now() + STORE_REVIEWS_PUBLIC_CACHE_TTL_MS, value });
    } else {
      storeReviewsPublicCache.delete(s);
    }
    return value;
  });
}

export function isStoresTaxonomyClientCacheFresh(language?: string): boolean {
  const hit = storeTaxonomyPublicCache.get(storesTaxonomyPublicCacheKey(language));
  return !!hit && hit.expiresAt > Date.now();
}

/** 동기 peek — 홈 카테고리 마운트 시 TTL API 스냅샷 (seed와 별도) */
export function peekStoresTaxonomyClientCache(language?: string): StoreApiJsonResponse | null {
  const hit = storeTaxonomyPublicCache.get(storesTaxonomyPublicCacheKey(language));
  if (!hit || hit.expiresAt <= Date.now()) return null;
  return { status: hit.value.status, json: hit.value.json };
}

/**
 * 동기 peek(만료 무관) — DIPICK 업종판 첫 그림 전용. 5분이 지난 값이라도 흰 상자 대신 먼저 그리고 새로 받아 바꾼다
 * (실기 12-04 22:39 PHT 「뼈대 → 빈 화면」 · Owner 「승인, 구현」). 성공(200) 응답만 저장되므로 실패 값은 없다.
 */
export function peekStoresTaxonomyClientCacheAnyAge(language?: string): StoreApiJsonResponse | null {
  const hit = storeTaxonomyPublicCache.get(storesTaxonomyPublicCacheKey(language));
  if (!hit) return null;
  return { status: hit.value.status, json: hit.value.json };
}

/** PTR·강제 reload — 진행 중 taxonomy single-flight 끊기 */
export function forgetStoresTaxonomyFetchSingleFlight(
  language?: import("@/lib/i18n/config").AppLanguageCode
): void {
  forgetSingleFlight(storesTaxonomySingleFlightKey(language));
}

/** taxonomy Map·single-flight 만 비움 — 스냅샷 무효화는 `clearStoresTaxonomyClientCache` */
export function purgeStoresTaxonomyNetworkCache(
  language?: import("@/lib/i18n/config").AppLanguageCode
): void {
  const langsToForget = new Set<string>();
  for (const key of [...storeTaxonomyPublicCache.keys()]) {
    if (!key.startsWith("taxonomy:")) continue;
    storeTaxonomyPublicCache.delete(key);
    langsToForget.add(key.slice("taxonomy:".length));
  }
  if (language != null) {
    langsToForget.add(resolveStoresHomePrewarmLanguage(language));
  }
  for (const lang of langsToForget) {
    forgetStoresTaxonomyFetchSingleFlight(lang as import("@/lib/i18n/config").AppLanguageCode);
  }
  if (langsToForget.size === 0) {
    forgetStoresTaxonomyFetchSingleFlight(language);
  }
}

/** 어드민이 공개 taxonomy 를 바꾼 직후 등 — 다음 `fetchStoresTaxonomyDeduped` 가 네트워크를 탄다 */
export function clearStoresTaxonomyClientCache(
  language?: import("@/lib/i18n/config").AppLanguageCode
): void {
  purgeStoresTaxonomyNetworkCache(language);
  queueMicrotask(() => {
    void import("@/lib/stores/browse-taxonomy-snapshot").then((m) => m.invalidateBrowseTaxonomySnapshot());
  });
}

export type FetchStoresTaxonomyDedupedOptions = {
  /** TTL·single-flight 파티션 — 미지정 시 UI 런타임 언어 */
  language?: string;
  clientCallSource?: StoresHomeClientCallSource;
};

/** GET /api/stores/taxonomy — 5분 TTL + locale single-flight */
export async function fetchStoresTaxonomyDeduped(
  opts: FetchStoresTaxonomyDedupedOptions = {}
): Promise<StoreApiJsonResponse> {
  const lang = resolveStoresHomePrewarmLanguage(opts.language);
  const k = storesTaxonomyPublicCacheKey(lang);
  const flightKey = storesTaxonomySingleFlightKey(lang);
  const cached = storeTaxonomyPublicCache.get(k);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(flightKey, async () => {
    const inflightCached = storeTaxonomyPublicCache.get(k);
    if (inflightCached && inflightCached.expiresAt > Date.now()) {
      return { status: inflightCached.value.status, json: inflightCached.value.json };
    }
    const { storesApiAcceptLanguageHeader } = await import("@/lib/i18n/language-preference");
    const { res, json } = await runStoreGetWithDeadline("stores_taxonomy", async (signal) => {
      const r = await fetch("/api/stores/taxonomy", {
        cache: "no-store",
        signal,
        headers: {
          ...storesApiAcceptLanguageHeader(lang),
          ...storesHomeClientCallSourceHeader(opts.clientCallSource),
        },
      });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value = { status: res.status, json };
    if (res.ok && res.status === 200) {
      storeTaxonomyPublicCache.set(k, { expiresAt: Date.now() + STORE_TAXONOMY_PUBLIC_CACHE_TTL_MS, value });
    } else {
      /**
       * 실패 응답은 저장하지 않되 **지난 성공 값은 지우지 않는다** — 업종판이 만료 무관으로 먼저 그리는 값(재감사 2026-12-04).
       * 새 값만 읽는 곳(`peekStoresTaxonomyClientCache`·`isStoresTaxonomyClientCacheFresh`)은 만료 시각으로 걸러 그대로 다시 받는다.
       */
      const prev = storeTaxonomyPublicCache.get(k);
      if (prev && prev.expiresAt > Date.now()) storeTaxonomyPublicCache.set(k, { ...prev, expiresAt: 0 });
    }
    return value;
  });
}

const STORES_BROWSE_CLIENT_CACHE_TTL_MS = 30_000;
const storesBrowseClientCache = new ExpiringBoundedMap<
  string,
  { expiresAt: number; value: StoreApiJsonResponse }
>(DELIVERY_BROWSE_CACHE_MAX);
const storesBrowseLastNetworkAt = new BoundedMap<string, number>(DELIVERY_BROWSE_CACHE_MAX);

function browseQueryBypassesCache(qs: string): boolean {
  try {
    const sp = new URLSearchParams(qs.startsWith("?") ? qs.slice(1) : qs);
    return sp.get("fresh") === "1" || sp.get("bypassCache") === "1";
  } catch {
    return false;
  }
}

export type StoresBrowseClientCacheSnapshot = {
  rows: import("@/lib/stores/browse-api-types").BrowseStoreListItem[];
  source: "supabase" | "supabase_unconfigured" | null;
  discoveryShelf?: import("@/lib/stores/stores-browse-discovery-shelf").StoresBrowseDiscoveryShelfPayload | null;
};

function parseStoresBrowseClientCacheJson(json: unknown): StoresBrowseClientCacheSnapshot | null {
  const j = json as {
    ok?: boolean;
    stores?: unknown;
    meta?: { source?: string; discoveryShelf?: unknown };
  };
  const src = j?.meta?.source;
  const okSources = src === "supabase" || src === "supabase_unconfigured";
  if (!j?.ok || !Array.isArray(j.stores) || !okSources) return null;
  return {
    rows: j.stores as StoresBrowseClientCacheSnapshot["rows"],
    source: src as StoresBrowseClientCacheSnapshot["source"],
    discoveryShelf: parseStoresBrowseDiscoveryShelfPayload(j.meta?.discoveryShelf),
  };
}

function storesBrowseFlightKey(
  language: import("@/lib/i18n/config").AppLanguageCode,
  queryString: string
): string {
  const qs = queryString.trim().replace(/^\?/, "");
  return `stores:api:browse:${language}:${qs}`;
}

/** browse 마운트 직전 동기 적용 — prewarm·재진입 단일비행 캐시 */
export function peekStoresBrowseClientCache(
  queryString: string,
  opts?: { language?: import("@/lib/i18n/config").AppLanguageCode }
): StoresBrowseClientCacheSnapshot | null {
  const qs = queryString.trim().replace(/^\?/, "");
  const lang = opts?.language ?? "en";
  const flightKey = storesBrowseFlightKey(lang, qs);
  const hit = storesBrowseClientCache.get(flightKey);
  if (!hit || hit.expiresAt <= Date.now()) return null;
  return parseStoresBrowseClientCacheJson(hit.value.json);
}

/** `/stores` 업종 그리드·browse 진입 — `stores-browse-prewarm-coordinator` 경유 */
export { prewarmStoresBrowseListClient } from "@/lib/stores/stores-browse-prewarm-coordinator";

/** browse 클라이언트 TTL·min-refetch gap — PTR 직전 삭제 */
export function invalidateStoresBrowseClientCache(
  queryString: string,
  language: import("@/lib/i18n/config").AppLanguageCode = "en"
): void {
  const qs = queryString.trim().replace(/^\?/, "");
  const flightKey = storesBrowseFlightKey(language, qs);
  storesBrowseClientCache.delete(flightKey);
  storesBrowseLastNetworkAt.delete(flightKey);
  try {
    const sp = new URLSearchParams(qs);
    if (sp.get("fresh") !== "1") {
      sp.set("fresh", "1");
      const freshKey = storesBrowseFlightKey(language, sp.toString());
      storesBrowseClientCache.delete(freshKey);
      storesBrowseLastNetworkAt.delete(freshKey);
    }
  } catch {
    /* noop */
  }
}

/** PTR·강제 reload — 진행 중 browse single-flight 끊기(기본·fresh=1 키) */
export function forgetStoresBrowseFetchSingleFlight(
  queryString: string,
  language: import("@/lib/i18n/config").AppLanguageCode = "en"
): void {
  const qs = queryString.trim().replace(/^\?/, "");
  forgetSingleFlight(storesBrowseFlightKey(language, qs));
  try {
    const sp = new URLSearchParams(qs);
    sp.delete("fresh");
    sp.delete("bypassCache");
    const base = sp.toString();
    if (base) forgetSingleFlight(storesBrowseFlightKey(language, base));
    const freshSp = new URLSearchParams(base);
    freshSp.set("fresh", "1");
    forgetSingleFlight(storesBrowseFlightKey(language, freshSp.toString()));
  } catch {
    /* noop */
  }
}

/** GET /api/stores/browse?… */
export async function fetchStoresBrowseDeduped(
  queryString: string,
  opts?: {
    language?: import("@/lib/i18n/config").AppLanguageCode;
    /**
     * v4 W3 PERF-05 — 같은 키의 네트워크 응답이 이 시간 안이면 재요청하지 않고 재사용.
     * 탭 pointerdown prewarm 직후 마운트 fetch 가 같은 목록을 다시 받는 왕복 제거용(기본 0 = 항상 네트워크).
     * 관리자 정책 변경 반영 지연은 이 창(수 초)으로 한정된다.
     */
    reuseRecentNetworkMs?: number;
  }
): Promise<StoreApiJsonResponse> {
  const qs = queryString.trim().replace(/^\?/, "");
  const lang = opts?.language ?? "en";
  const flightKey = storesBrowseFlightKey(lang, qs);
  const bypass = browseQueryBypassesCache(qs);
  const reuseMs = opts?.reuseRecentNetworkMs ?? 0;
  if (!bypass && reuseMs > 0) {
    const lastAt = storesBrowseLastNetworkAt.get(flightKey);
    const hit = storesBrowseClientCache.get(flightKey);
    if (lastAt != null && hit && hit.expiresAt > Date.now() && Date.now() - lastAt <= reuseMs) {
      return { status: hit.value.status, json: hit.value.json };
    }
  }
  /**
   * Live GET always networks (single-flight). TTL/min-gap reuse would keep a stale
   * discoveryShelf after Admin policy change on the same browse query.
   * Paint still peeks `storesBrowseClientCache` for organic rows only.
   */
  return runSingleFlight(flightKey, async () => {
    const { storesApiAcceptLanguageHeader } = await import("@/lib/i18n/language-preference");
    const { res, json } = await runStoreGetWithDeadline("stores_browse", async (signal) => {
      const r = await fetch(`/api/stores/browse?${qs}`, {
        cache: "no-store",
        signal,
        headers: storesApiAcceptLanguageHeader(lang),
      });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value: StoreApiJsonResponse = { status: res.status, json };
    if (!bypass && (res.ok || res.status === 401 || res.status === 403)) {
      const storedAt = Date.now();
      storesBrowseLastNetworkAt.set(flightKey, storedAt);
      storesBrowseClientCache.set(flightKey, {
        value,
        expiresAt: storedAt + STORES_BROWSE_CLIENT_CACHE_TTL_MS,
      });
    }
    return value;
  });
}

/** GET /api/stores/home-feed… (쿼리 포함 전체 path 뒷부분, 예: `?lat=…` 또는 빈 문자열) */
export async function fetchStoresHomeFeedDeduped(
  pathAndQuery: string,
  opts: {
    signal?: AbortSignal;
    language?: import("@/lib/i18n/config").AppLanguageCode | string;
    clientCallSource?: StoresHomeClientCallSource;
  } = {}
): Promise<StoreApiJsonResponse> {
  const suffix = pathAndQuery.startsWith("?") ? pathAndQuery : pathAndQuery ? `?${pathAndQuery}` : "";
  const lang = resolveStoresHomePrewarmLanguage(opts.language);
  const flight = runSingleFlight(`stores:api:home-feed:${lang}:${suffix}`, async () => {
    const { storesApiAcceptLanguageHeader } = await import("@/lib/i18n/language-preference");
    /**
     * CUT-B — do not attach caller AbortSignal to the shared flight fetch.
     * Hub useLayoutEffect cleanup was aborting the in-flight network when feedReady
     * flipped early (public root before boot), leaving feedReady=1 with 0 rows and
     * no subsequent home-feed. Waiters still cancel via `withAbortSignal` below.
     * 공유 fetch 는 자체 마감으로만 끊는다 — 멈춘 응답이 단일 비행 키를 영구 점유하지 않게.
     */
    return runWithSharedFlightDeadline("stores_home_feed", ENTRY_SHARED_FLIGHT_DEADLINE_MS, async (signal) => {
      const res = await fetch(`/api/stores/home-feed${suffix}`, {
        cache: "no-store",
        signal,
        headers: {
          ...storesApiAcceptLanguageHeader(lang),
          ...storesHomeClientCallSourceHeader(opts.clientCallSource),
        },
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, json };
    });
  });
  return withAbortSignal(flight, opts.signal);
}

/** PTR·강제 reload — 진행 중 single-flight 끊고 새 home-feed 요청 */
export function forgetStoresHomeFeedFetchSingleFlight(
  pathAndQuery: string,
  language?: import("@/lib/i18n/config").AppLanguageCode | string
): void {
  const suffix = pathAndQuery.startsWith("?") ? pathAndQuery : pathAndQuery ? `?${pathAndQuery}` : "";
  forgetSingleFlight(`stores:api:home-feed:${resolveStoresHomePrewarmLanguage(language)}:${suffix}`);
}

/** POST/DELETE /api/stores/:slug/favorite — 변이(단일 비행 불필요), 호출부 일원화용 */
export async function fetchStoreFavoriteMutation(
  slug: string,
  method: "POST" | "DELETE"
): Promise<StoreApiJsonResponse> {
  const s = trimSlug(slug);
  if (!s) return { status: 400, json: { ok: false } };
  storePublicCache.delete(s);
  storeSummaryPublicCache.delete(s);
  storeMenusPublicCache.delete(s);
  const res = await fetch(`/api/stores/${encodeURIComponent(s)}/favorite`, {
    method,
    credentials: "include",
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

/** GET /api/me/store-orders/:orderId — 주문 상세·완료 화면·채팅 등 동시 진입 합류 */
const ME_STORE_ORDER_DETAIL_CACHE_TTL_MS = 45_000;
const meStoreOrderDetailCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_ORDER_CACHE_MAX);
const meStoreOrderEventsCache = new ExpiringBoundedMap<string, { expiresAt: number; value: StoreApiJsonResponse }>(DELIVERY_ORDER_CACHE_MAX);

function peekMeStoreOrderResponseCache(
  map: Map<string, { expiresAt: number; value: StoreApiJsonResponse }>,
  cacheKey: string
): StoreApiJsonResponse | null {
  const key = cacheKey.trim();
  if (!key) return null;
  const hit = map.get(key);
  if (!hit || hit.expiresAt <= Date.now()) {
    if (hit) map.delete(key);
    return null;
  }
  return hit.value;
}

function primeMeStoreOrderResponseCache(
  map: Map<string, { expiresAt: number; value: StoreApiJsonResponse }>,
  cacheKey: string,
  value: StoreApiJsonResponse,
  ttlMs: number
): void {
  const key = cacheKey.trim();
  if (!key || value.status < 200 || value.status >= 300) {
    if (key) map.delete(key);
    return;
  }
  const json = value.json as { ok?: boolean };
  if (json?.ok !== true) {
    map.delete(key);
    return;
  }
  map.set(key, { expiresAt: Date.now() + ttlMs, value });
}

/** 펼침 패널·리뷰 슬라이드 — 상세+이벤트 선로드 */
export function warmMeStoreOrderExpandDetail(orderId: string): void {
  const id = orderId.trim();
  if (!id) return;
  void fetchMeStoreOrderDetailDeduped(id);
  void fetchMeStoreOrderEventsDeduped(id);
}

export function peekMeStoreOrderDetailCache(orderId: string): StoreApiJsonResponse | null {
  if (!orderId.trim()) return null;
  return peekMeStoreOrderResponseCache(
    meStoreOrderDetailCache,
    scopedPrivateKey(deliveryPrivateScope(), deliveryCustomerOrderDetailCacheKey(orderId))
  );
}

export function peekMeStoreOrderEventsCache(orderId: string): StoreApiJsonResponse | null {
  if (!orderId.trim()) return null;
  return peekMeStoreOrderResponseCache(
    meStoreOrderEventsCache,
    scopedPrivateKey(deliveryPrivateScope(), deliveryCustomerOrderEventsCacheKey(orderId))
  );
}

/** PATCH/DELETE 후 목록·펼침 캐시 무효화 */
export function invalidateMeStoreOrderClientCaches(orderId: string): void {
  const id = orderId.trim();
  if (!id) return;
  const scope = deliveryPrivateScope();
  const detailKey = scopedPrivateKey(scope, deliveryCustomerOrderDetailCacheKey(id));
  const eventsKey = scopedPrivateKey(scope, deliveryCustomerOrderEventsCacheKey(id));
  meStoreOrderDetailCache.delete(detailKey);
  meStoreOrderEventsCache.delete(eventsKey);
  forgetSingleFlight(`${detailKey}:get`);
  forgetSingleFlight(`${detailKey}:get:fresh`);
  forgetSingleFlight(`${eventsKey}:get`);
  forgetSingleFlight(`${eventsKey}:get:fresh`);
}

export async function fetchMeStoreOrderDetailDeduped(
  orderId: string,
  opts?: { force?: boolean }
): Promise<StoreApiJsonResponse> {
  const id = orderId.trim();
  if (!id) return { status: 400, json: { ok: false } };
  const force = opts?.force === true;
  const scope = deliveryPrivateScope();
  const cacheKey = scopedPrivateKey(scope, deliveryCustomerOrderDetailCacheKey(id));
  if (!force) {
    const cached = peekMeStoreOrderResponseCache(meStoreOrderDetailCache, cacheKey);
    if (cached) return cached;
  }
  // force=true 시 별도 flight key로 스냅샷 bypass + ?fresh=1 요청
  const flightKey = force
    ? `${cacheKey}:get:fresh`
    : `${cacheKey}:get`;
  if (!force) {
    const inFlight = getSingleFlightPromise<StoreApiJsonResponse>(flightKey);
    if (inFlight) {
      const value = await inFlight;
      if (scope !== deliveryPrivateScope()) return deliveryPrivateScopeChangedResponse();
      primeMeStoreOrderResponseCache(
        meStoreOrderDetailCache,
        cacheKey,
        value,
        ME_STORE_ORDER_DETAIL_CACHE_TTL_MS
      );
      return value;
    }
  }
  return runSingleFlight(flightKey, async () => {
    const url = force
      ? `/api/me/store-orders/${encodeURIComponent(id)}?fresh=1`
      : `/api/me/store-orders/${encodeURIComponent(id)}`;
    const { res, json } = await runStoreGetWithDeadline("me_store_order_detail", async (signal) => {
      const r = await fetch(url, { credentials: "include", cache: "no-store", signal });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value = { status: res.status, json };
    if (scope !== deliveryPrivateScope()) return deliveryPrivateScopeChangedResponse();
    // 신선한 응답을 일반 캐시에도 반영 → 이후 non-force 호출에 재사용
    primeMeStoreOrderResponseCache(
      meStoreOrderDetailCache,
      cacheKey,
      value,
      ME_STORE_ORDER_DETAIL_CACHE_TTL_MS
    );
    return value;
  });
}

/** GET /api/me/store-orders/:orderId/events — 주문 이벤트 원장(타임라인 보강) */
export async function fetchMeStoreOrderEventsDeduped(
  orderId: string,
  opts?: { force?: boolean }
): Promise<StoreApiJsonResponse> {
  const id = orderId.trim();
  if (!id) return { status: 400, json: { ok: false } };
  const force = opts?.force === true;
  const scope = deliveryPrivateScope();
  const cacheKey = scopedPrivateKey(scope, deliveryCustomerOrderEventsCacheKey(id));
  if (!force) {
    const cached = peekMeStoreOrderResponseCache(meStoreOrderEventsCache, cacheKey);
    if (cached) return cached;
  }
  const flightKey = force
    ? `${cacheKey}:get:fresh`
    : `${cacheKey}:get`;
  if (!force) {
    const inFlight = getSingleFlightPromise<StoreApiJsonResponse>(flightKey);
    if (inFlight) {
      const value = await inFlight;
      if (scope !== deliveryPrivateScope()) return deliveryPrivateScopeChangedResponse();
      primeMeStoreOrderResponseCache(
        meStoreOrderEventsCache,
        cacheKey,
        value,
        ME_STORE_ORDER_DETAIL_CACHE_TTL_MS
      );
      return value;
    }
  }
  return runSingleFlight(flightKey, async () => {
    const url = force
      ? `/api/me/store-orders/${encodeURIComponent(id)}/events?fresh=1`
      : `/api/me/store-orders/${encodeURIComponent(id)}/events`;
    const { res, json } = await runStoreGetWithDeadline("me_store_order_events", async (signal) => {
      const r = await fetch(url, { credentials: "include", cache: "no-store", signal });
      return { res: r, json: await r.json().catch(() => ({})) };
    });
    const value = { status: res.status, json };
    if (scope !== deliveryPrivateScope()) return deliveryPrivateScopeChangedResponse();
    primeMeStoreOrderResponseCache(
      meStoreOrderEventsCache,
      cacheKey,
      value,
      ME_STORE_ORDER_DETAIL_CACHE_TTL_MS
    );
    return value;
  });
}

/** PATCH /api/me/store-orders/:orderId */
export async function patchMeStoreOrder(
  orderId: string,
  body: Record<string, unknown>
): Promise<StoreApiJsonResponse> {
  const id = orderId.trim();
  if (!id) return { status: 400, json: { ok: false } };
  const res = await fetch(`/api/me/store-orders/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  invalidateMeStoreOrderClientCaches(id);
  return { status: res.status, json };
}

/** DELETE /api/me/store-orders/:orderId — 구매자 목록에서 숨김 */
export async function deleteMeStoreOrder(orderId: string): Promise<StoreApiJsonResponse> {
  const id = orderId.trim();
  if (!id) return { status: 400, json: { ok: false } };
  const res = await fetch(`/api/me/store-orders/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  const json = await res.json().catch(() => ({}));
  invalidateMeStoreOrderClientCaches(id);
  return { status: res.status, json };
}

/** GET `/api/stores/:slug/delivery-eta` — 장바구니 배달 ETA 프리뷰(명시 호출 권장) */
export async function fetchStoreDeliveryEtaDeduped(
  slug: string,
  deliveryUserAddressId: string,
  opts?: {
    signal?: AbortSignal;
    trace?: { component?: string; reason?: string; triggeredBy?: string; pathname?: string };
    /** ETA 문구 언어 — 생략 시 앱 화면 언어 (`docs/i18n-ssot.md` §2: 서버 문구 API 는 앱 언어를 실어 보낸다) */
    language?: AppLanguageCode;
  }
): Promise<StoreApiJsonResponse> {
  const s = slug.trim();
  const id = deliveryUserAddressId.trim();
  if (!s || !id) return { status: 400, json: { ok: false } };
  const lang = opts?.language ?? getRuntimeAppLanguage();
  const qs = new URLSearchParams({ delivery_user_address_id: id }).toString();
  const scope = deliveryPrivateScope();
  const flightKey = scopedPrivateKey(scope, `stores:delivery-eta:${s}:${id}:${lang}`);
  const pathname =
    opts?.trace?.pathname ??
    (typeof window !== "undefined" ? window.location.pathname : "/api/stores/[slug]/delivery-eta");
  bindStoreDeliveryEtaAddressInvalidation();
  /** v4 W3 PERF-03 — 같은 매장·배송지 ETA 는 짧은 TTL 동안 재사용 (single-flight 와 함께) */
  const cachedEta = storeDeliveryEtaCache.get(flightKey);
  if (cachedEta && cachedEta.expiresAt > Date.now()) {
    if (opts?.signal?.aborted) return Promise.reject(abortError());
    return { status: cachedEta.value.status, json: cachedEta.value.json };
  }
  if (cachedEta) storeDeliveryEtaCache.delete(flightKey);
  const existing = getSingleFlightPromise<StoreApiJsonResponse>(flightKey);
  routesTraceClientLog({
    pathname,
    component: opts?.trace?.component ?? "fetchStoreDeliveryEtaDeduped",
    reason: opts?.trace?.reason ?? "delivery_eta_client_fetch",
    triggeredBy: opts?.trace?.triggeredBy ?? "unknown",
    duplicateKey: flightKey,
    cacheHit: Boolean(existing),
    event: existing ? "client_inflight_hit" : "client_fetch_start",
  });
  const flight = runSingleFlight(flightKey, async () => {
    const again = storeDeliveryEtaCache.get(flightKey);
    if (again && again.expiresAt > Date.now()) return again.value;
    const { res, json } = await runStoreGetWithDeadline(
      "stores_delivery_eta",
      async (signal) => {
        const { storesApiAcceptLanguageHeader } = await import("@/lib/i18n/language-preference");
        const r = await fetch(`/api/stores/${encodeURIComponent(s)}/delivery-eta?${qs}`, {
          credentials: "include",
          cache: "no-store",
          signal,
          headers: storesApiAcceptLanguageHeader(lang),
        });
        return { res: r, json: await r.json().catch(() => ({})) };
      },
      opts?.signal
    );
    const value = { status: res.status, json };
    if (scope !== deliveryPrivateScope()) return deliveryPrivateScopeChangedResponse();
    if (res.ok && (json as { ok?: boolean })?.ok === true) {
      storeDeliveryEtaCache.set(flightKey, {
        expiresAt: Date.now() + STORE_DELIVERY_ETA_CLIENT_CACHE_TTL_MS,
        value,
      });
    } else {
      storeDeliveryEtaCache.delete(flightKey);
    }
    return value;
  });
  return withAbortSignal(flight, opts?.signal);
}

let storeDeliveryEtaAddressListenerBound = false;
/** 같은 배송지 id 의 좌표 수정도 반영 — 주소 갱신 이벤트에 ETA 캐시 전체 비우기 */
function bindStoreDeliveryEtaAddressInvalidation(): void {
  if (storeDeliveryEtaAddressListenerBound || typeof window === "undefined") return;
  storeDeliveryEtaAddressListenerBound = true;
  window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, () => storeDeliveryEtaCache.clear());
}

/** 배송지 변경·주소 갱신 시 ETA 캐시 비우기 (slug 생략 = 전체) */
export function invalidateStoreDeliveryEtaClientCache(slug?: string): void {
  const s = slug?.trim();
  if (!s) {
    storeDeliveryEtaCache.clear();
    return;
  }
  const marker = `|stores:delivery-eta:${s}:`;
  for (const k of [...storeDeliveryEtaCache.keys()]) {
    if (k.includes(marker)) storeDeliveryEtaCache.delete(k);
  }
}

const storeOrderPostFlights = new Map<string, Promise<StoreApiJsonResponse>>();

/** POST /api/me/store-orders (주문 생성) — 동일 client_order_key 단일 비행 */
export async function postMeStoreOrder(body: Record<string, unknown>): Promise<StoreApiJsonResponse> {
  const keyRaw = body.client_order_key;
  const idemKey = typeof keyRaw === "string" ? keyRaw.trim() : "";

  const runPost = async (): Promise<StoreApiJsonResponse> => {
    const res = await fetch("/api/me/store-orders", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };

  if (!idemKey) return runPost();

  const flightKey = `order:${idemKey}`;
  const existing = storeOrderPostFlights.get(flightKey);
  if (existing) return existing;

  const flight = runPost();
  storeOrderPostFlights.set(flightKey, flight);
  try {
    return await flight;
  } finally {
    storeOrderPostFlights.delete(flightKey);
  }
}

/** GET /api/me/store-orders?… (목록·프리뷰) — query 전체를 키에 포함 */
export async function fetchMeStoreOrdersListDeduped(queryWithQuestionOrEmpty: string): Promise<StoreApiJsonResponse> {
  const q = queryWithQuestionOrEmpty.trim();
  const path = q.startsWith("?") ? q : q ? `?${q}` : "";
  const scope = deliveryPrivateScope();
  return runSingleFlight(scopedPrivateKey(scope, `me:store-orders:list:get:${path}`), async () => {
    const value = await runStoreGetWithDeadline("me_store_orders_list", async (signal) => {
      const res = await fetch(`/api/me/store-orders${path}`, { credentials: "include", cache: "no-store", signal });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, json };
    });
    if (scope !== deliveryPrivateScope()) return deliveryPrivateScopeChangedResponse();
    return value;
  });
}

/** GET /api/me/store-orders?hub_summary=1 — stores hub buyer card (lightweight) */
export async function fetchMeStoreOrdersHubSummaryDeduped(
  opts: { signal?: AbortSignal; force?: boolean } = {}
): Promise<StoreApiJsonResponse> {
  const cacheKey = "hub_summary=1";
  const cached = peekStoreHubSummaryCache(cacheKey);
  if (cached && !opts.force) {
    return { status: cached.status, json: cached.json };
  }
  const scope = deliveryPrivateScope();
  const flight = runSingleFlight(scopedPrivateKey(scope, "me:store-orders:hub-summary:get"), async () => {
    const inFlightCached = peekStoreHubSummaryCache(cacheKey);
    if (inFlightCached && !opts.force) {
      return { status: inFlightCached.status, json: inFlightCached.json };
    }
    markStoresHomeHubSummaryNetwork();
    const value = await runStoreGetWithDeadline("me_store_orders_hub_summary", async (signal) => {
      const res = await fetch("/api/me/store-orders?hub_summary=1", {
        credentials: "include",
        cache: "no-store",
        signal,
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, json };
    });
    // 요청 중 로그아웃·계정 전환 → 이전 계정 응답은 캐시에도 화면에도 쓰지 않는다.
    if (scope !== deliveryPrivateScope()) return deliveryPrivateScopeChangedResponse();
    primeStoreHubSummaryCache(cacheKey, value);
    return value;
  });
  return withAbortSignal(flight, opts.signal);
}

/**
 * slug 공개 GET 클라이언트 Map + in-flight — 영업시간·is_open 저장 직후 stale 방지.
 * 서버 45s 캐시는 `invalidateStorePublicCachesForSlug` 가 별도 처리.
 */
export function purgeStoreSlugPublicClientCaches(slug: string): void {
  const s = trimSlug(slug);
  if (!s) return;
  storePublicCache.delete(s);
  storeSummaryPublicCache.delete(s);
  storeMenusPublicCache.delete(s);
  storeReviewsSummaryCache.delete(s);
  storeReviewsPublicCache.delete(s);
  storeBannersPublicCache.delete(s);
  storeNoticesPublicCache.delete(s);
  invalidateStoreDeliveryEtaClientCache(s);
  forgetSingleFlight(`stores:api:summary:${s}`);
  forgetSingleFlight(`stores:api:menus:${s}`);
  forgetSingleFlight(`stores:api:public:${s}`);
  forgetSingleFlight(`stores:api:reviews-summary:${s}`);
  forgetSingleFlight(`stores:api:reviews:${s}`);
  forgetSingleFlight(`stores:api:banners:${s}`);
  forgetSingleFlight(`stores:api:notices:${s}`);
}

/**
 * RV-04 — 구매자 리뷰 작성 직후: 리뷰 목록·요약 클라이언트 캐시 전부 무효화.
 * 리뷰 작성 화면은 매장 slug 를 모르므로 매장별이 아니라 두 Map 을 비운다(항목 수 = 최근 본 매장 수).
 */
export function invalidateStoreReviewsPublicClientCaches(): void {
  for (const s of storeReviewsPublicCache.keys()) forgetSingleFlight(`stores:api:reviews:${s}`);
  for (const s of storeReviewsSummaryCache.keys()) forgetSingleFlight(`stores:api:reviews-summary:${s}`);
  storeReviewsPublicCache.clear();
  storeReviewsSummaryCache.clear();
}

export function invalidateStoreBannersPublicCache(slug: string): void {
  storeBannersPublicCache.delete(trimSlug(slug));
}

export function invalidateStoreNoticesPublicCache(slug: string): void {
  storeNoticesPublicCache.delete(trimSlug(slug));
}

/** GET /api/stores/:slug/banners — 매장 배너(공개) */
export async function fetchStoreBannersDeduped(slug: string): Promise<StoreApiJsonResponse> {
  const s = trimSlug(slug);
  if (!s) return { status: 400, json: { ok: false } };
  const cached = storeBannersPublicCache.get(s);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(`stores:api:banners:${s}`, async () => {
    const inFlightCached = storeBannersPublicCache.get(s);
    if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
      return { status: inFlightCached.value.status, json: inFlightCached.value.json };
    }
    const res = await fetch(`/api/stores/${encodeURIComponent(s)}/banners`, { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    const value = { status: res.status, json };
    if (res.ok) {
      storeBannersPublicCache.set(s, { expiresAt: Date.now() + STORE_BANNERS_PUBLIC_CACHE_TTL_MS, value });
    } else {
      storeBannersPublicCache.delete(s);
    }
    return value;
  });
}

/** GET /api/stores/:slug/notices — 매장 공지(공개, placement 포함 전체) */
export async function fetchStoreNoticesDeduped(slug: string): Promise<StoreApiJsonResponse> {
  const s = trimSlug(slug);
  if (!s) return { status: 400, json: { ok: false } };
  const cached = storeNoticesPublicCache.get(s);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: cached.value.status, json: cached.value.json };
  }
  return runSingleFlight(`stores:api:notices:${s}`, async () => {
    const inFlightCached = storeNoticesPublicCache.get(s);
    if (inFlightCached && inFlightCached.expiresAt > Date.now()) {
      return { status: inFlightCached.value.status, json: inFlightCached.value.json };
    }
    const res = await fetch(`/api/stores/${encodeURIComponent(s)}/notices`, { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    const value = { status: res.status, json };
    if (res.ok) {
      storeNoticesPublicCache.set(s, { expiresAt: Date.now() + STORE_NOTICES_PUBLIC_CACHE_TTL_MS, value });
    } else {
      storeNoticesPublicCache.delete(s);
    }
    return value;
  });
}
