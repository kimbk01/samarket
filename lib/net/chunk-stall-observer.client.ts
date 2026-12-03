/**
 * JS·CSS 조각 받기 멈춤 관찰 — 설계 `docs/audit/idle-menu-freeze-design-2026-11-22.md` §S1 (관찰만).
 *
 * 사실(감사 F4): Turbopack 은 조각을 `<script>`·`<link rel=stylesheet>` 를 `document.head` 에 붙여 받으며 시간 제한이 없고,
 * 시작한 받기를 주소별로 기억해 다시 쓴다(빌드 결과물 `turbopack-*.js` `loadChunkCached`) → 멈춘 조각은 같은 문서에서 다시 받을 수 없다.
 *
 * 계약:
 * - **관찰만.** 새로고침·오류 화면 등 동작을 바꾸지 않는다(멈춤 처리 = S4, 이 기록의 실측으로 상한을 정한 뒤).
 * - 관찰 대상 = `document.head` 의 직접 자식 추가만(body 전체 관찰 금지 — 11-10 F 결함) · 주소에 `/_next/static/` 이 든 것만.
 * - `NAVIGATION_STALL_DEADLINE_MS` 안에 load·error 가 오지 않은 조각이 생기면, 끝났을 때(load·error) 또는 문서가 사라질 때(pagehide)
 *   실제 기다린 시간으로 `chunk_stall` 1건. 문서당 1건.
 * - 이미 문서에 있던(설치 전) 조각은 대상이 아니다 — 시작 전 멈춤은 네이티브 T_doc·초기 가드가 맡는다.
 *
 * S4 멈춤 처리 (2026-12-03 · 설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D4 · Owner 「PR A 구현」, T_chunk 15초):
 * - Turbopack 은 멈춘 조각을 같은 문서에서 다시 받지 못한다 → 회복 = 문서 새로고침뿐.
 * - 조각이 **화면이 보이는 시간 기준** `CHUNK_STALL_RELOAD_VISIBLE_MS` 동안 끝나지 않으면 `onLimit` 1회(문서당).
 *   숨겨진 동안은 시계를 멈춘다(기기 잠듦을 멈춤으로 세지 않음). 설치본은 기존 조각 실패와 같은 `scheduleChunkReloadOncePerBuild`
 *   (빌드당 1회 — 같은 빌드 두 번째부터는 새로고침하지 않음)를 부른다. 통화 경로·통화 중이면 아무것도 하지 않는다.
 *   빌드당 1회 표시는 조각 **실패** 새로고침과 같이 쓴다 — 멈춤으로 이미 새로고침한 빌드에서 뒤에 조각 실패가 나면
 *   새로고침 없이 기존 오류 화면(다시 시도)으로 간다(무한 새로고침 방지가 우선).
 */
import {
  CHUNK_STALL_RELOAD_VISIBLE_MS,
  NAVIGATION_STALL_DEADLINE_MS,
  isCallPathForNavigationStall,
  navigationStallTarget,
} from "@/lib/net/navigation-stall-policy";
import { canScheduleChunkReloadThisBuild, scheduleChunkReloadOncePerBuild } from "@/lib/next/import-with-chunk-retry";
import { isWebDocumentWithServerContent } from "@/lib/startup/server-content-guard";
import { showPartialLoadNotice } from "@/lib/startup/partial-load-notice.client";
import { readOwnLiveCall } from "@/lib/call/own-live-call";
import { noteNavigationStall } from "@/lib/telemetry/entry-telemetry.client";
import type { EntryStallResult } from "@/lib/telemetry/entry-telemetry-contract";

export type ChunkStallReport = { waitedMs: number; result: EntryStallResult; target: string };

export type ChunkStallObserverDeps = {
  thresholdMs: number;
  now: () => number;
  report: (r: ChunkStallReport) => void;
  currentPathname: () => string;
  /** S4 — 보인 시간 상한. 없으면 처리 없음(관찰만) */
  limitMs?: number;
  /** 상한 도달 1회(문서당). 처리했으면(새로고침 시작) true — 그 뒤 기록은 보내지 않는다 */
  onLimit?: (r: { waitedMs: number; target: string }) => boolean;
  isHidden?: () => boolean;
  /** 화면 보임·숨김 변화 구독 — 정리 함수 반환 */
  subscribeVisibility?: (cb: () => void) => () => void;
};

/** 관찰 대상 조각 요소의 주소 — 아니면 null */
export function chunkUrlOf(node: Node): string | null {
  const el = node as Element;
  if (!el || el.nodeType !== 1) return null;
  const tag = el.tagName;
  let url = "";
  if (tag === "SCRIPT") url = (el as HTMLScriptElement).src || "";
  else if (tag === "LINK" && String((el as HTMLLinkElement).rel || "").toLowerCase() === "stylesheet")
    url = (el as HTMLLinkElement).href || "";
  else return null;
  return url.includes("/_next/static/") ? url : null;
}

type Tracked = {
  startedAt: number;
  stalled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** 보인 시간 누적(ms) — 보이는 구간이 진행 중이면 visibleSince 부터 더한다 */
  visibleAccum: number;
  visibleSince: number | null;
  limitTimer: ReturnType<typeof setTimeout> | null;
};

/** head 관찰 시작 — 정리 함수 반환. 시험에서 직접 부른다. */
export function startChunkStallObserver(head: HTMLElement, deps: ChunkStallObserverDeps): () => void {
  let reported = false;
  let limitFired = false;
  const tracked = new Map<Element, Tracked>();
  const hiddenNow = () => deps.isHidden?.() === true;

  const clearLimit = (t: Tracked) => {
    if (t.limitTimer != null) clearTimeout(t.limitTimer);
    t.limitTimer = null;
  };

  const armLimit = (el: Element, t: Tracked) => {
    clearLimit(t);
    if (deps.limitMs == null || !deps.onLimit || limitFired || t.visibleSince == null) return;
    const remaining = Math.max(0, deps.limitMs - t.visibleAccum);
    t.limitTimer = setTimeout(() => {
      t.limitTimer = null;
      if (limitFired) return;
      // 받기 전에 문서에서 빠진 조각은 load·error 가 오지 않는다 — 멈춤이 아니므로 새로고침하지 않는다(재감사 F9)
      if (!el.isConnected) {
        tracked.delete(el);
        if (t.timer != null) clearTimeout(t.timer);
        return;
      }
      limitFired = true;
      let handled = false;
      try {
        handled = deps.onLimit!({
          waitedMs: deps.now() - t.startedAt,
          target: navigationStallTarget(deps.currentPathname()),
        });
      } catch {
        handled = false;
      }
      if (handled) reported = true; // 새로고침이 기록을 대신 보냈다
    }, remaining);
  };

  const onVisibilityChange = () => {
    const hidden = hiddenNow();
    const at = deps.now();
    for (const [el, t] of tracked) {
      if (hidden) {
        if (t.visibleSince != null) t.visibleAccum += at - t.visibleSince;
        t.visibleSince = null;
        clearLimit(t);
      } else if (t.visibleSince == null) {
        t.visibleSince = at;
        armLimit(el, t);
      }
    }
  };
  const unsubscribeVisibility = deps.subscribeVisibility?.(onVisibilityChange) ?? (() => {});

  const finish = (el: Element, result: EntryStallResult) => {
    const t = tracked.get(el);
    if (!t) return;
    tracked.delete(el);
    if (t.timer != null) clearTimeout(t.timer);
    clearLimit(t);
    if (!t.stalled || reported) return;
    reported = true;
    try {
      deps.report({
        waitedMs: deps.now() - t.startedAt,
        result,
        target: navigationStallTarget(deps.currentPathname()),
      });
    } catch {
      /* 계측 실패는 무시 */
    }
  };

  const track = (el: Element) => {
    if (tracked.has(el) || reported) return;
    const startedAt = deps.now();
    const t: Tracked = {
      startedAt,
      stalled: false,
      timer: null,
      visibleAccum: 0,
      visibleSince: hiddenNow() ? null : startedAt,
      limitTimer: null,
    };
    t.timer = setTimeout(() => {
      t.timer = null;
      t.stalled = true;
    }, deps.thresholdMs);
    tracked.set(el, t);
    armLimit(el, t);
    el.addEventListener("load", () => finish(el, "load"), { once: true });
    el.addEventListener("error", () => finish(el, "error"), { once: true });
  };

  const mo = new MutationObserver((records) => {
    for (const r of records) {
      r.addedNodes.forEach((n) => {
        if (chunkUrlOf(n) != null) track(n as Element);
      });
    }
  });
  mo.observe(head, { childList: true });

  const onPageHide = () => {
    for (const el of [...tracked.keys()]) finish(el, "pending");
  };
  window.addEventListener("pagehide", onPageHide);

  return () => {
    mo.disconnect();
    window.removeEventListener("pagehide", onPageHide);
    unsubscribeVisibility();
    for (const t of tracked.values()) {
      if (t.timer != null) clearTimeout(t.timer);
      clearLimit(t);
    }
    tracked.clear();
  };
}

let installed = false;

function hasLiveCallNow(): boolean {
  try {
    return readOwnLiveCall() != null;
  } catch {
    // 판정 실패 = 통화 중일 수 있음 → 새로고침 금지
    return true;
  }
}

/** 문서당 1회 — `AppBootProvider` 모듈 로드 때. 서버에서는 무동작. */
export function installChunkStallObserver(): void {
  try {
    if (installed || typeof window === "undefined" || typeof document === "undefined" || !document.head) return;
    if (typeof MutationObserver !== "function") return;
    installed = true;
    startChunkStallObserver(document.head, {
      thresholdMs: NAVIGATION_STALL_DEADLINE_MS,
      now: () => Date.now(),
      currentPathname: () => window.location.pathname,
      report: ({ waitedMs, result, target }) =>
        noteNavigationStall("chunk_stall", { waitedMs, result, target }, { reloadFollows: false }),
      limitMs: CHUNK_STALL_RELOAD_VISIBLE_MS,
      onLimit: ({ waitedMs, target }) => {
        if (isCallPathForNavigationStall(window.location.pathname) || hasLiveCallNow()) return false;
        /**
         * 구글 렌더 증거 설계 F2 (Owner 「권장으로 진행」 2026-12-03 — S4 계약 예외): 웹 문서에 서버 본문이 보이는 중이면
         * 새로고침으로 본문을 날리지 않고 작은 띠만. 관찰 기록(`chunk_stall`)은 위 report 그대로. 앱은 그대로 새로고침.
         */
        if (isWebDocumentWithServerContent()) {
          showPartialLoadNotice();
          return false;
        }
        // 새로고침 가능 여부를 먼저 본다 — 같은 빌드에서 이미 했으면 아무것도 하지 않고 관찰 기록만 남긴다
        if (!canScheduleChunkReloadThisBuild()) return false;
        noteNavigationStall("chunk_stall", { waitedMs, result: "pending", target }, { reloadFollows: true });
        return scheduleChunkReloadOncePerBuild();
      },
      isHidden: () => document.visibilityState === "hidden",
      subscribeVisibility: (cb) => {
        document.addEventListener("visibilitychange", cb);
        return () => document.removeEventListener("visibilitychange", cb);
      },
    });
  } catch {
    /* 관찰 실패는 무시 */
  }
}
