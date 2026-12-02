/**
 * 관리자 화면 집계용 짧은 공용 캐시 (감사 C-1 · DIPICK 최종 2026-12-02).
 * 관리자 종 숫자 캐시(`admin-bell-count-cache.ts`)와 같은 방식:
 * - 메모리 TTL: 같은 서버 동시·연속 요청 합치기
 * - Next 공유 캐시(revalidate 초): 서로 다른 서버·창도 같은 키면 1몫
 * - 실패(shareable=false)는 공유·메모리에 남기지 않는다 — 그 요청에만 쓰고 다음 요청은 다시 집계.
 * 관리자 개인 값이 없는 집계(전 매장 대시보드·점검)에만 쓴다.
 */
import { unstable_cache } from "next/cache";

const MAX_ENTRIES = 200;

type Entry = { at: number; value: Promise<unknown> };
const store = new Map<string, Entry>();

export type AdminShortSharedStore = {
  read: (key: string, load: () => Promise<unknown>, revalidateSec: number) => Promise<unknown>;
};

const nextSharedStore: AdminShortSharedStore = {
  read: (key, load, revalidateSec) =>
    unstable_cache(load, ["admin-short-shared:v1", key], { revalidate: revalidateSec })(),
};

class NotShareable {
  constructor(readonly value: unknown) {}
}
class SourceFailed {
  constructor(readonly error: unknown) {}
}

function prune(now: number, ttlMs: number) {
  for (const [k, e] of store) if (now - e.at >= ttlMs) store.delete(k);
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

/** 테스트 전용 */
export function clearAdminShortSharedCache() {
  store.clear();
}

export function readThroughAdminShortSharedCache<T>(
  key: string,
  load: () => Promise<T>,
  opts: {
    ttlMs: number;
    revalidateSec: number;
    shareable?: (v: T) => boolean;
    nowMs?: number;
    sharedStore?: AdminShortSharedStore;
  }
): Promise<T> {
  const now = opts.nowMs ?? Date.now();
  const shareable = opts.shareable ?? (() => true);
  const shared = opts.sharedStore ?? nextSharedStore;
  const bucketKey = `${key}|b${Math.floor(now / (opts.revalidateSec * 1000))}`;

  const hit = store.get(bucketKey);
  if (hit && now - hit.at < opts.ttlMs) return hit.value as Promise<T>;

  let computed: { value: T } | null = null;
  const result: Promise<{ value: T; shared: boolean }> = (async () => {
    try {
      const v = await shared.read(
        bucketKey,
        async () => {
          let r: T;
          try {
            r = await load();
          } catch (e) {
            throw new SourceFailed(e);
          }
          computed = { value: r };
          if (!shareable(r)) throw new NotShareable(r);
          return r;
        },
        opts.revalidateSec
      );
      return { value: v as T, shared: true };
    } catch (e) {
      if (e instanceof NotShareable) return { value: e.value as T, shared: false };
      if (e instanceof SourceFailed) throw e.error;
      const done = computed as { value: T } | null;
      if (done) return { value: done.value, shared: false };
      const v = await load();
      return { value: v, shared: shareable(v) };
    }
  })();

  const value = result.then((r) => r.value);
  store.set(bucketKey, { at: now, value });
  result.then(
    (r) => {
      if (!r.shared && store.get(bucketKey)?.value === value) store.delete(bucketKey);
    },
    () => {
      if (store.get(bucketKey)?.value === value) store.delete(bucketKey);
    }
  );
  prune(now, opts.ttlMs);
  return value;
}
