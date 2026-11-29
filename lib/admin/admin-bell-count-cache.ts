/**
 * 관리자 종(action-queue counts) 짧은 캐시 — 창을 여러 개 켜도 주기 조회 집계는 같이 쓴다.
 * - 메모리 15초: 같은 서버 동시·연속 요청 합치기
 * - Next 공유 캐시 30초 버킷: 서로 다른 서버·창도 같은 권한 범위면 1몫
 * - `fresh` (실시간 신호·이 창의 처리 직후): 캐시를 비우고 새로 집계해 다시 채운다 — 새 건·처리 결과가 늦게 뜨지 않게.
 * - 실패(집계 못 한 칸이 있음)는 공유하지 않는다 — 그 요청에만 쓰고 다음 요청은 다시 집계한다.
 */
import { revalidateTag, unstable_cache } from "next/cache";
import type { AdminActionQueuePermissionScope } from "@/lib/admin/admin-action-queue";
import { adminDashboardScopeCacheKey } from "@/lib/admin/metrics/admin-dashboard-source-cache";

export const ADMIN_BELL_COUNT_CACHE_TTL_MS = 15_000;
export const ADMIN_BELL_SHARED_REVALIDATE_SEC = 30;
const SHARED_KEY_VERSION = "admin-bell-counts:v2";
const MAX_ENTRIES = 200;

type Entry = { at: number; value: Promise<unknown> };
const store = new Map<string, Entry>();

function prune(now: number) {
  if (store.size <= MAX_ENTRIES) return;
  for (const [k, e] of store) if (now - e.at >= ADMIN_BELL_COUNT_CACHE_TTL_MS) store.delete(k);
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

function bucket(nowMs: number): number {
  return Math.floor(nowMs / (ADMIN_BELL_SHARED_REVALIDATE_SEC * 1000));
}

export function adminBellCountCacheKey(scope: AdminActionQueuePermissionScope, nowMs = Date.now()): string {
  return `${adminDashboardScopeCacheKey(scope)}|b${bucket(nowMs)}`;
}

export function adminBellCountCacheTag(key: string): string {
  return `admin-bell:${key}`;
}

/** 테스트 전용 */
export function clearAdminBellCountCache() {
  store.clear();
}

/** 공유 저장소 — 운영은 Next 데이터 캐시, 시험은 가짜 */
export type AdminBellSharedStore = {
  read: (key: string, tag: string, load: () => Promise<unknown>) => Promise<unknown>;
  expire: (tag: string) => void;
};

const nextSharedStore: AdminBellSharedStore = {
  read: (key, tag, load) =>
    unstable_cache(load, [SHARED_KEY_VERSION, key], {
      revalidate: ADMIN_BELL_SHARED_REVALIDATE_SEC,
      tags: [tag],
    })(),
  expire: (tag) => revalidateTag(tag, { expire: 0 }),
};

/** 값이 실패를 담고 있어 공유하지 않음 — 집계한 값은 그대로 이 요청에 쓴다 */
class NotShareable {
  constructor(readonly value: unknown) {}
}
/** 집계 자체 실패 — 원래 오류를 그대로 던진다 */
class SourceFailed {
  constructor(readonly error: unknown) {}
}

async function readShared<T>(
  shared: AdminBellSharedStore,
  key: string,
  load: () => Promise<T>,
  shareable: (v: T) => boolean
): Promise<{ value: T; shared: boolean }> {
  let computed: { value: T } | null = null;
  try {
    const v = await shared.read(key, adminBellCountCacheTag(key), async () => {
      let r: T;
      try {
        r = await load();
      } catch (e) {
        throw new SourceFailed(e);
      }
      computed = { value: r };
      if (!shareable(r)) throw new NotShareable(r);
      return r;
    });
    return { value: v as T, shared: true };
  } catch (e) {
    if (e instanceof NotShareable) return { value: e.value as T, shared: false };
    if (e instanceof SourceFailed) throw e.error;
    /* 공유 캐시를 못 씀(요청 밖·저장소 오류) — 이미 집계했으면 그 값, 아니면 직접 */
    const done = computed as { value: T } | null;
    if (done) return { value: done.value, shared: false };
    return { value: await load(), shared: false };
  }
}

export function readThroughAdminBellCountCache<T>(
  scope: AdminActionQueuePermissionScope,
  load: () => Promise<T>,
  opts: {
    nowMs?: number;
    /** 실시간 신호·처리 직후 — 캐시를 비우고 새로 집계 */
    fresh?: boolean;
    /** false 면(실패 칸 있음) 공유·메모리에 남기지 않는다. 기본 = 항상 공유 */
    shareable?: (v: T) => boolean;
    sharedStore?: AdminBellSharedStore;
  } = {}
): Promise<T> {
  const now = opts.nowMs ?? Date.now();
  const key = adminBellCountCacheKey(scope, now);
  const shared = opts.sharedStore ?? nextSharedStore;
  const shareable = opts.shareable ?? (() => true);

  if (opts.fresh) {
    store.delete(key);
    try {
      shared.expire(adminBellCountCacheTag(key));
    } catch {
      /* 요청 밖 — 메모리만 비움 */
    }
  } else {
    const hit = store.get(key);
    if (hit && now - hit.at < ADMIN_BELL_COUNT_CACHE_TTL_MS) return hit.value as Promise<T>;
  }

  const result = readShared(shared, key, load, shareable);
  const value = result.then((r) => r.value);
  store.set(key, { at: now, value });
  result.then(
    (r) => {
      if (!r.shared && store.get(key)?.value === value) store.delete(key);
    },
    () => {
      if (store.get(key)?.value === value) store.delete(key);
    }
  );
  prune(now);
  return value;
}
