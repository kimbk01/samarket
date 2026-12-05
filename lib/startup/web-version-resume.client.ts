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
 * - 2026-12-04 보완 (설계 `app-entry-reaudit-2026-12-04` 10-4 6·7번 · Owner 「1단계 구현」):
 *   · 새 배포가 있는데(또는 확인 실패) 새로고침하지 않으면 이유를 진입 기록 `update_skip` 으로 남긴다(재감사 E6 — 이유 기록 없음).
 *   · 파일 고르기 표시는 켜진 채 복귀를 1번 지나면 그 다음 숨김 때 지운다 — 취소 신호가 없는 WebView 에서 문서 끝까지 남던 결함(E7).
 *     복귀 순간에는 지우지 않는다(같은 복귀의 조각 실패 새로고침도 보호 — 2차 재감사 B).
 *   · 확인 중에는 복귀 조정자 작업이 확인 결과를 기다린다(`waitForWebVersionResumeDecision`, 상한 있음) — 새로고침할 문서에서
 *     복귀 요청이 먼저 나갔다가 버려지던 낭비(H3). 조정자 밖 직접 구독은 이 작업 범위 밖.
 */

import { readOwnLiveCall } from "@/lib/call/own-live-call";
import { isMainTabKeepAliveHubPath } from "@/lib/layout/resolve-main-surface";
import { noteEntryUpdateReload, noteEntryUpdateSkip } from "@/lib/telemetry/entry-telemetry.client";
import type { EntryUpdateSkipReason } from "@/lib/telemetry/entry-telemetry-contract";
import { hasInflightRscNavigation } from "@/lib/net/rsc-navigation-deadline.client";
import { registerResumeWebVersionCheckPredicate } from "@/lib/net/network-health.client";
import { isBottomNavShowing } from "@/lib/main-menu/bottom-nav-controller";
import { markPlannedReloadKeepCurrent } from "@/lib/lifecycle/planned-reload-keep-current";
import { markWebUpdateReloadInProgress } from "@/lib/startup/web-update-reload-flag";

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

/** 새로고침하면 안 되는 첫 이유 — 없으면 null(안전). 진입 기록 `update_skip` 이유와 같은 값 */
export function webUpdateReloadBlocker(input: SafeReloadInput): EntryUpdateSkipReason | null {
  if (!input.visible) return "hidden";
  if (input.liveCall) return "call";
  if (input.editing) return "editing";
  if (input.modalOpen) return "modal";
  if (input.interacted) return "interacted";
  if (input.navigating) return "navigating";
  if (input.fileChooserOpen) return "file_chooser";
  // 새로고침해도 잃는 것이 없는 화면 = 하단 탭 허브(목록) 정확 경로만 — 단일 정의 resolve-main-surface.
  // 하위 경로(채팅방·상세·작성·결제·주문·통화)는 허브가 아니다.
  if (!isMainTabKeepAliveHubPath(input.pathname)) return "not_hub";
  if (!isListOnlyQuery(input.pathname, input.search)) return "query";
  return null;
}

export function isSafeMomentForWebUpdateReload(input: SafeReloadInput): boolean {
  return webUpdateReloadBlocker(input) == null;
}

/**
 * 허브 주소에 붙는 목록 거르기 값 — 하단 탭 주소에 값이 늘 붙는다(채팅 `/community-messenger?section=chats&inbox=unread`,
 * 라운지 `/market?location=all`). 새로고침해도 주소가 그대로라 잃는 것이 없는 목록 값만 허용하고,
 * 겹쳐 뜨는 화면·하위 화면 값(메신저 `section=pick|settings|search`, 내정보 `edit`·`tab=settings` 등 내정보의 모든 값, 마켓 `locSheet` 등)이나 모르는 값은 안전하지 않다.
 * (재감사 2026-12-04 · 운영 시험폰 16:59 라운지 탭 주소 확인)
 */
const HUB_LIST_QUERY_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  // 마켓 목록 거르기 값 = trade-market-pull-refresh-surface 와 같은 묶음 (+ `filters[...]` 는 아래 앞글자 규칙)
  "/market": new Set([
    "location",
    "lgu",
    "category",
    "categoryIds",
    "topic",
    "topicByRoot",
    "radius",
    "fs",
    "priceMin",
    "priceMax",
    "sort",
    "q",
    "tradeState",
    "region",
    "tab",
  ]),
  "/philife": new Set(["category", "topic", "tag", "tab", "nav", "mode", "sort", "q", "from"]),
  "/community": new Set(["category", "topic", "tag", "tab", "nav", "mode", "sort", "q", "from"]),
  "/stores": new Set(["tab", "category", "sort"]),
  "/community-messenger": new Set(["section", "inbox", "tab", "from"]),
};
/** 마켓 상세 거르기 `filters[키]` */
const MARKET_FILTER_KEY_PREFIX = "filters[";
const MESSENGER_LIST_SECTIONS = new Set(["chats", "friends", "calls", "archive"]);

/** `?` 뒤 값이 없거나, 그 허브의 목록 거르기 값뿐이면 true */
export function isListOnlyQuery(pathname: string, search: string | undefined): boolean {
  const raw = typeof search === "string" ? search.replace(/^\?/, "") : "";
  if (raw.length === 0) return true;
  const path = pathname.replace(/\/+$/, "") || "/";
  const allowed = HUB_LIST_QUERY_KEYS[path];
  if (!allowed) return false;
  try {
    const qs = new URLSearchParams(raw);
    for (const key of qs.keys()) {
      if (allowed.has(key)) continue;
      if (path === "/market" && key.startsWith(MARKET_FILTER_KEY_PREFIX)) continue;
      return false;
    }
    if (path === "/community-messenger") {
      const section = qs.get("section");
      return section == null || MESSENGER_LIST_SECTIONS.has(section.trim());
    }
    return true;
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
  /** 새로고침을 건너뛴 이유 기록. 없으면 기록 안 함 */
  noteSkip?: (reason: EntryUpdateSkipReason, hiddenMs: number) => void;
};

/** 지금 화면이 새로고침해도 되는 상태인가를 판정할 입력 — 새 배포 새로고침·뒤 조각 실패 새로고침 공용 */
export function readSafeReloadStateNow(): SafeReloadInput {
  return {
    pathname: window.location.pathname,
    visible: document.visibilityState === "visible",
    liveCall: hasLiveCallNow(),
    editing: isEditingNow(),
    modalOpen: isModalOpenNow(),
    // 하단 탭을 누른 직후(이동 요청이 나가기 전 틈)도 이동 중으로 본다 — 누른 탭이 새로고침에 먹히지 않게(1단계 독립 재감사 3)
    navigating: hasInflightRscNavigation() || isBottomNavShowing(),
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
    /** 새로고침 중 누른 하단 탭은 누른 주소로 문서 이동한다(설계 app-resume-nav-flicker 1-4) */
    markWebUpdateReloadInProgress();
    window.location.reload();
  },
  readState: readSafeReloadStateNow,
  lastInputAt: () => lastInputAt,
  noteSkip: noteEntryUpdateSkip,
};

let started = false;
let hiddenAt: number | null = null;
let lastCheckAt: number | null = null;
let inFlight = false;
let lastInputAt: number | null = null;
/** 파일 입력을 누른 뒤 고르기(change)·취소(cancel) 전 — 고르기 창 때문에 숨겨졌다 돌아온 순간 새로고침하지 않게 */
let fileChooserOpen = false;
/** 표시가 켜진 채 복귀를 1번 지났다 — 다음 숨김 때 지운다(그 복귀 동안은 새 배포·조각 실패 새로고침 모두 보호) */
let fileChooserReturnSeen = false;

/** 마지막 사용자 입력 시각(Date.now 기준) — 조각 실패 새로고침도 같은 기준으로 누름을 본다. 읽기만 */
export function readLastUserInputAt(): number | null {
  return lastInputAt;
}
/** 진행 중인 확인의 결과(true = 새로고침함) — 복귀 조정자가 기다린다. 확인이 없으면 null */
let decision: Promise<boolean> | null = null;
/**
 * `update_skip` 상한 — 문서당 2건 · 같은 이유는 1번. 진입 기록은 문서당 6건이 상한이라 복귀마다 쌓이면
 * 정작 이동 멈춤·새로고침 기록이 버려진다(1단계 독립 재감사 2).
 */
export const WEB_VERSION_SKIP_NOTES_PER_DOCUMENT = 2;
const notedSkipReasons = new Set<EntryUpdateSkipReason>();

/** 복귀 조정자 작업이 새 배포 확인 결과를 기다리는 상한 — 확인 요청 상한(4초)보다 짧게, 복귀 작업을 오래 늦추지 않게 */
export const WEB_VERSION_DECISION_WAIT_MAX_MS = 1500;

/**
 * 복귀 조정자용 — 지금 새 배포 확인이 진행 중이면 결과(또는 상한·중단)까지 기다린다. 없으면 바로 끝.
 * 같은 복귀의 다른 `visibilitychange` 처리기가 먼저 돌 수 있게 한 박자(setTimeout 0) 뒤에 본다.
 * 결과가 「새로고침」이면 상한 없이 계속 기다린다 — `location.reload()` 는 새 응답이 올 때까지 옛 문서를 남겨 두므로,
 * 풀어 주면 새로고침 중인 문서에서 복귀 요청이 나간다(1단계 독립 재감사 4). 문서가 내려가며 숨김으로 중단된다.
 */
export function waitForWebVersionResumeDecision(signal: AbortSignal, maxMs = WEB_VERSION_DECISION_WAIT_MAX_MS): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    let done = false;
    let cap: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (cap != null) clearTimeout(cap);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    signal.addEventListener("abort", finish);
    setTimeout(() => {
      const d = decision;
      if (!d) return finish();
      cap = setTimeout(finish, maxMs);
      d.then(
        (reloaded) => {
          if (!reloaded) return finish();
          if (cap != null) clearTimeout(cap);
          cap = null;
        },
        finish
      );
    }, 0);
  });
}

function isFileInput(target: EventTarget | null): boolean {
  return typeof HTMLInputElement !== "undefined" && target instanceof HTMLInputElement && target.type === "file";
}

/**
 * 복귀 1회 처리 — 테스트에서 직접 부를 수 있게 분리. 새로고침했으면 true.
 * `fileChooserAtReturn` = 이 복귀가 파일 고르기 창에서 돌아온 것일 수 있음(표시는 복귀 처리 때 지운다 — E7).
 */
export function runWebVersionResumeCheck(
  hiddenMs: number,
  deps: Deps = defaultDeps,
  opts: { fileChooserAtReturn?: boolean } = {}
): Promise<boolean> {
  if (hiddenMs < WEB_VERSION_CHECK_MIN_HIDDEN_MS || inFlight) return Promise.resolve(false);
  const now = deps.now();
  if (lastCheckAt != null && now - lastCheckAt < WEB_VERSION_CHECK_MIN_GAP_MS) return Promise.resolve(false);
  const local = deps.localSha();
  if (!local) return Promise.resolve(false);
  lastCheckAt = now;
  inFlight = true;
  const skip = (reason: EntryUpdateSkipReason) => {
    if (notedSkipReasons.has(reason) || notedSkipReasons.size >= WEB_VERSION_SKIP_NOTES_PER_DOCUMENT) return;
    notedSkipReasons.add(reason);
    try {
      deps.noteSkip?.(reason, hiddenMs);
    } catch {
      /* 기록 실패는 무시 */
    }
  };
  const run = (async (): Promise<boolean> => {
    try {
      const remote = await deps.fetchRemoteSha();
      if (remote == null) {
        skip("fetch_failed");
        return false;
      }
      if (!hasNewerWebDeploy(local, remote)) return false;
      // 응답을 기다리는 동안 사용자가 움직였을 수 있다 — 지금 상태로 다시 판정한다.
      const input = deps.lastInputAt?.() ?? null;
      const state = deps.readState();
      const blocker = webUpdateReloadBlocker({
        ...state,
        interacted: state.interacted === true || (input != null && input >= now),
        fileChooserOpen: state.fileChooserOpen === true || opts.fileChooserAtReturn === true,
      });
      if (blocker != null) {
        skip(blocker);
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
  })();
  const d: Promise<boolean> = run.then(
    (reloaded) => reloaded,
    () => false
  );
  decision = d;
  // 새로고침했으면 결과를 남겨 둔다 — 문서가 내려가기 전 늦게 열린 복귀 관문도 풀리지 않게
  void d.then((reloaded) => {
    if (!reloaded && decision === d) decision = null;
  });
  return run;
}

/**
 * 이 복귀에서 새 배포 확인이 web-version 을 보내는가(이미 보내는 중 포함) — `network-health` 가 보임 즉시 다시 판정을
 * 건너뛸지 묻는다(같은 순간 web-version 2건 방지 · 감사 2차 §7-11). 읽기만. `runWebVersionResumeCheck` 의 시작 조건과 같다.
 */
export function isWebVersionResumeCheckImminent(hiddenMs: number, deps: Pick<Deps, "now" | "localSha"> = defaultDeps): boolean {
  if (inFlight) return true;
  if (hiddenMs < WEB_VERSION_CHECK_MIN_HIDDEN_MS) return false;
  if (lastCheckAt != null && deps.now() - lastCheckAt < WEB_VERSION_CHECK_MIN_GAP_MS) return false;
  return Boolean(deps.localSha());
}

/**
 * 이번 다시 보임에서 새 배포 확인이 web-version 을 보내는가 — **이 모듈의 숨김 기록**으로 잰다(재감사 결함 9).
 * 보임 처리 전이면 자기 `hiddenAt` 으로, 이미 처리했으면 보내는 중(`inFlight`)인지로 답한다. 리스너 순서와 무관하게
 * `runWebVersionResumeCheck` 의 실제 시작 여부와 같다.
 */
export function isWebVersionResumeCheckImminentOnReturn(deps: Pick<Deps, "now" | "localSha"> = defaultDeps): boolean {
  if (inFlight) return true;
  if (hiddenAt == null) return false;
  return isWebVersionResumeCheckImminent(Math.max(0, deps.now() - hiddenAt), deps);
}

/** 문서당 1회 — AppBootProvider 마운트 시. */
export function startWebVersionResumeCheck(deps: Deps = defaultDeps): void {
  try {
    if (started || typeof document === "undefined") return;
    started = true;
    registerResumeWebVersionCheckPredicate(() => isWebVersionResumeCheckImminentOnReturn(deps));
    const noteInput = () => {
      lastInputAt = deps.now();
    };
    document.addEventListener("pointerdown", noteInput, { capture: true, passive: true });
    document.addEventListener("keydown", noteInput, { capture: true, passive: true });
    // 코드로 여는 숨은 파일 입력(input.click())도 click 이 생긴다. 고르기·취소가 오면 풀린다(안 오면 이 문서에서는 새로고침 안 함 — 안전 쪽).
    document.addEventListener(
      "click",
      (e) => {
        if (isFileInput(e.target)) {
          fileChooserOpen = true;
          fileChooserReturnSeen = false;
        }
      },
      { capture: true, passive: true }
    );
    const closeChooser = (e: Event) => {
      if (isFileInput(e.target)) {
        fileChooserOpen = false;
        fileChooserReturnSeen = false;
      }
    };
    document.addEventListener("change", closeChooser, { capture: true, passive: true });
    document.addEventListener("cancel", closeChooser, { capture: true, passive: true });
    document.addEventListener("visibilitychange", () => {
      try {
        if (document.visibilityState === "hidden") {
          hiddenAt = deps.now();
          if (fileChooserReturnSeen) {
            fileChooserOpen = false;
            fileChooserReturnSeen = false;
          }
          return;
        }
        if (hiddenAt == null) return;
        const hiddenMs = deps.now() - hiddenAt;
        hiddenAt = null;
        // 파일 고르기 표시는 이 복귀 동안 보호하고 다음 숨김 때 지운다 — 취소 신호가 없어도 남지 않게(E7)
        const chooser = fileChooserOpen;
        if (chooser) fileChooserReturnSeen = true;
        void runWebVersionResumeCheck(hiddenMs, deps, { fileChooserAtReturn: chooser });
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
  fileChooserReturnSeen = false;
  decision = null;
  notedSkipReasons.clear();
}
