/**
 * C3 — 복귀 시 웹 버전 확인 · 안전한 순간에만 1회 새로고침
 * (docs/audit/app-entry-resume-stabilization-plan-2026-11-08.md §4 C3 · R2).
 *
 * 배경: 운영 배포가 잦아(12-03 하루 52회) 켜 둔 앱이 이전 배포 코드를 계속 실행한다. Skew Protection 은 꺼져 있어
 * (하드락 H3-1) 새 배포 뒤 첫 화면 이동은 Next 가 빌드 번호 불일치로 문서 전체를 다시 연다(누른 순간 깜빡임·수 초).
 *
 * 계약:
 * - 1분 이상 백그라운드에 있다가 돌아온 순간에만 확인한다. 확인 간격 ≥1분. 요청 1건(no-store, DB 0).
 *   2026-12-04 30분 → 1분 (설계 `app-entry-reaudit-2026-12-04` 9절 · Owner 「승인, 구현」): 10분·25분 떠났다 돌아와 첫 메뉴를
 *   누를 때 문서가 다시 열리던 결함(시험폰 12:38·13:08) — 새로고침을 「누를 때」에서 「돌아온 순간(누르기 전)」으로 앞당긴다.
 * - 새 배포가 있고 **안전한 순간**일 때만 새로고침 1회. 안전하지 않으면 아무것도 하지 않고 다음 복귀에서 다시 본다.
 *   안전 = 허브 목록 화면(하단 탭 첫 화면) · 내 통화 없음(readOwnLiveCall, 읽기만) · 입력 중 아님 · 열린 모달 없음 · 화면 보임.
 *   채팅방·작성·결제·주문·통화 화면에서는 절대 새로고침하지 않는다.
 * - 타이머로 강제 새로고침하지 않는다. 실패(네트워크·응답 이상)는 무시.
 * - 2026-12-03 보완 (설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D5 · Owner 「PR A 구현」):
 *   복귀 뒤 사용자가 화면을 눌렀거나(탭 이동 시작 포함) 진행 중인 화면 이동이 있으면 새로고침하지 않는다 — 누른 탭이 새로고침에 먹히던 문제.
 */

import { readOwnLiveCall } from "@/lib/call/own-live-call";
import { isMainTabKeepAliveHubPath } from "@/lib/layout/resolve-main-surface";
import { noteEntryUpdateReload } from "@/lib/telemetry/entry-telemetry.client";
import { hasInflightRscNavigation } from "@/lib/net/rsc-navigation-deadline.client";
import { markPlannedReloadKeepCurrent } from "@/lib/lifecycle/planned-reload-keep-current";

export const WEB_VERSION_ENDPOINT = "/api/app/web-version";
export const WEB_VERSION_CHECK_MIN_HIDDEN_MS = 60_000;
export const WEB_VERSION_CHECK_MIN_GAP_MS = 60_000;
const FETCH_TIMEOUT_MS = 4000;

export type SafeReloadInput = {
  pathname: string;
  visible: boolean;
  liveCall: boolean;
  editing: boolean;
  modalOpen: boolean;
  /** 복귀 뒤 사용자가 화면을 눌렀다 */
  interacted?: boolean;
  /** 진행 중인 화면 이동 요청이 있다 */
  navigating?: boolean;
  /**
   * 주소의 `?` 뒤 값(`location.search`). 허브 주소라도 값이 있으면 그 화면 안의 하위 화면일 수 있다
   * (예: `/community-messenger?section=pick` 친구 고르기·`section=settings`) → 새로고침하지 않는다 (재감사 2026-12-04).
   */
  search?: string;
  /** 파일 고르기 창이 열려 있다(파일 입력을 누른 뒤 고르기·취소 전) */
  fileChooserOpen?: boolean;
};

export function isSafeMomentForWebUpdateReload(input: SafeReloadInput): boolean {
  if (!input.visible || input.liveCall || input.editing || input.modalOpen) return false;
  if (input.interacted || input.navigating || input.fileChooserOpen) return false;
  if (!isListOnlyQuery(input.pathname, input.search)) return false;
  // 새로고침해도 잃는 것이 없는 화면 = 하단 탭 허브(목록) 정확 경로만 — 단일 정의 resolve-main-surface.
  // 하위 경로(채팅방·상세·작성·결제·주문·통화)는 허브가 아니다.
  return isMainTabKeepAliveHubPath(input.pathname);
}

/**
 * 채팅 목록 화면 주소에 붙는 값 — 하단 탭 채팅 주소가 `/community-messenger?section=chats&inbox=unread` 라 값이 늘 붙는다.
 * 목록(대화·친구·통화·보관함)과 받은함 거르기만 허용하고, 하위 화면(`pick`·`settings`·`search`)이나 다른 값은 안전하지 않다.
 */
const MESSENGER_HUB_PATH = "/community-messenger";
const MESSENGER_LIST_SECTIONS = new Set(["chats", "friends", "calls", "archive"]);
const MESSENGER_LIST_QUERY_KEYS = new Set(["section", "inbox"]);

/** `?` 뒤 값이 없거나, 채팅 목록 화면의 목록 값뿐이면 true (재감사 2026-12-04) */
export function isListOnlyQuery(pathname: string, search: string | undefined): boolean {
  const raw = typeof search === "string" ? search.replace(/^\?/, "") : "";
  if (raw.length === 0) return true;
  if ((pathname.replace(/\/+$/, "") || "/") !== MESSENGER_HUB_PATH) return false;
  try {
    const qs = new URLSearchParams(raw);
    for (const key of qs.keys()) {
      if (!MESSENGER_LIST_QUERY_KEYS.has(key)) return false;
    }
    const section = qs.get("section");
    return section == null || MESSENGER_LIST_SECTIONS.has(section.trim());
  } catch {
    return false;
  }
}

/** 두 버전이 모두 있고 다를 때만 「새 배포 있음」. 어느 한쪽이라도 모르면 새로고침하지 않는다. */
export function hasNewerWebDeploy(localSha: string | null | undefined, remoteSha: string | null | undefined): boolean {
  const a = String(localSha ?? "").trim().toLowerCase();
  const b = String(remoteSha ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{7}$/.test(a) || !/^[0-9a-f]{7}$/.test(b)) return false;
  return a !== b;
}

function isEditingNow(): boolean {
  try {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return false;
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return el.isContentEditable === true;
  } catch {
    return true;
  }
}

function isModalOpenNow(): boolean {
  try {
    return document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]') != null;
  } catch {
    return true;
  }
}

function hasLiveCallNow(): boolean {
  try {
    return readOwnLiveCall() != null;
  } catch {
    // 판정 실패 = 통화 중일 수 있음 → 새로고침 금지
    return true;
  }
}

async function fetchRemoteSha(): Promise<string | null> {
  try {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null;
    try {
      const res = await fetch(WEB_VERSION_ENDPOINT, {
        cache: "no-store",
        credentials: "omit",
        signal: ctrl?.signal,
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { sha?: unknown };
      return typeof body?.sha === "string" ? body.sha : null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

type Deps = {
  now: () => number;
  localSha: () => string | null;
  fetchRemoteSha: () => Promise<string | null>;
  reload: () => void;
  readState: () => SafeReloadInput;
  /** 마지막 사용자 입력 시각(deps.now 기준). 없으면 null */
  lastInputAt?: () => number | null;
};

/** 지금 화면이 새로고침해도 되는 상태인가를 판정할 입력 — 새 배포 새로고침·뒤 조각 실패 새로고침 공용 */
export function readSafeReloadStateNow(): SafeReloadInput {
  return {
    pathname: window.location.pathname,
    visible: document.visibilityState === "visible",
    liveCall: hasLiveCallNow(),
    editing: isEditingNow(),
    modalOpen: isModalOpenNow(),
    navigating: hasInflightRscNavigation(),
    search: window.location.search,
    fileChooserOpen,
  };
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  localSha: () => (process.env.NEXT_PUBLIC_WEB_DEPLOY_SHA ?? "").trim() || null,
  fetchRemoteSha,
  reload: () => {
    markPlannedReloadKeepCurrent(window.location.pathname);
    window.location.reload();
  },
  readState: readSafeReloadStateNow,
  lastInputAt: () => lastInputAt,
};

let started = false;
let hiddenAt: number | null = null;
let lastCheckAt: number | null = null;
let inFlight = false;
let lastInputAt: number | null = null;
/** 파일 입력을 누른 뒤 고르기(change)·취소(cancel) 전 — 고르기 창 때문에 숨겨졌다 돌아온 순간 새로고침하지 않게 */
let fileChooserOpen = false;

function isFileInput(target: EventTarget | null): boolean {
  return typeof HTMLInputElement !== "undefined" && target instanceof HTMLInputElement && target.type === "file";
}

/** 복귀 1회 처리 — 테스트에서 직접 부를 수 있게 분리. 새로고침했으면 true. */
export async function runWebVersionResumeCheck(hiddenMs: number, deps: Deps = defaultDeps): Promise<boolean> {
  if (hiddenMs < WEB_VERSION_CHECK_MIN_HIDDEN_MS || inFlight) return false;
  const now = deps.now();
  if (lastCheckAt != null && now - lastCheckAt < WEB_VERSION_CHECK_MIN_GAP_MS) return false;
  const local = deps.localSha();
  if (!local) return false;
  lastCheckAt = now;
  inFlight = true;
  try {
    const remote = await deps.fetchRemoteSha();
    if (!hasNewerWebDeploy(local, remote)) return false;
    // 응답을 기다리는 동안 사용자가 움직였을 수 있다 — 지금 상태로 다시 판정한다.
    const input = deps.lastInputAt?.() ?? null;
    const state = deps.readState();
    if (!isSafeMomentForWebUpdateReload({ ...state, interacted: state.interacted === true || (input != null && input >= now) })) {
      return false;
    }
    noteEntryUpdateReload();
    deps.reload();
    return true;
  } catch {
    return false;
  } finally {
    inFlight = false;
  }
}

/** 문서당 1회 — AppBootProvider 마운트 시. */
export function startWebVersionResumeCheck(deps: Deps = defaultDeps): void {
  try {
    if (started || typeof document === "undefined") return;
    started = true;
    const noteInput = () => {
      lastInputAt = deps.now();
    };
    document.addEventListener("pointerdown", noteInput, { capture: true, passive: true });
    document.addEventListener("keydown", noteInput, { capture: true, passive: true });
    // 코드로 여는 숨은 파일 입력(input.click())도 click 이 생긴다. 고르기·취소가 오면 풀린다(안 오면 이 문서에서는 새로고침 안 함 — 안전 쪽).
    document.addEventListener(
      "click",
      (e) => {
        if (isFileInput(e.target)) fileChooserOpen = true;
      },
      { capture: true, passive: true }
    );
    const closeChooser = (e: Event) => {
      if (isFileInput(e.target)) fileChooserOpen = false;
    };
    document.addEventListener("change", closeChooser, { capture: true, passive: true });
    document.addEventListener("cancel", closeChooser, { capture: true, passive: true });
    document.addEventListener("visibilitychange", () => {
      try {
        if (document.visibilityState === "hidden") {
          hiddenAt = deps.now();
          return;
        }
        if (hiddenAt == null) return;
        const hiddenMs = deps.now() - hiddenAt;
        hiddenAt = null;
        void runWebVersionResumeCheck(hiddenMs, deps);
      } catch {
        /* ignore */
      }
    });
  } catch {
    /* ignore */
  }
}

export function resetWebVersionResumeCheckForTests(): void {
  started = false;
  hiddenAt = null;
  lastCheckAt = null;
  inFlight = false;
  lastInputAt = null;
  fileChooserOpen = false;
}
