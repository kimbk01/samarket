/**
 * Next 화면 이동 시작 기록 — `instrumentation-client.ts` 의 공식 훅 `onRouterTransitionStart` 가 부른다.
 * 설계 `app-resume-nav-flicker-design-2026-12-04` 1-1·1-3 재감사 보완 (Owner 「승인, 구현」 2026-12-04).
 *
 * 이동이 시작됐는데 주소가 아직 안 바뀌었으면 = 그 이동이 데이터를 기다리는 중이다. 그때 같은 경로 전체 미리받기를 끊으면
 * 그 이동의 칸이 빈 값을 받아 화면이 멈춘다. 그래서 끊기 전에 이 기록을 본다. 의존성 없음(첫 화면 실행 시간 0에 가깝게).
 */
const PENDING_MAX_MS = 60_000;

let last: { path: string; at: number } | null = null;

function norm(path: string): string {
  if (path.length > 1 && path.endsWith("/")) return path.replace(/\/+$/, "") || "/";
  return path || "/";
}

function currentPath(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return norm(window.location.pathname);
  } catch {
    return null;
  }
}

export function noteRouterTransitionStart(url: string): void {
  if (typeof window === "undefined") return;
  try {
    last = { path: norm(new URL(url, window.location.href).pathname), at: Date.now() };
  } catch {
    last = null;
  }
}

function pendingPath(): string | null {
  if (!last) return null;
  if (Date.now() - last.at > PENDING_MAX_MS) return null;
  const here = currentPath();
  if (here == null || here === last.path) return null;
  return last.path;
}

/** 시작했지만 아직 화면(주소)에 반영되지 않은 이동이 있나 */
export function hasPendingRouterTransition(): boolean {
  return pendingPath() != null;
}

/** 그 이동의 목적지가 이 경로인가 */
export function isRouterTransitionPendingTo(path: string): boolean {
  const p = pendingPath();
  return p != null && p === norm(path);
}

/** 시험 전용 */
export function __resetRouterTransitionTrackerForTest(): void {
  last = null;
}
