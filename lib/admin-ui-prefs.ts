/** 관리자 셸 UI 로컬 설정 (localStorage) */

export const ADMIN_SIDEBAR_EXPANDED_KEY = "admin-sidebar-expanded";
export const ADMIN_ALARM_MUTED_KEY = "admin-alarm-muted";

/** 저장된 선택이 없을 때 사이드 메뉴를 compact(5rem/72px)로 시작하는 폭 구간 [min, maxExclusive). */
export const ADMIN_SIDEBAR_COMPACT_DEFAULT_MIN_WIDTH = 1024;
export const ADMIN_SIDEBAR_COMPACT_DEFAULT_MAX_WIDTH_EXCLUSIVE = 1280;

/**
 * 사이드 메뉴 펼침 여부 — 저장된 사용자 선택("1"/"0")이 항상 우선.
 * 선택이 없으면 1024–1279px 은 compact, 그 외(≥1280 등)는 기존 기본(펼침).
 */
export function resolveSidebarExpanded(stored: string | null, viewportWidth: number | null): boolean {
  if (stored === "0") return false;
  if (stored === "1") return true;
  if (
    viewportWidth != null &&
    viewportWidth >= ADMIN_SIDEBAR_COMPACT_DEFAULT_MIN_WIDTH &&
    viewportWidth < ADMIN_SIDEBAR_COMPACT_DEFAULT_MAX_WIDTH_EXCLUSIVE
  ) {
    return false;
  }
  return true;
}

export function readSidebarExpanded(): boolean {
  if (typeof window === "undefined") return true;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(ADMIN_SIDEBAR_EXPANDED_KEY);
  } catch {
    stored = null;
  }
  return resolveSidebarExpanded(stored, window.innerWidth);
}

export function writeSidebarExpanded(expanded: boolean): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(ADMIN_SIDEBAR_EXPANDED_KEY, expanded ? "1" : "0");
}

/**
 * 헤더 「알림음 끄기」 저장값 — 관리자 운영 소리(일반·긴급 배달 경고 모두)를 끈다 (마무리 R1 보완).
 * 판정(`admin-ops-sound-runtime`)과 재생기(`admin-sound-player`)가 재생할 때마다 이 값을 읽는다 — localStorage 는
 * 같은 브라우저의 모든 탭이 같이 보므로 담당 탭이 바뀌어도 같은 값. 화면 표시는 `subscribeAlarmMuted` 로 다른 탭 변경도 받는다.
 */
export function readAlarmMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(ADMIN_ALARM_MUTED_KEY) === "1";
  } catch {
    return false;
  }
}

const ALARM_MUTED_CHANGED_EVENT = "admin-alarm-muted-changed";

export function writeAlarmMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ADMIN_ALARM_MUTED_KEY, muted ? "1" : "0");
  } catch {
    /* 저장 실패해도 이 탭 표시만 바뀐다 */
  }
  window.dispatchEvent(new Event(ALARM_MUTED_CHANGED_EVENT));
}

/** 알람 재생 전 호출 — 음소거 시 true */
export function isAdminAlarmMuted(): boolean {
  return readAlarmMuted();
}

/** 저장값 변경 구독 — 같은 탭(직접 쓴 경우)·다른 탭(storage 이벤트) 모두 */
export function subscribeAlarmMuted(listener: (muted: boolean) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === ADMIN_ALARM_MUTED_KEY) listener(readAlarmMuted());
  };
  const onLocal = () => listener(readAlarmMuted());
  window.addEventListener("storage", onStorage);
  window.addEventListener(ALARM_MUTED_CHANGED_EVENT, onLocal);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(ALARM_MUTED_CHANGED_EVENT, onLocal);
  };
}

/**
 * 이 브라우저에서 관리자가 알림음을 한 번이라도 허용했는지 (Owner 2026-12-04 「허용했는데 새로고침하면 계속 뜬다」).
 * 크롬은 새로고침마다 첫 입력 전까지 소리를 막으므로(페이지가 영구 허용으로 바꿀 방법 없음) 이 기억이 있으면
 * 막힘 띠 대신 헤더 스피커의 작은 「막힘」 점만 보인다 — 띠는 처음 허용 전·잠긴 채 알림을 못 울렸을 때만(`AdminOpsSoundBanner`).
 * localStorage 를 못 쓰면 false — 예전처럼 띠를 보인다.
 */
export const ADMIN_SOUND_ALLOWED_ONCE_KEY = "admin-sound-allowed-once";
const SOUND_ALLOWED_ONCE_CHANGED_EVENT = "admin-sound-allowed-once-changed";

export function readSoundAllowedOnce(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(ADMIN_SOUND_ALLOWED_ONCE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeSoundAllowedOnce(): void {
  if (typeof window === "undefined") return;
  try {
    if (localStorage.getItem(ADMIN_SOUND_ALLOWED_ONCE_KEY) === "1") return;
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
  } catch {
    return;
  }
  window.dispatchEvent(new Event(SOUND_ALLOWED_ONCE_CHANGED_EVENT));
}

/** 허용 기억 변경 구독 — 같은 탭(띠·헤더)·다른 탭(storage 이벤트) 모두 */
export function subscribeSoundAllowedOnce(listener: (allowed: boolean) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === ADMIN_SOUND_ALLOWED_ONCE_KEY) listener(readSoundAllowedOnce());
  };
  const onLocal = () => listener(readSoundAllowedOnce());
  window.addEventListener("storage", onStorage);
  window.addEventListener(SOUND_ALLOWED_ONCE_CHANGED_EVENT, onLocal);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SOUND_ALLOWED_ONCE_CHANGED_EVENT, onLocal);
  };
}

/** 사이드바 섹션 펼침 기억 (감사 UX-05) — 섹션 key 별 "1"/"0". 저장 실패해도 동작은 기본값으로 */
export const ADMIN_SIDEBAR_GROUP_OPEN_KEY_PREFIX = "admin-sidebar-group-open:";

export function readSidebarGroupOpen(groupKey: string): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const v = localStorage.getItem(ADMIN_SIDEBAR_GROUP_OPEN_KEY_PREFIX + groupKey);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}

export function writeSidebarGroupOpen(groupKey: string, open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ADMIN_SIDEBAR_GROUP_OPEN_KEY_PREFIX + groupKey, open ? "1" : "0");
  } catch {
    /* 저장 불가(사파리 개인 모드 등) — 이번 세션 상태만 유지 */
  }
}

/**
 * 들어온 워크스페이스 기억 (재감사 E-8) — 탭 단위(sessionStorage). 같은 화면이 여러 워크스페이스 메뉴에 있을 때
 * 상세·편집·페이지 이동에서도 들어온 워크스페이스를 유지한다. 저장 실패 시 원래 메뉴 기준으로 동작.
 */
export const ADMIN_ENTRY_WORKSPACE_KEY = "admin-entry-workspace";

export function readAdminEntryWorkspace(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(ADMIN_ENTRY_WORKSPACE_KEY);
  } catch {
    return null;
  }
}

export function writeAdminEntryWorkspace(workspaceId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(ADMIN_ENTRY_WORKSPACE_KEY, workspaceId);
  } catch {
    /* 저장 불가 — 이번 화면 상태만 유지 */
  }
}
