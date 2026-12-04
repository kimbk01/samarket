/**
 * 잠긴 채 들어온 관리자 운영 알림을 소리 없이 놓친 건수 (Owner 2026-12-04 「허용했는데 새로고침하면 계속 뜬다」).
 *
 * 판정(`ingestAdminOpsSound`)이 「재생 시도 → 막힘」을 받으면 1 늘리고, 셸 띠(`AdminOpsSoundBanner`)는 0 보다 클 때
 * 허용 기억이 있어도 띠를 다시 보이고 탭 제목을 깜빡인다(건수가 늘 때마다 다시 깜빡임). 잠금이 풀리면 셸이 0 으로 되돌린다.
 * 다른 모듈을 import 하지 않는다(판정·화면이 같이 쓰는 작은 저장소).
 */

let missedCount = 0;
const listeners = new Set<(count: number) => void>();

function emit(): void {
  for (const l of [...listeners]) l(missedCount);
}

export function markAdminOpsSoundMissed(): void {
  missedCount += 1;
  emit();
}

export function clearAdminOpsSoundMissed(): void {
  if (missedCount === 0) return;
  missedCount = 0;
  emit();
}

export function getAdminOpsSoundMissedCount(): number {
  return missedCount;
}

export function subscribeAdminOpsSoundMissed(listener: (count: number) => void): () => void {
  listeners.add(listener);
  listener(missedCount);
  return () => {
    listeners.delete(listener);
  };
}

/** @internal vitest */
export function __resetAdminOpsSoundMissedForTests(): void {
  missedCount = 0;
  listeners.clear();
}
