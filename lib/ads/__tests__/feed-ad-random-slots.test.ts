import { describe, expect, it } from "vitest";
import { feedAdRandomSlotAt, planFeedAdRandomSlots } from "@/lib/ads/feed-ad-random-slots";

const ads = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `ad-${String.fromCharCode(65 + i)}` }));

describe("라운지 배너 자리 배분 — 공정한 무작위 (설계 §2)", () => {
  it("한 바퀴 안에서는 모든 광고가 정확히 한 번씩 (겹침 0)", () => {
    for (let n = 1; n <= 12; n += 1) {
      for (let k = 0; k < 40; k += 1) {
        const slots = planFeedAdRandomSlots(ads(n), `seed-${n}-${k}`, Math.ceil(n / 3) + 3);
        const flat = slots.flat().map((a) => a.id);
        const firstRound = flat.slice(0, n);
        expect(new Set(firstRound).size).toBe(n);
        // 자리 안 중복 없음 · 자리 크기 = min(3, n)
        for (const s of slots) {
          expect(new Set(s.map((a) => a.id)).size).toBe(s.length);
          expect(s.length).toBe(Math.min(3, n));
        }
      }
    }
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

  it("어느 자리든 광고별 노출 몫이 고르다 (7개 · 2천 세션 · 자리 0~4)", () => {
    const pool = ads(7);
    const count = new Map<string, number>();
    let total = 0;
    for (let i = 0; i < 2000; i += 1) {
      for (const s of planFeedAdRandomSlots(pool, `s-${i}`, 5)) for (const a of s) {
        count.set(a.id, (count.get(a.id) ?? 0) + 1);
        total += 1;
      }
    }
    for (const a of pool) expect(Math.abs((count.get(a.id) ?? 0) / total - 1 / 7)).toBeLessThan(0.01);
  });

  it("같은 씨앗이면 같은 결과(스크롤·다음 페이지에도 흔들리지 않음) · 입력 순서 무관", () => {
    const pool = ads(8);
    const a = planFeedAdRandomSlots(pool, "same", 6).map((s) => s.map((x) => x.id));
    const b = planFeedAdRandomSlots([...pool].reverse(), "same", 6).map((s) => s.map((x) => x.id));
    expect(b).toEqual(a);
    expect(feedAdRandomSlotAt(pool, "same", 3).map((x) => x.id)).toEqual(a[3]);
  });

  it("바퀴 이음새: 바로 앞 광고와 같은 광고로 이어 붙지 않음", () => {
    for (let k = 0; k < 300; k += 1) {
      const flat = planFeedAdRandomSlots(ads(4), `seam-${k}`, 6).flat().map((a) => a.id);
      for (let i = 1; i < flat.length; i += 1) expect(flat[i]).not.toBe(flat[i - 1]);
    }
  });

  it("광고 0개 → 자리 없음", () => {
    expect(planFeedAdRandomSlots([], "x", 3)).toEqual([]);
  });
});
