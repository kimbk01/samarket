/**
 * 계획된 새로고침(새 배포 복귀 새로고침·화면 밖 조각 실패 새로고침) 뒤에는 보던 화면을 그대로 둔다.
 * 설계 `app-entry-reaudit-2026-12-04` 9절 · 독립 재감사 결함 (Owner 「승인, 구현」 2026-12-04).
 *
 * 문제: 앱 홈 `/` 은 복원 기록을 남기지 않아 기록이 마지막 다른 화면(예: 글·채팅방, 최대 7일)을 가리킨다.
 * 같은 실행(epoch) 안에서 `/` 문서를 새로고침하면 DOC_RESET 판정이 「렌더러 복구」로 보고 그 옛 화면으로 복원했다.
 * → 계획된 새로고침 직전에 「지금 주소 유지」 표시를 남기고, 다음 문서의 DOC_RESET 판정이 1번 읽고 지운다.
 *
 * - 30초 안에 같은 주소로 열린 문서에만 적용(새로고침이 일어나지 않았을 때 남은 표시가 나중 복구에 끼지 않게).
 * - 통화 경로 판정은 바꾸지 않는다(호출처 `docResetKeepsCurrentDocument` 가 통화 경로를 먼저 뺀다).
 */
const KEY = "dibay:planned-reload-keep-current:v1";
export const PLANNED_RELOAD_KEEP_MAX_AGE_MS = 30_000;

function normalize(path: string): string {
  return path.replace(/\/+$/, "") || "/";
}

/** 계획된 새로고침 직전 1번 */
export function markPlannedReloadKeepCurrent(path: string, now: number = Date.now()): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ path: normalize(path), at: now }));
  } catch {
    /* 저장 실패 = 기존 동작 */
  }
}

/** DOC_RESET 판정에서 1번 — 읽으면 지운다. 같은 주소·30초 안이면 true */
export function consumePlannedReloadKeepCurrent(path: string, now: number = Date.now()): boolean {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw == null) return false;
    window.sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof v?.path !== "string" || typeof v?.at !== "number") return false;
    if (now - v.at < 0 || now - v.at > PLANNED_RELOAD_KEEP_MAX_AGE_MS) return false;
    return v.path === normalize(path);
  } catch {
    return false;
  }
}
