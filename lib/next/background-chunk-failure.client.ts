/**
 * 화면 밖(처리 안 된 거부로 온) 조각 실패 — 지금 새로고침하지 않는다.
 * 설계 `app-entry-reaudit-2026-12-04` 설계 2 · #867 보완 (Owner 「권장안으로 진행」 2026-12-04).
 *
 * 문제(실기 2026-12-04 11:33~11:35 Xiaomi 104 · 운영 DB `chunk_reload` 11:35:27):
 * 하단 탭 미리받기 같은 화면에 필요 없는 조각이 인터넷 없을 때 실패 → 전역 처리기가 「조각 실패 = 전체 새로고침」 →
 * #867 이 그 새로고침을 연결 복귀 순간으로 미뤄, 끊긴 동안 멀쩡하던 화면이 연결이 돌아오는 순간 통째로 다시 열렸다.
 *
 * 확인(운영 Turbopack 런타임 `loadChunkCached`): 한 번 실패한 조각은 같은 문서에서 다시 받지 않는다(실패 결과를 그대로 돌려줌).
 * 그래서 그 기능은 문서를 새로 열기 전까지 못 쓴다 → 「안 함」이 아니라 **사용자가 보고 있지 않던 뒤의 복귀 순간**에
 * 안전할 때만(허브 목록 화면·통화·입력·모달·이동 없음 — 새 배포 새로고침과 같은 판정) 1번 새로고침한다.
 *
 * - 처리 안 된 거부 = 화면은 이미 그려져 있음. 화면이 깨진 경우(루트·최상위 오류 화면)는 #867 그대로(`scheduleChunkReloadOncePerBuild`).
 * - 인터넷 없음이면 그 복귀에서는 하지 않고 다음 복귀에서 다시 본다. 안전하지 않아도 다음 복귀로 미룬다.
 * - 빌드당 1회 제한은 `scheduleChunkReloadOncePerBuild` 가 그대로 지킨다. 통화 경계(`importWithChunkRetry`)는 무변경.
 * - 요청 0건(새로고침 자체 제외).
 */
import { scheduleChunkReloadOncePerBuild } from "@/lib/next/import-with-chunk-retry";
import { markPlannedReloadKeepCurrent } from "@/lib/lifecycle/planned-reload-keep-current";
import { isSafeMomentForWebUpdateReload, readSafeReloadStateNow, type SafeReloadInput } from "@/lib/startup/web-version-resume.client";

export type BackgroundChunkFailureDeps = {
  isOffline: () => boolean;
  readState: () => SafeReloadInput;
  reload: () => void;
  visibility: () => DocumentVisibilityState;
  addVisibilityListener: (listener: () => void) => void;
};

const defaultDeps: BackgroundChunkFailureDeps = {
  isOffline: () => typeof navigator !== "undefined" && navigator.onLine === false,
  readState: readSafeReloadStateNow,
  reload: () => {
    // 앱 홈 `/` 에서 새로고침해도 옛 복원 기록 화면으로 가지 않게 (planned-reload-keep-current · 재감사 2026-12-04)
    markPlannedReloadKeepCurrent(window.location.pathname);
    scheduleChunkReloadOncePerBuild();
  },
  visibility: () => document.visibilityState,
  addVisibilityListener: (listener) => document.addEventListener("visibilitychange", listener),
};

let pending = false;
let listening = false;
let wasHidden = false;
let deps: BackgroundChunkFailureDeps = defaultDeps;

function onVisibilityChange(): void {
  try {
    if (deps.visibility() === "hidden") {
      wasHidden = true;
      return;
    }
    if (!wasHidden) return;
    wasHidden = false;
    if (!pending) return;
    if (deps.isOffline()) return;
    if (!isSafeMomentForWebUpdateReload(deps.readState())) return;
    pending = false;
    deps.reload();
  } catch {
    /* 판정 실패 = 새로고침하지 않음 */
  }
}

/** 전역 처리 안 된 거부의 조각 실패 1건 — 지금은 표시만, 다음 숨김→복귀 때 안전하면 새로고침 1번 */
export function noteBackgroundChunkLoadFailure(): void {
  if (typeof document === "undefined") return;
  pending = true;
  if (listening) return;
  listening = true;
  wasHidden = deps.visibility() === "hidden";
  deps.addVisibilityListener(onVisibilityChange);
}

/** 읽기만 — 시험·진단 */
export function isBackgroundChunkReloadPending(): boolean {
  return pending;
}

/** 시험 전용 */
export function __resetBackgroundChunkFailureForTest(next?: Partial<BackgroundChunkFailureDeps>): void {
  pending = false;
  listening = false;
  wasHidden = false;
  deps = { ...defaultDeps, ...next };
}
