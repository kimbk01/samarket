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
 * - 보완 (설계 `app-entry-reaudit-2026-12-04` 10-4 5번 · Owner 「1단계 구현」 2026-12-04): **인터넷이 있을 때** 실패했으면
 *   (보통 새 배포로 옛 조각이 사라진 경우) 다음 복귀까지 미루지 않고 지금 안전한 순간이면 바로 1번 새로고침한다 — 그 사이
 *   그 기능이 반응 없던 결함(재감사 E4). 지금 안전하지 않으면 다음 복귀로.
 * - 새로고침 전 확인 (1단계 독립 재감사 3): 조각 실패의 흔한 원인이 불안정한 망이라, 새로고침(바로·복귀 모두) 직전에
 *   DB 를 쓰지 않는 `GET /api/app/web-version` 1건이 8초 안에 성공했을 때만 한다 — 와이파이만 붙고 인터넷이 없을 때
 *   새로고침해 안드로이드 「연결 안 됨」 화면이 뜨지 않게. 브라우저가 「인터넷 없음」이면 확인 요청도 보내지 않는다.
 *   네이티브 값만으로는 막지 않는다(확인 주소를 막는 망에서 굳음 — `import-with-chunk-retry` 독립 재감사 2). 실패마다가 아니라
 *   새로고침 판정 때만 1건(빌드당 1회 새로고침 제한 그대로).
 */
import { scheduleChunkReloadOncePerBuild } from "@/lib/next/import-with-chunk-retry";
import { markPlannedReloadKeepCurrent } from "@/lib/lifecycle/planned-reload-keep-current";
import {
  isSafeMomentForWebUpdateReload,
  readLastUserInputAt,
  readSafeReloadStateNow,
  type SafeReloadInput,
} from "@/lib/startup/web-version-resume.client";
import { NETWORK_HEALTH_RECHECK_PATH, browserSignalsOffline } from "@/lib/net/network-health.client";
import { NAVIGATION_STALL_DEADLINE_MS } from "@/lib/net/navigation-stall-policy";

export type BackgroundChunkFailureDeps = {
  isOffline: () => boolean;
  /** DIBAY 에 실제로 닿는가 — 요청 1건, 상한 있음(실패해도 false 로 끝남) */
  confirmReachable: () => Promise<boolean>;
  readState: () => SafeReloadInput;
  /** 마지막 사용자 입력 시각(now 기준). 확인을 기다리는 동안 누르거나 끌었으면 새로고침하지 않는다 */
  lastInputAt: () => number | null;
  now: () => number;
  reload: () => void;
  visibility: () => DocumentVisibilityState;
  addVisibilityListener: (listener: () => void) => void;
};

async function confirmReachableDefault(): Promise<boolean> {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), NAVIGATION_STALL_DEADLINE_MS) : null;
  try {
    const res = await fetch(NETWORK_HEALTH_RECHECK_PATH, { cache: "no-store", credentials: "omit", signal: controller?.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const defaultDeps: BackgroundChunkFailureDeps = {
  isOffline: browserSignalsOffline,
  confirmReachable: confirmReachableDefault,
  readState: readSafeReloadStateNow,
  lastInputAt: readLastUserInputAt,
  now: () => Date.now(),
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
let confirming = false;
let deps: BackgroundChunkFailureDeps = defaultDeps;

function safeNow(): boolean {
  return deps.visibility() === "visible" && !deps.isOffline() && isSafeMomentForWebUpdateReload(deps.readState());
}

/** 지금 안전하면 확인 요청 1건 → 성공하고 그때도 안전하면 새로고침 1번. 판정 실패 = 하지 않음(다음 복귀에 다시) */
function tryReload(): void {
  try {
    if (!pending || confirming || !safeNow()) return;
    confirming = true;
    const startedAt = deps.now();
    void deps
      .confirmReachable()
      .then((ok) => {
        confirming = false;
        try {
          if (!ok || !pending || !safeNow()) return;
          /** 확인을 기다리는 동안 화면을 눌렀거나 끌었다 — 쓰는 중이므로 다음 복귀로(2차 재감사 A) */
          const input = deps.lastInputAt();
          if (input != null && input >= startedAt) return;
          pending = false;
          deps.reload();
        } catch {
          /* 판정 실패 = 새로고침하지 않음 */
        }
      })
      .catch(() => {
        confirming = false;
      });
  } catch {
    confirming = false;
  }
}

function onVisibilityChange(): void {
  try {
    if (deps.visibility() === "hidden") {
      wasHidden = true;
      return;
    }
    if (!wasHidden) return;
    wasHidden = false;
    tryReload();
  } catch {
    /* 판정 실패 = 새로고침하지 않음 */
  }
}

/**
 * 전역 처리 안 된 거부의 조각 실패 1건 — 인터넷이 있고 지금 안전하면 확인 뒤 바로 새로고침 1번,
 * 아니면 표시만 하고 다음 숨김→복귀 때 안전하면 확인 뒤 새로고침 1번.
 */
export function noteBackgroundChunkLoadFailure(): void {
  if (typeof document === "undefined") return;
  pending = true;
  if (!listening) {
    listening = true;
    wasHidden = deps.visibility() === "hidden";
    deps.addVisibilityListener(onVisibilityChange);
  }
  tryReload();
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
  confirming = false;
  deps = { ...defaultDeps, ...next };
}
