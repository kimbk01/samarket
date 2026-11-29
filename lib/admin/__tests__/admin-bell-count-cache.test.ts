import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_BELL_COUNT_CACHE_TTL_MS,
  clearAdminBellCountCache,
  readThroughAdminBellCountCache,
  type AdminBellSharedStore,
} from "@/lib/admin/admin-bell-count-cache";

const scope = { isSuperAdmin: true as const, permissions: [] as never[] };

/** 여러 서버가 같이 쓰는 공유 저장소 흉내 (태그 만료 포함) */
function fakeShared(): AdminBellSharedStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const tagOf = new Map<string, string>();
  return {
    data,
    async read(key, tag, load) {
      if (data.has(key)) return data.get(key);
      const v = await load();
      data.set(key, v);
      tagOf.set(key, tag);
      return v;
    },
    expire(tag) {
      for (const [k, t] of tagOf) if (t === tag) data.delete(k);
    },
  };
}

type Counts = { total: number; ok: boolean };
const shareable = (c: Counts) => c.ok;

describe("admin-bell-count-cache", () => {
  it("같은 권한 범위 · TTL 안 = 집계 1번", async () => {
    clearAdminBellCountCache();
    const sharedStore = fakeShared();
    const load = vi.fn(async () => ({ total: 1, ok: true }));
    const a = await readThroughAdminBellCountCache(scope, load, { nowMs: 1_000, sharedStore, shareable });
    const b = await readThroughAdminBellCountCache(scope, load, {
      nowMs: 1_000 + ADMIN_BELL_COUNT_CACHE_TTL_MS - 1,
      sharedStore,
      shareable,
    });
    expect(a).toEqual({ total: 1, ok: true });
    expect(b).toEqual({ total: 1, ok: true });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("권한 범위가 다르면 공유하지 않는다", async () => {
    clearAdminBellCountCache();
    const sharedStore = fakeShared();
    const load = vi.fn(async () => ({ total: 2, ok: true }));
    await readThroughAdminBellCountCache(scope, load, { nowMs: 5_000, sharedStore, shareable });
    await readThroughAdminBellCountCache({ isSuperAdmin: false, permissions: ["users"] as never[] }, load, {
      nowMs: 5_000,
      sharedStore,
      shareable,
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("fresh(실시간 신호) = 캐시된 옛 숫자 대신 새 집계 · 다음 주기 조회도 새 숫자", async () => {
    clearAdminBellCountCache();
    const sharedStore = fakeShared();
    let total = 1;
    const load = vi.fn(async () => ({ total, ok: true }));
    expect((await readThroughAdminBellCountCache(scope, load, { nowMs: 1_000, sharedStore, shareable })).total).toBe(1);
    total = 2; // 새 충전 요청이 들어옴
    expect((await readThroughAdminBellCountCache(scope, load, { nowMs: 2_000, sharedStore, shareable })).total).toBe(1);
    expect(
      (await readThroughAdminBellCountCache(scope, load, { nowMs: 3_000, sharedStore, shareable, fresh: true })).total
    ).toBe(2);
    // 다른 서버(메모리 비어 있음)도 공유 저장소에서 새 숫자를 받는다
    clearAdminBellCountCache();
    expect((await readThroughAdminBellCountCache(scope, load, { nowMs: 4_000, sharedStore, shareable })).total).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("실패 칸이 있는 집계는 공유·메모리에 남기지 않는다", async () => {
    clearAdminBellCountCache();
    const sharedStore = fakeShared();
    let ok = false;
    const load = vi.fn(async () => ({ total: 0, ok }));
    expect((await readThroughAdminBellCountCache(scope, load, { nowMs: 1_000, sharedStore, shareable })).ok).toBe(false);
    expect(sharedStore.data.size).toBe(0);
    ok = true;
    expect((await readThroughAdminBellCountCache(scope, load, { nowMs: 2_000, sharedStore, shareable })).ok).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("집계 자체가 실패하면 오류를 그대로 · 다음 요청은 다시 집계", async () => {
    clearAdminBellCountCache();
    const sharedStore = fakeShared();
    const load = vi
      .fn<() => Promise<Counts>>()
      .mockRejectedValueOnce(new Error("db_down"))
      .mockResolvedValueOnce({ total: 3, ok: true });
    await expect(readThroughAdminBellCountCache(scope, load, { nowMs: 1_000, sharedStore, shareable })).rejects.toThrow(
      "db_down"
    );
    await new Promise((r) => setTimeout(r, 0));
    expect((await readThroughAdminBellCountCache(scope, load, { nowMs: 2_000, sharedStore, shareable })).total).toBe(3);
  });
});
