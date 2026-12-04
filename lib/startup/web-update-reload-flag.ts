/**
 * 새 배포 복귀 새로고침이 진행 중인가 — 설계 `app-resume-nav-flicker-design-2026-12-04` 1-4 (Owner 「승인, 구현」 2026-12-04).
 *
 * `location.reload()` 는 새 응답이 올 때까지 옛 문서를 남겨 둔다. 그 사이 하단 탭을 누르면 Next 이동이 나가도
 * 새로고침이 옛 주소로 다시 열려 누른 탭이 사라졌다(감사 A6). 하단 탭 커밋이 이 표시를 보면
 * 새로고침 대신 **누른 탭 주소로 문서 이동**한다(다시 열기 1번).
 *
 * 따로 둔 이유: `web-version-resume` 은 하단 탭 컨트롤러를 읽으므로, 하단 탭 커밋이 그 파일을 읽으면 서로 물린다.
 */
import { markPlannedReloadKeepCurrent } from "@/lib/lifecycle/planned-reload-keep-current";

let reloadInProgress = false;
let reloadFlagTimer: ReturnType<typeof setTimeout> | null = null;
/** 새로고침이 실제로 일어나지 않았으면(취소·실패) 이 시간 뒤 표시를 푼다 — 이후 하단 탭이 모두 문서 이동이 되지 않게 */
export const WEB_UPDATE_RELOAD_FLAG_TTL_MS = 15_000;

/** 새 배포 새로고침 직전 1번 (`web-version-resume` 기본 reload) */
export function markWebUpdateReloadInProgress(): void {
  reloadInProgress = true;
  if (reloadFlagTimer != null) clearTimeout(reloadFlagTimer);
  reloadFlagTimer = setTimeout(() => {
    reloadInProgress = false;
    reloadFlagTimer = null;
  }, WEB_UPDATE_RELOAD_FLAG_TTL_MS);
}

export function isWebUpdateReloadInProgress(): boolean {
  return reloadInProgress;
}

/**
 * 새로고침 진행 중에 누른 하단 탭 — 누른 주소로 문서 이동한다. 새 문서의 DOC_RESET 판정이 옛 복원 화면으로 돌리지 않게
 * 「누른 주소 유지」 표시를 먼저 남긴다(`planned-reload-keep-current`). 처리했으면 true.
 */
export function redirectWebUpdateReloadToTappedHref(href: string, targetPath: string): boolean {
  if (!reloadInProgress || typeof window === "undefined") return false;
  try {
    markPlannedReloadKeepCurrent(targetPath);
    /** 허브 탭 이력은 replace(`BOTTOM_NAV_HISTORY_MODE`) — 문서 이동도 같은 기준 */
    window.location.replace(href);
    return true;
  } catch {
    return false;
  }
}

/** 시험 전용 */
export function __resetWebUpdateReloadFlagForTest(): void {
  reloadInProgress = false;
  if (reloadFlagTimer != null) clearTimeout(reloadFlagTimer);
  reloadFlagTimer = null;
}
