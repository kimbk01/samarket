/**
 * 피드 배너 자리 배분(정보공유·마켓 공통 — 광고 어드민 통합 설계 §6 · 2026-12-01) — 공정한 무작위 (Owner 「누구는 먼저·누구는 늦게가 아니라 랜덤 규칙으로」 승인 2026-11-30).
 * 설계: docs/audit/lounge-pawn-banner-2026-11-30/slot-contract-design.html §2
 *
 * - 한 번 섞는 시점 = 화면 세션 씨앗(`feedSessionId` — 앱을 열 때·당겨 새로고침할 때 새로 만든다).
 *   같은 씨앗 안에서는 스크롤·다음 페이지를 불러와도 같은 결과.
 * - 그 화면 광고 전부를 한 번에 고르게 섞는다(씨앗 고정 피셔-예이츠). 우선순위·등록 순서·금액은 쓰지 않는다.
 * - 섞은 줄을 앞에서부터 한 자리 최대 3개씩 나눈다. 자리 수 = 올림(광고 수 ÷ 3) — 광고 3개까지는 배너 자리 1곳,
 *   4~6개는 2곳 … (Owner 「배너는 자리 중복이 안 된다」 2026-11-30). 같은 광고가 두 자리에 나오지 않고, 남는 자리는 그리지 않는다.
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
  if (base.length === 0 || slotCount <= 0) return [];
  const size = Math.max(1, perSlot);
  const shuffled = feedAdSeededShuffle(base, feedAdSeededRandom(`${seed}|lounge-random-slots|v2`));
  const slots: T[][] = [];
  for (let s = 0; s < slotCount && s * size < shuffled.length; s += 1) {
    slots.push(shuffled.slice(s * size, (s + 1) * size));
  }
  return slots;
}

/** 이 화면에 그릴 배너 자리 수 = 올림(광고 수 ÷ 3) */
export function feedAdRandomSlotCount(poolSize: number, perSlot: number = FEED_AD_RANDOM_SLOT_SIZE): number {
  return poolSize > 0 ? Math.ceil(poolSize / Math.max(1, perSlot)) : 0;
}

/**
 * 섞는 씨앗 — 화면 열쇠(없으면 위치·카테고리·주제) + 화면 세션. 정보공유·마켓 화면과 서버 비풀 경로가 같은 값을 쓴다.
 */
export function feedAdRandomSlotSeed(input: {
  surfaceKey?: string | null;
  placement?: string | null;
  categoryId?: string | null;
  topicSlug?: string | null;
  feedSessionId?: string | null;
}): string {
  const surface =
    String(input.surfaceKey ?? "").trim() ||
    [
      String(input.placement ?? "").trim(),
      String(input.categoryId ?? "").trim(),
      String(input.topicSlug ?? "").trim().toLowerCase(),
    ]
      .filter(Boolean)
      .join(":");
  return `${surface}|${String(input.feedSessionId ?? "").trim()}`;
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
