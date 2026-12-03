import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 쓰는 코드를 실행한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_DASHBOARD_SOURCE_CACHE_TTL_MS,
  clearAdminDashboardSourceCache,
  readThroughAdminDashboardCache,
  withAdminDashboardSourceCache,
} from "@/lib/admin/metrics/admin-dashboard-source-cache";
import { resolveAdminDashboardPeriod } from "@/lib/admin/metrics/dashboard-period";
import type { AdminDashboardSources } from "@/lib/admin/metrics/build-admin-dashboard-overview";

afterEach(() => clearAdminDashboardSourceCache());

const NOW = new Date("2026-10-20T09:27:00Z");

function fakeSources() {
  const metrics = vi.fn(async (key: string) => new Map([[key, { value: 1 }]]));
  const queue = vi.fn(async () => []);
  const trend = vi.fn(async () => []);
  const recent = vi.fn(async () => []);
  return { metrics, queue, trend, recent } as unknown as AdminDashboardSources & {
    metrics: typeof metrics;
    queue: typeof queue;
    trend: typeof trend;
  };
}

describe("대시보드 출처 캐시 (자동 갱신 부하 방지)", () => {
  it("같은 권한·기간·출처 = 한 번만 집계 (동시 요청·TTL 안 재요청 공유)", async () => {
    const src = fakeSources();
    const range = resolveAdminDashboardPeriod("today", NOW);
    const scope = { isSuperAdmin: true, permissions: [] };
    const a = withAdminDashboardSourceCache(src, { scope, range });
    const b = withAdminDashboardSourceCache(src, { scope, range });
    await Promise.all([a.metrics("members"), b.metrics("members"), a.queue(), b.queue()]);
    await a.metrics("members");
    expect(src.metrics).toHaveBeenCalledTimes(1);
    // 감사 3단계 DB11: 처리 대기는 이 캐시를 거치지 않는다 — 출처가 종과 같은 캐시(admin-bell-count-cache)를 읽는다
    expect(src.queue).toHaveBeenCalledTimes(2);
  });

  it("권한 범위·기간이 다르면 공유하지 않는다 (권한 키 순서는 무관)", async () => {
    const src = fakeSources();
    const today = resolveAdminDashboardPeriod("today", NOW);
    const yesterday = resolveAdminDashboardPeriod("yesterday", NOW);
    await withAdminDashboardSourceCache(src, { scope: { isSuperAdmin: true, permissions: [] }, range: today }).metrics("members");
    await withAdminDashboardSourceCache(src, { scope: { isSuperAdmin: false, permissions: ["users", "ads"] }, range: today }).metrics("members");
    await withAdminDashboardSourceCache(src, { scope: { isSuperAdmin: false, permissions: ["ads", "users"] }, range: today }).metrics("members");
    await withAdminDashboardSourceCache(src, { scope: { isSuperAdmin: false, permissions: ["ads"] }, range: today }).metrics("members");
    await withAdminDashboardSourceCache(src, { scope: { isSuperAdmin: true, permissions: [] }, range: yesterday }).metrics("members");
    expect(src.metrics).toHaveBeenCalledTimes(4);
  });

  it("수동 새로고침(fresh)은 새로 읽고 · 추세·최근 활동은 캐시하지 않는다", async () => {
    const src = fakeSources();
    const range = resolveAdminDashboardPeriod("today", NOW);
    const scope = { isSuperAdmin: true, permissions: [] };
    await withAdminDashboardSourceCache(src, { scope, range }).metrics("ads");
    await withAdminDashboardSourceCache(src, { scope, range, fresh: true }).metrics("ads");
    expect(src.metrics).toHaveBeenCalledTimes(2);
    const c = withAdminDashboardSourceCache(src, { scope, range });
    await c.trend("signup_order_daily" as never, range.trend);
    await c.trend("signup_order_daily" as never, range.trend);
    expect(src.trend).toHaveBeenCalledTimes(2);
  });

  it("실패는 캐시하지 않고 · TTL 이 지나면 다시 읽는다", async () => {
    let n = 0;
    const load = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new Error("down");
      return n;
    });
    await expect(readThroughAdminDashboardCache("k", load, { now: 0 })).rejects.toThrow("down");
    expect(await readThroughAdminDashboardCache("k", load, { now: 1 })).toBe(2);
    expect(await readThroughAdminDashboardCache("k", load, { now: 2 })).toBe(2);
    expect(await readThroughAdminDashboardCache("k", load, { now: 2 + ADMIN_DASHBOARD_SOURCE_CACHE_TTL_MS })).toBe(3);
    expect(load).toHaveBeenCalledTimes(3);
  });
});

/**
 * 2026-11-29 설계 B — 서버 공유 캐시 1분. 가짜 공유 저장소 하나를 서버 여러 대(메모리 캐시를 비운 상태)가 같이 쓴다.
 * 예전 코드(메모리 20초만)는 서버가 다르면 창마다 다시 집계했다 → 「서버 2대 = 1번」 시험이 실패한다.
 */
function fakeSharedStore() {
  const data = new Map<string, { tag: string; value: string }>();
  const expired = new Set<string>();
  const store = {
    read: vi.fn(async (key: string, tag: string, load: () => Promise<unknown>) => {
      const hit = data.get(key);
      if (hit && !expired.has(hit.tag)) return JSON.parse(hit.value);
      const v = await load();
      data.set(key, { tag, value: JSON.stringify(v) }); // 운영 저장소처럼 JSON
      expired.delete(tag);
      return JSON.parse(JSON.stringify(v));
    }),
    expire: vi.fn((tag: string) => {
      expired.add(tag);
    }),
  };
  return { store, data };
}

describe("서버 공유 캐시 1분 (설계 B)", () => {
  const range = resolveAdminDashboardPeriod("today", NOW);
  const scope = { isSuperAdmin: true, permissions: [] };
  const T = NOW.getTime();
  /** 다른 서버 = 메모리 층이 빈 상태 */
  const otherServer = () => clearAdminDashboardSourceCache();

  it("다른 서버 2대가 같은 분에 요청 → 집계 1번 · 지표 묶음(Map)이 저장·복원 뒤 같은 값", async () => {
    const src = fakeSources();
    src.metrics.mockImplementation(async () => new Map([["members.total", { value: 5 }], ["members.x", { value: null, forbidden: true }]]) as never);
    const { store } = fakeSharedStore();
    const a = await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).metrics("members");
    otherServer();
    const b = await withAdminDashboardSourceCache(src, { scope, range, nowMs: T + 30_000, sharedStore: store }).metrics("members");
    expect(src.metrics).toHaveBeenCalledTimes(1);
    expect(b).toBeInstanceOf(Map);
    expect([...b.entries()]).toEqual([...a.entries()]);
    // 처리 대기는 공유 저장소에 쓰지 않는다 (종 캐시 한 곳 · 감사 3단계 DB11)
    otherServer();
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: T + 30_000, sharedStore: store }).queue();
    expect(store.read).toHaveBeenCalledTimes(2);
  });

  it("다음 분에는 새로 집계한다", async () => {
    const src = fakeSources();
    const { store } = fakeSharedStore();
    const minuteStart = Math.floor(T / 60_000) * 60_000;
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: minuteStart + 59_000, sharedStore: store }).metrics("ads");
    otherServer();
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: minuteStart + 60_000, sharedStore: store }).metrics("ads");
    expect(src.metrics).toHaveBeenCalledTimes(2);
  });

  it("권한 범위가 다르면 공유하지 않는다", async () => {
    const src = fakeSources();
    const { store } = fakeSharedStore();
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).metrics("ads");
    otherServer();
    await withAdminDashboardSourceCache(src, { scope: { isSuperAdmin: false, permissions: ["ads"] }, range, nowMs: T, sharedStore: store }).metrics("ads");
    expect(src.metrics).toHaveBeenCalledTimes(2);
  });

  it("값이 하나라도 비면(지표 null·처리 대기 unavailable) 공유하지 않는다 · 이 요청에는 집계 값 그대로", async () => {
    const src = fakeSources();
    src.metrics.mockImplementation(async () => new Map([["ads.live", { value: null }]]) as never);
    src.queue.mockImplementation(async () => [{ key: "reports", count: null, status: "unavailable" }] as never);
    const { store, data } = fakeSharedStore();
    const m = await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).metrics("ads");
    expect(m.get("ads.live")?.value).toBeNull();
    const q = await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).queue();
    expect(q[0].status).toBe("unavailable");
    expect(data.size).toBe(0);
    otherServer();
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).metrics("ads");
    expect(src.metrics).toHaveBeenCalledTimes(2);
  });

  it("출처 집계 실패는 그대로 실패(공유 안 함) · 공유 저장소가 실패하면 직접 집계", async () => {
    const src = fakeSources();
    src.metrics.mockRejectedValueOnce(new Error("db down"));
    const { store } = fakeSharedStore();
    await expect(withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).metrics("ads")).rejects.toThrow("db down");
    otherServer();
    const broken = { read: vi.fn(async () => { throw new Error("incrementalCache missing"); }), expire: vi.fn() };
    const m = await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: broken }).metrics("ads");
    expect(m.get("ads")?.value).toBe(1);
  });

  it("수동 새로고침(fresh): 그 분 태그 만료 + 새로 집계 → 같은 분 다른 서버의 다음 요청도 새로 집계", async () => {
    const src = fakeSources();
    const { store } = fakeSharedStore();
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).metrics("ads");
    otherServer();
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store, fresh: true }).metrics("ads");
    expect(store.expire).toHaveBeenCalledTimes(1);
    expect(src.metrics).toHaveBeenCalledTimes(2);
    otherServer();
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: T, sharedStore: store }).metrics("ads");
    expect(src.metrics).toHaveBeenCalledTimes(3);
  });
});

describe("두 층 값 나이 1분 이하 (독립 재감사)", () => {
  it("같은 서버 메모리라도 분이 바뀌면 새로 집계한다(메모리 20초 안이어도)", async () => {
    const src = fakeSources();
    const range = resolveAdminDashboardPeriod("today", NOW);
    const scope = { isSuperAdmin: true, permissions: [] };
    const { store } = fakeSharedStore();
    const minuteStart = Math.floor(NOW.getTime() / 60_000) * 60_000;
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: minuteStart + 59_000, sharedStore: store }).metrics("ads");
    await withAdminDashboardSourceCache(src, { scope, range, nowMs: minuteStart + 60_500, sharedStore: store }).metrics("ads");
    expect(src.metrics).toHaveBeenCalledTimes(2);
  });
});
