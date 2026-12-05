/**
 * C8 — 앱 진입·복귀 계측 송신 (docs/audit/app-entry-resume-stabilization-plan-2026-11-08.md §4).
 *
 * 계약:
 * - **관측 전용.** 시작 화면 해제·화면 표시·네트워크 순서를 바꾸지 않는다. 모든 진입점은 예외를 삼킨다.
 * - 동적 import 금지 (청크 실패 상황에서도 보내야 한다). 네이티브 정보는 `window.Capacitor` 전역만 읽는다.
 * - 송신은 `sendBeacon` (없으면 `fetch keepalive`) 1회 · 문서당 최대 `ENTRY_TELEMETRY_MAX_EVENTS_PER_RUN`.
 * - 토큰·사용자 ID·URL 쿼리 미수집. 실행 ID 는 문서마다 새 무작위 값.
 * - `no_release` 관측 한도(20초)는 **기록용**이다 — 시작 화면을 풀지 않는다 (D1: 표시 타이머 금지 유지).
 */

import { readDibayShellSnapshot } from "@/lib/device/dibay-shell-snapshot";
import {
  ENTRY_FAILURE_CLASSES,
  ENTRY_TELEMETRY_ENDPOINT,
  ENTRY_NET_NOTICE_MAX_PER_RUN,
  ENTRY_TELEMETRY_MAX_EVENTS_PER_RUN,
  ENTRY_TELEMETRY_SCHEMA_VERSION,
  type EntryEventKind,
  type EntryEventType,
  type EntryFailureClass,
  type EntryPlatform,
  type EntryStages,
  type EntryStallDetail,
  type EntryStallFailure,
  type EntryStallResult,
  type EntryStallWaitedOn,
  type EntryUpdateSkipReason,
  type EntryNetCause,
  type EntryNetState,
  type EntryTelemetryEvent,
} from "@/lib/telemetry/entry-telemetry-contract";

/** 해제 신호 없이 이 시간이 지나면 `no_release` 1건 기록 (관측만). */
export const ENTRY_NO_RELEASE_OBSERVE_MS = 20_000;
/** 이보다 짧게 숨겨졌다 돌아온 것은 복귀로 기록하지 않는다. */
export const ENTRY_RESUME_MIN_HIDDEN_MS = 5 * 60_000;
/** 복귀 기록 최소 간격. */
export const ENTRY_RESUME_MIN_GAP_MS = 15 * 60_000;

const RECOVERY_KEY = "dibay:entry-telemetry:pending-recovery";
const RELOADS_KEY = "dibay:entry-telemetry:chunk-reloads";

type BootMetricsLike = Partial<Record<string, number | string | null>>;

type CapacitorLike = {
  getPlatform?: () => string;
  Plugins?: { App?: { getInfo?: () => Promise<{ version?: string; build?: string }> } };
};

type RuntimeWindow = Window & {
  __DIBAY_NATIVE_RESTORE_HINT__?: string;
  Capacitor?: CapacitorLike;
};

type State = {
  run: string;
  seq: number;
  started: boolean;
  released: boolean;
  releaseReason: string | null;
  releaseAt: number | null;
  noReleaseSent: boolean;
  /** 실제로 만든(보낸) 진입 기록 수 — `net_notice` 제외(상한 6) */
  entrySent: number;
  /** 실제로 만든(보낸) `net_notice` 수(상한 2) — 진입 기록과 따로 센다(§7-14) */
  netNoticeSent: number;
  hiddenAt: number | null;
  /** 숨김 뒤 다시 보인 마지막 벽시계 시각 — 멈춤 계측의 sinceShownMs (방치 연관) */
  lastShownAt: number | null;
  /** 마지막 복귀 전 숨긴 시간 — 실패 기록에도 넣는다(설계 app-resume-nav-flicker 4단계: 14일 동안 실패 기록 hidden_ms 0건) */
  lastHiddenMs: number | null;
  lastResumeSentAt: number | null;
  appInfo: { version: string | null; build: string | null } | null;
  appInfoPromise: Promise<void> | null;
};

let state: State = freshState();

function freshState(): State {
  return {
    run: newRunId(),
    seq: 0,
    started: false,
    released: false,
    releaseReason: null,
    releaseAt: null,
    noReleaseSent: false,
    entrySent: 0,
    netNoticeSent: 0,
    hiddenAt: null,
    lastShownAt: null,
    lastHiddenMs: null,
    lastResumeSentAt: null,
    appInfo: null,
    appInfoPromise: null,
  };
}

function newRunId(): string {
  try {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    /* fallback below */
  }
  let s = "";
  for (let i = 0; i < 32; i += 1) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

function win(): RuntimeWindow | null {
  return typeof window === "undefined" ? null : (window as RuntimeWindow);
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : 0;
}

function readPlatform(w: RuntimeWindow): EntryPlatform {
  try {
    const p = w.Capacitor?.getPlatform?.();
    if (p === "android" || p === "ios") return p;
  } catch {
    /* web */
  }
  return "web";
}

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null): void {
  try {
    if (value == null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

function readReloadCount(): number {
  const n = Number(readSession(RELOADS_KEY) ?? "0");
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
}

function readStages(w: RuntimeWindow): EntryStages {
  // startup-metrics 가 전역 타입을 선언한다 — 여기서는 읽기 전용 느슨한 형태로만 본다.
  const m: BootMetricsLike =
    (w as unknown as { __dibayBootMetrics?: BootMetricsLike }).__dibayBootMetrics ?? {};
  const t: EntryStages = {
    nativeStart: num(m.nativeStart),
    webviewReady: num(m.webviewReady),
    firstHtml: num(m.firstHtml),
    reactMounted: num(m.reactMounted),
    firstPaint: num(m.firstPaint),
    shellReady: num(m.shellReady),
    visualReady: num(m.initialDestinationVisualReady),
    release: state.releaseAt != null ? Math.round(state.releaseAt) : undefined,
  };
  try {
    const nav = performance.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined;
    if (nav) {
      t.responseStart = num(nav.responseStart);
      t.domInteractive = num(nav.domInteractive);
    }
  } catch {
    /* no navigation timing */
  }
  for (const k of Object.keys(t) as (keyof EntryStages)[]) if (t[k] === undefined) delete t[k];
  return t;
}

/**
 * AppEntryKind 는 lifecycle 모듈(`getAppEntryDecision`)이 문서당 1회 판정해 window 에 캐시한다.
 * 판정에 부수 효과(복원 정보 폐기)가 있으므로 여기서는 판정을 일으키지 않고 캐시만 읽는다.
 */
const APP_ENTRY_DECISION_KEY = "__dibayAppEntryDecision";

function readEntryKind(w: RuntimeWindow): string | null {
  try {
    const d = (w as unknown as Record<string, { kind?: unknown } | undefined>)[APP_ENTRY_DECISION_KEY];
    return typeof d?.kind === "string" ? d.kind : null;
  } catch {
    return null;
  }
}

function ensureAppInfo(w: RuntimeWindow): Promise<void> {
  if (state.appInfo) return Promise.resolve();
  if (state.appInfoPromise) return state.appInfoPromise;
  const getInfo = w.Capacitor?.Plugins?.App?.getInfo;
  if (typeof getInfo !== "function") {
    state.appInfo = { version: null, build: null };
    return Promise.resolve();
  }
  state.appInfoPromise = new Promise<void>((resolve) => {
    let done = false;
    const finish = (info: { version?: string; build?: string } | null) => {
      if (done) return;
      done = true;
      state.appInfo = {
        version: typeof info?.version === "string" ? info.version : null,
        build: typeof info?.build === "string" ? info.build : null,
      };
      resolve();
    };
    try {
      getInfo
        .call(w.Capacitor?.Plugins?.App)
        .then((info) => finish(info ?? null))
        .catch(() => finish(null));
    } catch {
      finish(null);
    }
    // 플러그인 응답이 없을 때 송신이 무기한 밀리지 않게 한다 (관측 경로 전용).
    setTimeout(() => finish(null), 1500);
  });
  return state.appInfoPromise;
}

/** D3 — 보낼 때의 셸 사진(기기 판정·메뉴 형태·창 폭). 셸 전이면 모두 null. */
function readShellFields(): Pick<EntryTelemetryEvent, "deviceClass" | "deviceClassSource" | "nav" | "usableWidth"> {
  const snap = readDibayShellSnapshot();
  return {
    deviceClass: snap?.deviceClass ?? null,
    deviceClassSource: snap?.deviceClassSource ?? null,
    nav: snap?.nav ?? null,
    usableWidth: snap ? snap.usableWidth : null,
  };
}

function buildEvent(
  w: RuntimeWindow,
  kind: EntryEventKind,
  ev: EntryEventType,
  extra: {
    failure?: EntryFailureClass | null;
    hiddenMs?: number | null;
    recovery?: { prev: EntryFailureClass | null } | null;
    stall?: EntryStallDetail | null;
    skipReason?: EntryUpdateSkipReason | null;
    netState?: EntryNetState | null;
    netCause?: EntryNetCause | null;
    netDurationMs?: number | null;
  }
): EntryTelemetryEvent {
  state.seq += 1;
  if (ev === "net_notice") state.netNoticeSent += 1;
  else state.entrySent += 1;
  const netDurationMs = ev === "net_notice" ? num(extra.netDurationMs) : undefined;
  return {
    v: ENTRY_TELEMETRY_SCHEMA_VERSION,
    run: state.run,
    seq: state.seq,
    kind,
    ev,
    platform: readPlatform(w),
    appVersion: state.appInfo?.version ?? null,
    appBuild: state.appInfo?.build ?? null,
    webSha: (process.env.NEXT_PUBLIC_WEB_DEPLOY_SHA ?? "").trim() || null,
    entryKind: readEntryKind(w),
    restoreHint: typeof w.__DIBAY_NATIVE_RESTORE_HINT__ === "string" ? w.__DIBAY_NATIVE_RESTORE_HINT__ : null,
    releaseReason: state.releaseReason,
    failure: extra.failure ?? null,
    recovery: extra.recovery ? "after_reload" : "none",
    prevFailure: extra.recovery?.prev ?? null,
    reloads: readReloadCount(),
    ageMs: Math.round(nowMs()),
    hiddenMs: extra.hiddenMs ?? null,
    visible: typeof document !== "undefined" ? document.visibilityState === "visible" : false,
    t: readStages(w),
    ...readShellFields(),
    stall: extra.stall ?? null,
    skipReason: extra.skipReason ?? null,
    netState: extra.netState ?? null,
    netCause: extra.netCause ?? null,
    ...(netDurationMs !== undefined ? { netDurationMs } : {}),
  };
}

function transmit(event: EntryTelemetryEvent): void {
  try {
    const body = JSON.stringify(event);
    const nav = typeof navigator !== "undefined" ? navigator : null;
    if (nav && typeof nav.sendBeacon === "function") {
      if (nav.sendBeacon(ENTRY_TELEMETRY_ENDPOINT, new Blob([body], { type: "text/plain" }))) return;
    }
    if (typeof fetch === "function") {
      void fetch(ENTRY_TELEMETRY_ENDPOINT, {
        method: "POST",
        body,
        keepalive: true,
        credentials: "omit",
        headers: { "content-type": "text/plain" },
      }).catch(() => undefined);
    }
  } catch {
    /* 관측 실패는 무시 */
  }
}

/** 상한은 실제로 보낸 것만 센다 — 진입 기록 6건 · `net_notice` 2건 따로(§7-14) */
function canSend(ev: EntryEventType): boolean {
  if (ev === "net_notice") return state.netNoticeSent < ENTRY_NET_NOTICE_MAX_PER_RUN;
  return state.entrySent < ENTRY_TELEMETRY_MAX_EVENTS_PER_RUN;
}

/** 즉시 보낸다 (새로고침 직전 등 문서가 곧 사라질 때). 앱 정보가 아직 없으면 없는 채로 보낸다. */
function sendNow(kind: EntryEventKind, ev: EntryEventType, extra: Parameters<typeof buildEvent>[3]): void {
  const w = win();
  if (!w || !canSend(ev)) return;
  transmit(buildEvent(w, kind, ev, extra));
}

/** 유휴 시점에 보낸다 (앱 정보를 기다릴 수 있을 때). */
function sendIdle(kind: EntryEventKind, ev: EntryEventType, extra: Parameters<typeof buildEvent>[3]): void {
  const w = win();
  if (!w || !canSend(ev)) return;
  const run = () => {
    void ensureAppInfo(w).then(() => {
      if (!canSend(ev)) return;
      transmit(buildEvent(w, kind, ev, extra));
    });
  };
  try {
    const ric = (w as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
      .requestIdleCallback;
    if (typeof ric === "function") ric(run, { timeout: 3000 });
    else setTimeout(run, 0);
  } catch {
    run();
  }
}

function takePendingRecovery(): { prev: EntryFailureClass | null } | null {
  const raw = readSession(RECOVERY_KEY);
  if (!raw) return null;
  writeSession(RECOVERY_KEY, null);
  if ((ENTRY_FAILURE_CLASSES as readonly string[]).includes(raw)) return { prev: raw as EntryFailureClass };
  return { prev: null };
}

/** 문서(앱 실행)마다 1회 — AppBootProvider 마운트 시. 관측 한도·복귀 감지를 건다. */
export function startEntryTelemetry(): void {
  try {
    const w = win();
    if (!w || state.started) return;
    state.started = true;
    void ensureAppInfo(w);

    setTimeout(() => {
      try {
        if (state.released || state.noReleaseSent) return;
        state.noReleaseSent = true;
        sendIdle("cold", "no_release", {});
      } catch {
        /* ignore */
      }
    }, ENTRY_NO_RELEASE_OBSERVE_MS);

    document.addEventListener("visibilitychange", () => {
      try {
        if (document.visibilityState === "hidden") {
          // 숨김 시간은 벽시계로 잰다 — performance.now() 는 기기 잠자기 동안 멈출 수 있다 (검토 D1 보완).
          state.hiddenAt = Date.now();
          return;
        }
        if (state.hiddenAt == null) return;
        const hiddenMs = Date.now() - state.hiddenAt;
        state.hiddenAt = null;
        state.lastShownAt = Date.now();
        state.lastHiddenMs = hiddenMs;
        if (hiddenMs < ENTRY_RESUME_MIN_HIDDEN_MS) return;
        const now = Date.now();
        if (state.lastResumeSentAt != null && now - state.lastResumeSentAt < ENTRY_RESUME_MIN_GAP_MS) return;
        state.lastResumeSentAt = now;
        sendIdle("resume", "resume", { hiddenMs });
      } catch {
        /* ignore */
      }
    });
  } catch {
    /* 관측 실패는 무시 */
  }
}

/** 시작 화면 해제 신호 (startup-metrics `tryDismissNativeSplash`) — 문서당 1회 기록. */
export function noteEntryReleased(reason: string): void {
  try {
    if (state.released) return;
    state.released = true;
    state.releaseReason = reason;
    state.releaseAt = nowMs();
    sendIdle("cold", "released", { recovery: takePendingRecovery() });
  } catch {
    /* ignore */
  }
}

/**
 * 시작·복귀 중 실패. `chunk_reload` 는 곧 새로고침되므로 즉시 보내고, 다음 문서가 `after_reload` 로 회복 여부를 남긴다.
 */
export function noteEntryFailure(failure: EntryFailureClass): void {
  try {
    const w = win();
    if (!w) return;
    const kind: EntryEventKind = state.released ? "resume" : "cold";
    const hiddenMs = state.lastHiddenMs;
    if (failure === "chunk_reload") {
      writeSession(RECOVERY_KEY, failure);
      writeSession(RELOADS_KEY, String(readReloadCount() + 1));
      sendNow(kind, "failure", { failure, hiddenMs });
      return;
    }
    sendIdle(kind, "failure", { failure, hiddenMs });
  } catch {
    /* ignore */
  }
}

/**
 * 화면 이동·조각 멈춤 (설계 `docs/audit/idle-menu-freeze-design-2026-11-22.md` §S1). 관측 전용 — 동작을 바꾸지 않는다.
 * `reloadFollows` = 곧 문서 이동이 일어난다(nav_stall·nav_watchdog) → 즉시 보내고, 다음 문서가 `after_reload` 로 회복 시각을 남긴다.
 */
export function noteNavigationStall(
  failure: EntryStallFailure,
  info: {
    waitedMs: number;
    target?: string | null;
    result?: EntryStallResult | null;
    waitedOn?: EntryStallWaitedOn | null;
    inflight?: number | null;
    sinceOkMs?: number | null;
    prefetchAborted?: boolean | null;
  },
  opts: { reloadFollows: boolean }
): void {
  try {
    const w = win();
    if (!w) return;
    const kind: EntryEventKind = state.released ? "resume" : "cold";
    const stall: EntryStallDetail = {
      waitedMs: Math.max(0, Math.round(info.waitedMs)),
      sinceShownMs: state.lastShownAt != null ? Math.max(0, Date.now() - state.lastShownAt) : null,
      target: info.target ?? null,
      result: info.result ?? null,
    };
    // 선택 필드는 값이 있을 때만 — 예전 기록과 같은 모양.
    if (info.waitedOn) stall.waitedOn = info.waitedOn;
    if (info.inflight != null) stall.inflight = info.inflight;
    if (info.sinceOkMs != null) stall.sinceOkMs = Math.max(0, Math.round(info.sinceOkMs));
    if (info.prefetchAborted != null) stall.prefetchAborted = info.prefetchAborted;
    if (opts.reloadFollows) writeSession(RECOVERY_KEY, failure);
    sendNow(kind, "failure", { failure, stall, hiddenMs: state.lastHiddenMs });
  } catch {
    /* 관측 실패는 무시 */
  }
}

/** C3 — 새 웹 배포로 안전 새로고침 직전 (곧 문서가 사라지므로 즉시 송신). */
export function noteEntryUpdateReload(): void {
  try {
    sendNow("resume", "update_reload", {});
  } catch {
    /* ignore */
  }
}

/** 새 배포 새로고침을 건너뜀 — 이유와 숨김 시간 (설계 app-entry-reaudit-2026-12-04 10-4 6번). 문서가 남으므로 유휴 때 보낸다 */
export function noteEntryUpdateSkip(reason: EntryUpdateSkipReason, hiddenMs: number | null): void {
  try {
    sendIdle("resume", "update_skip", { skipReason: reason, hiddenMs });
  } catch {
    /* ignore */
  }
}

/** 문서당 `net_notice` 상한 — 계약 값(진입 기록 6건과 따로 센다) */
export { ENTRY_NET_NOTICE_MAX_PER_RUN };

/**
 * 안내 띠 상태 변경 — 상태·원인 (설계 network-error-ui-ssot-audit-2026-12-05 결함 10 · §7-14). 문서가 남으므로 유휴 때 보낸다.
 * 부르는 곳은 `network-health` 하나(상태가 바뀔 때 1번 · 인터넷 없는 동안은 부르지 않음).
 * `durationMs` = 정상 복귀 기록의 문제 구간 길이. 문서당 2건 — 실제로 보낸 것만 센다. 주소·개인정보 없음.
 */
export function noteEntryNetworkNotice(netState: EntryNetState, netCause: EntryNetCause | null, durationMs?: number | null): void {
  try {
    sendIdle(state.lastHiddenMs != null ? "resume" : "cold", "net_notice", {
      netState,
      netCause,
      hiddenMs: state.lastHiddenMs,
      netDurationMs: durationMs ?? null,
    });
  } catch {
    /* ignore */
  }
}

export function resetEntryTelemetryForTests(): void {
  state = freshState();
}
