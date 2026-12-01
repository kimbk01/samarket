/**
 * 「위가 먼저」 → 표마다 순서 숫자 (광고 설계 v4 §5 순서 규칙 · 결함 7-9 · Owner 「권장안대로 승인」 2026-12-01).
 *
 * 어드민은 순서를 「위가 먼저」 하나로 보인다. 숫자 방향은 저장할 때 여기서 바꾼다 — 고객 화면 정렬 코드는 바꾸지 않는다.
 *  - asc  (작은 숫자가 먼저): DIPICK `sort_order` · 인트로 `sort_order` · 내정보 배너 `priority`
 *  - desc (큰 숫자가 먼저): 팝업·당겨서 새로고침 `priority`
 *  - array: 홈 배너 (배열 순서 그대로)
 *
 * 값 정하는 법: 지금 값이 모두 있고 서로 다르면 **그 값들을 그대로 다시 나눠 준다**(정렬만 바꿈) — 같은 광고가 다른 화면·업종 목록에도
 * 있을 때(팝업은 화면마다, DIPICK 은 업종마다 따로 보임) 그 목록의 순서를 덜 흔든다. 값이 비었거나 겹치면 10 간격 새 값.
 * 순수 함수 (서버·화면·시험 공용).
 */
import type { PlacementOrderDirection } from "@/lib/admin/ads-console/placements/placement-registry";

export const PLACEMENT_ORDER_STEP = 10;

export type PlacementOrderInput = { id: string; value: number | null };

/**
 * @param topFirst 어드민이 정한 순서(위가 먼저)의 행과 지금 저장된 값
 * @returns id → 새 값 (array 방향이면 0부터 위치)
 */
export function placementOrderValues(
  topFirst: readonly PlacementOrderInput[],
  direction: PlacementOrderDirection
): Map<string, number> {
  const out = new Map<string, number>();
  const n = topFirst.length;
  if (direction === "array") {
    topFirst.forEach((r, i) => out.set(r.id, i));
    return out;
  }
  const values = topFirst.map((r) => r.value);
  const reusable =
    n > 0 &&
    values.every((v): v is number => typeof v === "number" && Number.isInteger(v)) &&
    new Set(values).size === n;
  if (reusable) {
    const sorted = (values as number[]).slice().sort((a, b) => (direction === "asc" ? a - b : b - a));
    topFirst.forEach((r, i) => out.set(r.id, sorted[i]!));
    return out;
  }
  topFirst.forEach((r, i) => {
    out.set(r.id, direction === "asc" ? (i + 1) * PLACEMENT_ORDER_STEP : (n - i) * PLACEMENT_ORDER_STEP);
  });
  return out;
}

/** 표 값 → 어드민 순서(위가 먼저). 같은 값이면 원래 순서 유지(안정 정렬). */
export function sortTopFirstByValue<T>(
  rows: readonly T[],
  valueOf: (r: T) => number | null,
  direction: Exclude<PlacementOrderDirection, "array">
): T[] {
  return rows
    .map((r, i) => ({ r, i, v: valueOf(r) }))
    .sort((a, b) => {
      const av = a.v ?? (direction === "asc" ? Number.MAX_SAFE_INTEGER : Number.MIN_SAFE_INTEGER);
      const bv = b.v ?? (direction === "asc" ? Number.MAX_SAFE_INTEGER : Number.MIN_SAFE_INTEGER);
      if (av !== bv) return direction === "asc" ? av - bv : bv - av;
      return a.i - b.i;
    })
    .map((x) => x.r);
}

/** 한 칸 위·아래로 (화면 「위로」「아래로」 버튼 · 끌기 대신) */
export function movePlacementItem<T>(rows: readonly T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return rows.slice();
  const next = rows.slice();
  const [it] = next.splice(index, 1);
  next.splice(to, 0, it!);
  return next;
}

/** 끌어서 놓기 — from 자리의 행을 to 자리로 */
export function dragPlacementItem<T>(rows: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= rows.length || to < 0 || to >= rows.length) return rows.slice();
  const next = rows.slice();
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it!);
  return next;
}

/** 순서가 바뀌었나 (저장 버튼 흐림 판정) */
export function placementOrderChanged(before: readonly { id: string }[], after: readonly { id: string }[]): boolean {
  if (before.length !== after.length) return true;
  return before.some((b, i) => b.id !== after[i]?.id);
}

/**
 * 홈 배너처럼 배열 전체 중 일부(목록에 보인 것)만 순서를 바꿀 때 — 보인 행이 있던 칸에 새 순서로 채운다.
 * 목록에 없는 행(끝난 배너 등)은 제자리에 둔다. 모르는 id 가 있으면 null.
 */
export function reorderSubsetInPlace<T>(all: readonly T[], idOf: (r: T) => string, subsetTopFirst: readonly string[]): T[] | null {
  const byId = new Map(all.map((r) => [idOf(r), r]));
  if (subsetTopFirst.some((id) => !byId.has(id)) || new Set(subsetTopFirst).size !== subsetTopFirst.length) return null;
  const wanted = new Set(subsetTopFirst);
  const queue = subsetTopFirst.map((id) => byId.get(id)!);
  let q = 0;
  return all.map((r) => (wanted.has(idOf(r)) ? queue[q++]! : r));
}
