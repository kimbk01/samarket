/**
 * 라운지 글 도착 때 화면 전환 움직임을 생략할 주소 — **가벼운 모듈**(화면 전환 훅이 앱 시작 묶음에서 가져감 · 다른 import 없음).
 *
 * 첫 화면 층(`CommunityPostEntrySeedLayer`)이 누른 순간 이미 그 글 자리를 움직임과 함께 보여 줬으면, 실제 주소 도착 때
 * 다시 움직이면 두 번 움직인다(설계 §6 15번). 예전에는 「층이 아직 떠 있나」로 판정했는데, 로딩 뼈대 없이 실제 화면이
 * 바로 오면 자식(읽기 화면)의 레이아웃 단계가 부모(화면 전환 훅)보다 먼저 돌아 층을 걷어 버려 움직임이 다시 났다.
 * 그래서 「층을 켠 대상 주소」를 따로 들고 있다가 화면 전환 훅이 그 주소 도착 때 한 번 꺼내 쓴다.
 *
 * 지우는 때: 꺼내 씀(도착) · 다른 주소로 먼저 감 · 층이 실제 화면을 못 만나고 걷힘(뒤로가기·10초·다른 이동·없는 글).
 * 실제 화면이 그려져 걷힌 경우(정상 도착)는 지우지 않는다 — 같은 커밋 안에서 훅이 꺼내 쓴다.
 */

const ARRIVAL_MAX_MS = 10_000;

let target: { path: string; at: number } | null = null;

function normalizePath(p: string | null | undefined): string {
  return (String(p ?? "").split(/[?#]/)[0] ?? "").replace(/\/+$/, "") || "/";
}

export function armCommunityPostArrivalNoMotion(href: string): void {
  target = { path: normalizePath(href), at: Date.now() };
}

export function clearCommunityPostArrivalNoMotion(): void {
  target = null;
}

/**
 * 화면 전환 훅이 주소가 바뀔 때마다 부른다. 대상 주소면 true(움직임 생략) — 어느 경우든 한 번 쓰면 지운다
 * (누른 뒤 첫 주소 변경이 대상이 아니면 사용자가 다른 곳으로 간 것).
 */
export function consumeCommunityPostArrivalNoMotion(pathname: string | null | undefined): boolean {
  const t = target;
  if (!t) return false;
  target = null;
  if (Date.now() - t.at > ARRIVAL_MAX_MS) return false;
  return normalizePath(pathname) === t.path;
}
