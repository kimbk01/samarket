/**
 * 대시보드 집계 출처 캐시 (자동 갱신 부하 방지) — 두 층.
 *
 * 1) 서버 인스턴스 메모리 20초 (예전 그대로)
 * - 키 = 권한 범위(최고관리자 / 권한 키 정렬) + 기간(PHT 날짜) + 출처. 권한·기간이 다르면 절대 공유하지 않는다.
 * - 같은 키의 동시 요청은 진행 중인 한 번의 집계를 함께 기다린다 (같은 서버의 여러 관리자 · 여러 탭).
 * - 집계가 실패(throw)하면 메모리에서 지운다 (다음 요청이 다시 읽는다).
 *
 * 2) 서버 공유 캐시 1분 (2026-11-29 · 대시보드 자동 갱신 호출 비용 설계 B · Owner 「구현 승인」)
 * - 설계: docs/audit/supabase-request-surge-2026-11-18/admin-dashboard-autorefresh-cost-design-2026-11-29.md §3 B
 * - 운영 실측(11-29 11:15~ PHT): 켜 둔 창 2개가 1분마다 요청 → 서로 다른 서버 인스턴스가 각자 집계(108번 요청에 Supabase 6,444번).
 * - Next 데이터 캐시(인스턴스 공유). 키 = 메모리 키 + **분(UTC 분)** — 같은 분 안의 요청은 몇 개 창·몇 명이든 같은 집계를 쓴다.
 * - 서로 다른 서버가 같은 순간 빈 키를 보면 각자 1번 집계한다(공유 캐시는 그 동시 계산을 합치지 않는다).
 * - 값이 하나라도 비면(지표 `null`·처리 대기 `unavailable`) 공유하지 않는다 — 오류 결과를 1분 동안 다른 창에 퍼뜨리지 않는다.
 * - 지표 묶음은 `Map` → 항목 배열로 저장하고 꺼낼 때 되돌린다(JSON 저장이라 `Map` 은 비어 버린다).
 * - 공유 캐시를 못 쓰면(요청 밖·저장소 오류) 지금처럼 직접 집계한다.
 *
 * - 두 층 모두 키에 분이 들어가 화면 값은 늘 그 분의 집계다(값 나이 최대 1분).
 * - `fresh` (수동 새로고침) 는 두 층을 건너뛰고 새로 읽는다. 그 분의 공유 태그를 만료해, 같은 분 안에서 메모리에 값이 없는
 *   서버의 다음 요청도 새로 집계한다(메모리에 값이 있는 서버는 그 20초가 지나거나 분이 바뀌면 새로 집계).
 * - 처리 대기·지표만 캐시한다. 추세·최근 활동·공지는 자동 갱신 대상이 아니라 그대로 읽는다.
 */
import { revalidateTag, unstable_cache } from "next/cache";
import type { AdminActionQueuePermissionScope } from "@/lib/admin/admin-action-queue";
import type { AdminDashboardSources } from "@/lib/admin/metrics/build-admin-dashboard-overview";
import type { AdminDashboardPeriodRange } from "@/lib/admin/metrics/dashboard-period";

/** 자동 갱신 주기(60초)보다 짧게 — 한 관리자 화면에서 두 번 연속 같은 값이 나오지 않게 */
export const ADMIN_DASHBOARD_SOURCE_CACHE_TTL_MS = 20_000;
const MAX_ENTRIES = 300;

type Entry = { at: number; value: Promise<unknown> };
const store = new Map<string, Entry>();

export function adminDashboardScopeCacheKey(scope: AdminActionQueuePermissionScope): string {
  return scope.isSuperAdmin ? "super" : `perm:${[...scope.permissions].sort().join(",")}`;
}

function prune(now: number) {
  if (store.size <= MAX_ENTRIES) return;
  for (const [k, e] of store) if (now - e.at >= ADMIN_DASHBOARD_SOURCE_CACHE_TTL_MS) store.delete(k);
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function readThroughAdminDashboardCache<T>(
  key: string,
  load: () => Promise<T>,
  opts: { fresh?: boolean; now?: number } = {}
): Promise<T> {
  const now = opts.now ?? Date.now();
  const hit = store.get(key);
  if (!opts.fresh && hit && now - hit.at < ADMIN_DASHBOARD_SOURCE_CACHE_TTL_MS) return hit.value as Promise<T>;
  const value = load();
  store.set(key, { at: now, value });
  value.catch(() => {
    if (store.get(key)?.value === value) store.delete(key);
  });
  prune(now);
  return value;
}

/** 테스트 전용 — 캐시 비우기 */
export function clearAdminDashboardSourceCache() {
  store.clear();
}

/** 공유 캐시 보관 시간 — 키에 분이 들어가 다음 분에는 새 키를 쓴다. 지난 분 항목이 남는 시간일 뿐이다 */
export const ADMIN_DASHBOARD_SHARED_CACHE_REVALIDATE_SEC = 120;
const SHARED_KEY_VERSION = "admin-dashboard-src:v1";

/** 분 번호(UTC 분) — 같은 분 안의 요청이 같은 공유 키를 쓴다 */
export function adminDashboardSharedMinute(nowMs: number): number {
  return Math.floor(nowMs / 60_000);
}

export function adminDashboardSharedTag(minute: number): string {
  return `admin-dashboard:m${minute}`;
}

/** 공유 저장소 — 운영은 Next 데이터 캐시, 시험은 가짜(여러 서버 흉내) */
export type AdminDashboardSharedStore = {
  read: (key: string, tag: string, load: () => Promise<unknown>) => Promise<unknown>;
  expire: (tag: string) => void;
};

const nextSharedStore: AdminDashboardSharedStore = {
  read: (key, tag, load) =>
    unstable_cache(load, [SHARED_KEY_VERSION, key], {
      revalidate: ADMIN_DASHBOARD_SHARED_CACHE_REVALIDATE_SEC,
      tags: [tag],
    })(),
  expire: (tag) => revalidateTag(tag, { expire: 0 }),
};

/** 값이 비어 공유하지 않음 — 집계한 값은 그대로 이 요청에 쓴다 */
class NotShareable {
  constructor(readonly value: unknown) {}
}
/** 출처 집계 실패 — 공유 캐시 실패와 구분해 원래 오류를 그대로 던진다 */
class SourceFailed {
  constructor(readonly error: unknown) {}
}

async function readShared<T>(
  store: AdminDashboardSharedStore,
  key: string,
  tag: string,
  load: () => Promise<T>,
  codec: { encode: (v: T) => unknown; decode: (s: unknown) => T; shareable: (v: T) => boolean }
): Promise<T> {
  let computed: { value: T } | null = null;
  try {
    const stored = await store.read(key, tag, async () => {
      let v: T;
      try {
        v = await load();
      } catch (e) {
        throw new SourceFailed(e);
      }
      computed = { value: v };
      if (!codec.shareable(v)) throw new NotShareable(v);
      return codec.encode(v);
    });
    return codec.decode(stored);
  } catch (e) {
    if (e instanceof NotShareable) return e.value as T;
    if (e instanceof SourceFailed) throw e.error;
    /* 공유 캐시를 못 씀(요청 밖·저장소 오류) — 이미 집계했으면 그 값, 아니면 직접 */
    const done = computed as { value: T } | null;
    if (done) return done.value;
    return load();
  }
}

type MetricMap = Awaited<ReturnType<AdminDashboardSources["metrics"]>>;
type QueueList = Awaited<ReturnType<AdminDashboardSources["queue"]>>;

const metricsCodec = {
  encode: (m: MetricMap) => [...m.entries()],
  decode: (s: unknown) => new Map(s as Array<[string, MetricMap extends ReadonlyMap<string, infer E> ? E : never]>) as MetricMap,
  /** 권한 밖(forbidden)은 값이 없어도 정상 — 그 밖 `null` 은 집계 실패라 공유하지 않는다 */
  shareable: (m: MetricMap) => [...m.values()].every((e) => e.value !== null || e.forbidden === true),
};

const queueCodec = {
  encode: (q: QueueList) => q,
  decode: (s: unknown) => s as QueueList,
  shareable: (q: QueueList) => q.every((c) => c.status !== "unavailable"),
};

export function withAdminDashboardSourceCache(
  sources: AdminDashboardSources,
  input: {
    scope: AdminActionQueuePermissionScope;
    range: AdminDashboardPeriodRange;
    fresh?: boolean;
    /** 시험 전용 — 지금 시각(ms)·공유 저장소 */
    nowMs?: number;
    sharedStore?: AdminDashboardSharedStore;
  }
): AdminDashboardSources {
  const base = `${adminDashboardScopeCacheKey(input.scope)}|${input.range.period}|${input.range.fromDay}|${input.range.toDay}`;
  const fresh = input.fresh === true;
  const store = input.sharedStore ?? nextSharedStore;
  const minute = adminDashboardSharedMinute(input.nowMs ?? Date.now());
  const tag = adminDashboardSharedTag(minute);
  if (fresh) {
    try {
      store.expire(tag);
    } catch {
      /* 요청 밖 — 그 분이 지나면 새 키 */
    }
  }
  const shared = <T,>(key: string, load: () => Promise<T>, codec: Parameters<typeof readShared<T>>[4]) =>
    fresh ? load() : readShared(store, key, tag, load, codec);
  /**
   * 메모리 키에도 분을 넣는다 — 두 층이 겹쳐 값 나이가 1분을 넘지 않게(분 0초 공유 집계 + 59초 메모리 → 80초, 독립 재감사 2026-11-29).
   * 그래서 화면 값은 늘 「그 분」의 집계다.
   */
  const metricsKey = (key: string) => `metrics:${key}|${base}|m${minute}`;
  const queueKey = `queue|${base}|m${minute}`;
  return {
    ...sources,
    metrics: (key) =>
      readThroughAdminDashboardCache(metricsKey(key), () => shared(metricsKey(key), () => sources.metrics(key), metricsCodec), {
        fresh,
      }),
    queue: () => readThroughAdminDashboardCache(queueKey, () => shared(queueKey, () => sources.queue(), queueCodec), { fresh }),
  };
}
