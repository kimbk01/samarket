/**
 * 라운지 배너 자리 배분 — 공정한 무작위 (Owner 「누구는 먼저·누구는 늦게가 아니라 랜덤 규칙으로」 승인 2026-11-30).
 * 설계: docs/audit/lounge-pawn-banner-2026-11-30/slot-contract-design.html §2
 *
 * - 한 번 섞는 시점 = 화면 세션 씨앗(`feedSessionId` — 앱을 열 때·당겨 새로고침할 때 새로 만든다).
 *   같은 씨앗 안에서는 스크롤·다음 페이지를 불러와도 같은 결과.
 * - 그 화면 광고 전부를 한 번에 고르게 섞는다(씨앗 고정 피셔-예이츠). 우선순위·등록 순서·금액은 쓰지 않는다.
 * - 섞은 줄을 앞에서부터 한 자리 최대 3개씩 준다. 한 바퀴(모든 광고 한 번씩)를 다 돌기 전에는 같은 광고가 다시 나오지 않는다.
 * - 바퀴가 끝나면 새로 섞는다. 바로 앞 광고와 같은 광고가 이어 붙지 않게, 한 자리 안에서 같은 광고가 두 번 나오지 않게 한다.
 * Math.random() 금지(같은 씨앗이면 같은 결과여야 화면이 흔들리지 않는다).
 */
import { feedAdStableHash } from "@/lib/ads/feed-ad-slot-policy";

export const FEED_AD_RANDOM_SLOT_SIZE = 3;

/** 씨앗 고정 난수 (mulberry32) — 0 이상 1 미만 */
export function feedAdSeededRandom(seed: string): () => number {
  let a = feedAdStableHash(seed) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 씨앗 고정 피셔-예이츠 — 모든 순서가 같은 확률 */
export function feedAdSeededShuffle<T>(items: readonly T[], rand: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/**
 * 자리 0..slotCount-1 의 광고 묶음. 입력 순서와 무관하게(아이디로 먼저 정렬) 씨앗만으로 정해진다.
 * @returns 자리별 광고 배열(자리마다 최대 3개, 광고가 3개 미만이면 그 수만큼)
 */
export function planFeedAdRandomSlots<T extends { id: string }>(
  pool: readonly T[],
  seed: string,
  slotCount: number,
  perSlot: number = FEED_AD_RANDOM_SLOT_SIZE
): T[][] {
  const base = [...new Map(pool.map((c) => [c.id, c])).values()].sort((a, b) => a.id.localeCompare(b.id));
  const slots: T[][] = [];
  if (base.length === 0 || slotCount <= 0) return slots;
  const size = Math.max(1, Math.min(perSlot, base.length));
  const rand = feedAdSeededRandom(`${seed}|lounge-random-slots|v1`);
  let round: T[] = [];
  let lastId: string | null = null;
  const nextRound = () => {
    const shuffled = feedAdSeededShuffle(base, rand);
    // 바퀴 이음새: 바로 앞 광고와 같은 광고로 시작하지 않게
    if (shuffled.length > 1 && shuffled[0]!.id === lastId) {
      const first = shuffled[0]!;
      shuffled[0] = shuffled[1]!;
      shuffled[1] = first;
    }
    return shuffled;
  };
  for (let s = 0; s < slotCount; s += 1) {
    const slot: T[] = [];
    const used = new Set<string>();
    const deferred: T[] = [];
    while (slot.length < size) {
      if (round.length === 0) round = nextRound();
      const cand = round.shift()!;
      if (used.has(cand.id)) {
        // 한 자리 안 중복 — 다음 자리 앞으로 미룬다
        deferred.push(cand);
        continue;
      }
      slot.push(cand);
      used.add(cand.id);
      lastId = cand.id;
    }
    if (deferred.length) round = [...deferred, ...round];
    slots.push(slot);
  }
  return slots;
}

/** 한 자리(slotOrdinal)의 광고 묶음 */
export function feedAdRandomSlotAt<T extends { id: string }>(
  pool: readonly T[],
  seed: string,
  slotOrdinal: number
): T[] {
  const ord = Math.max(0, Math.floor(slotOrdinal));
  return planFeedAdRandomSlots(pool, seed, ord + 1)[ord] ?? [];
}
