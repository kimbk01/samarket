/**
 * 모임 홈 마지막 카테고리 기억 — 라운지 머리글 5판 (Owner 「5판대로 구현」 2026-11-28):
 * 라운지 세 메뉴는 다시 들어오면 마지막으로 보던 3단 탭으로 (정보 공유 = 주제, 마켓 = 목록 주소, 모임 = 카테고리).
 * 탭 세션 저장소 — 정보 공유(`community_hub_state_v1`)·마켓(거래 목록 주소)과 같은 수명.
 */
export const MOIM_HOME_CATEGORY_KEY = "moim_home_category_v1";

export function peekMoimHomeCategory(): string | null {
  try {
    const v = globalThis.sessionStorage?.getItem(MOIM_HOME_CATEGORY_KEY)?.trim() ?? "";
    return v || null;
  } catch {
    return null;
  }
}

export function rememberMoimHomeCategory(id: string | null): void {
  try {
    if (id) globalThis.sessionStorage?.setItem(MOIM_HOME_CATEGORY_KEY, id);
    else globalThis.sessionStorage?.removeItem(MOIM_HOME_CATEGORY_KEY);
  } catch {
    /* ignore */
  }
}
