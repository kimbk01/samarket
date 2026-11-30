import { describe, expect, it } from "vitest";
import { feedAdRandomSlotAt, feedAdRandomSlotCount, planFeedAdRandomSlots } from "@/lib/ads/feed-ad-random-slots";

const ads = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `ad-${String.fromCharCode(65 + i)}` }));

describe("라운지 배너 자리 배분 — 자리 중복 없음 · 공정한 무작위 (Owner 2026-11-30)", () => {
  it("자리 수 = 올림(광고 수 ÷ 3): 1~3개 → 1자리, 4~6개 → 2자리, 0개 → 없음", () => {
    expect([0, 1, 2, 3, 4, 6, 7].map((n) => feedAdRandomSlotCount(n))).toEqual([0, 1, 1, 1, 2, 2, 3]);
  });

  it("광고는 딱 한 자리에만 — 피드 자리가 아무리 많아도 다른 자리에 다시 나오지 않는다", () => {
    for (let n = 1; n <= 12; n += 1) {
      for (let k = 0; k < 40; k += 1) {
        const slots = planFeedAdRandomSlots(ads(n), `seed-${n}-${k}`, 50);
        expect(slots.length).toBe(feedAdRandomSlotCount(n));
        const flat = slots.flat().map((a) => a.id);
        expect(flat.length).toBe(n);
        expect(new Set(flat).size).toBe(n);
        for (const s of slots) expect(s.length).toBeLessThanOrEqual(3);
        // 남는 자리는 비어 있다(그리지 않음)
        expect(feedAdRandomSlotAt(ads(n), `seed-${n}-${k}`, slots.length)).toEqual([]);
      }
    }
  });

  it("광고 2개 → 1번 자리에 2개만, 2번 자리 없음 (11-30 실기 FAIL 재현)", () => {
    const pool = ads(2);
    expect(feedAdRandomSlotAt(pool, "s", 0).length).toBe(2);
    expect(feedAdRandomSlotAt(pool, "s", 1)).toEqual([]);
    expect(feedAdRandomSlotAt(pool, "s", 2)).toEqual([]);
  });

  it("광고 7개 · 1만 번 섞기 → 1번 자리 첫 칸 확률이 각 1/7(±1%)", () => {
    const pool = ads(7);
    const hits = new Map<string, number>();
    const N = 10_000;
    for (let i = 0; i < N; i += 1) {
      const first = feedAdRandomSlotAt(pool, `session-${i}`, 0)[0]!.id;
      hits.set(first, (hits.get(first) ?? 0) + 1);
    }
    for (const a of pool) expect(Math.abs((hits.get(a.id) ?? 0) / N - 1 / 7)).toBeLessThan(0.01);
  });

  it("같은 씨앗이면 같은 결과 · 입력 순서 무관", () => {
    const pool = ads(8);
    const a = planFeedAdRandomSlots(pool, "same", 6).map((s) => s.map((x) => x.id));
    const b = planFeedAdRandomSlots([...pool].reverse(), "same", 6).map((s) => s.map((x) => x.id));
    expect(b).toEqual(a);
    expect(feedAdRandomSlotAt(pool, "same", 1).map((x) => x.id)).toEqual(a[1]);
  });

  it("광고 0개 → 자리 없음", () => {
    expect(planFeedAdRandomSlots([], "x", 3)).toEqual([]);
  });
});
