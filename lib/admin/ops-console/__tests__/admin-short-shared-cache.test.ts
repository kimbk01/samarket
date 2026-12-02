import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAdminShortSharedCache,
  readThroughAdminShortSharedCache,
  type AdminShortSharedStore,
} from "@/lib/admin/ops-console/admin-short-shared-cache";

/** 공유 저장소 가짜 — 키별로 처음 load 결과를 보관(throw 하면 보관 안 함) */
function fakeShared(): AdminShortSharedStore & { keys: Set<string> } {
  const saved = new Map<string, unknown>();
  return {
    keys: new Set(),
    async read(key, load) {
      if (saved.has(key)) return saved.get(key);
      const v = await load();
      saved.set(key, v);
      this.keys.add(key);
      return v;
    },
  };
}

describe("DIPICK 최종 감사 C-1 — 상황판 요약 짧은 공용 캐시", () => {
  beforeEach(() => clearAdminShortSharedCache());

  it("같은 시간 칸의 연속 요청은 집계 1번", async () => {
    const shared = fakeShared();
    const load = vi.fn(async () => ({ ok: true }));
    const opts = { ttlMs: 10_000, revalidateSec: 15, nowMs: 1_500_000, sharedStore: shared };
    await readThroughAdminShortSharedCache("k", load, opts);
    await readThroughAdminShortSharedCache("k", load, { ...opts, nowMs: 1_505_000 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("실패 값(shareable=false)은 공유·메모리에 남기지 않는다 — 다음 요청은 다시 집계", async () => {
    const shared = fakeShared();
    const load = vi.fn(async () => ({ ok: false }));
    const opts = {
      ttlMs: 10_000,
      revalidateSec: 15,
      nowMs: 2_000_000,
      sharedStore: shared,
      shareable: (v: { ok: boolean }) => v.ok,
    };
    const first = await readThroughAdminShortSharedCache("k", load, opts);
    expect(first).toEqual({ ok: false });
    await Promise.resolve();
    await readThroughAdminShortSharedCache("k", load, opts);
    expect(load).toHaveBeenCalledTimes(2);
    expect(shared.keys.size).toBe(0);
  });

  it("집계 오류는 그대로 던진다", async () => {
    const shared = fakeShared();
    await expect(
      readThroughAdminShortSharedCache(
        "k",
        async () => {
          throw new Error("boom");
        },
        { ttlMs: 10_000, revalidateSec: 15, nowMs: 3_000_000, sharedStore: shared }
      )
    ).rejects.toThrow("boom");
  });
});
