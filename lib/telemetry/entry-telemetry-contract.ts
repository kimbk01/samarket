/**
 * C8 — 앱 진입·복귀 계측 계약 (클라이언트·서버 공용, 순수 함수).
 * 근거: docs/audit/app-entry-resume-stabilization-plan-2026-11-08.md §4 C8 (Owner 「Phase 1 승인」 2026-11-08).
 *
 * 금지: 토큰·사용자 ID·이메일·IP·URL 쿼리·User-Agent 수집. 이벤트는 화이트리스트 필드만 통과한다.
 * 저장: DB 0 — 수집 API 가 Vercel 로그 1줄(`[dibay-entry]`)만 남긴다.
 */

export const ENTRY_TELEMETRY_SCHEMA_VERSION = 1;
export const ENTRY_TELEMETRY_ENDPOINT = "/api/telemetry/entry";
export const ENTRY_TELEMETRY_LOG_TAG = "[dibay-entry]";
/** 요청 본문 상한 (바이트). 넘으면 버린다. */
export const ENTRY_TELEMETRY_MAX_BODY_BYTES = 4096;
/** 실행(문서) 1개당 보낼 수 있는 이벤트 수 상한 (`net_notice` 제외 — 아래 별도 상한). */
export const ENTRY_TELEMETRY_MAX_EVENTS_PER_RUN = 6;
/**
 * 실행(문서) 1개당 `net_notice` 상한 — 진입 기록 6건과 따로 센다(감사 2차 §7-14 · 2026-12-05: 띠 기록이 실패 기록 자리를 쓰던 결함).
 * 클라이언트 송신·서버 수집 상한 모두 이 값.
 */
export const ENTRY_NET_NOTICE_MAX_PER_RUN = 2;
/** 문서 안 순번(seq) 상한 — 진입 기록과 `net_notice` 가 같은 순번을 쓴다 */
export const ENTRY_TELEMETRY_MAX_SEQ = ENTRY_TELEMETRY_MAX_EVENTS_PER_RUN + ENTRY_NET_NOTICE_MAX_PER_RUN;

export const ENTRY_EVENT_KINDS = ["cold", "resume"] as const;
export type EntryEventKind = (typeof ENTRY_EVENT_KINDS)[number];

/**
 * released = 시작 화면 해제 · failure = 시작/복귀 중 실패 · no_release = 해제 신호 없이 관측 한도 경과 · resume = 복귀 ·
 * update_reload = 복귀 시 새 웹 배포로 안전 새로고침 (C3, lib/startup/web-version-resume.client.ts) ·
 * update_skip = 복귀 때 새 배포가 있는데(또는 확인 실패) 새로고침하지 않음 — 이유는 `skipReason`
 *   (설계 `app-entry-reaudit-2026-12-04` 10-4 6번 · 재감사 E6: 실제 복귀 2건에서 새로고침이 없었는데 이유 기록이 없었다).
 *   DB 저장 없음(실패 이벤트가 아님) — Vercel 로그 줄만.
 * net_notice = 네트워크 안내 띠 상태가 바뀜 — 상태는 `netState`, 원인은 `netCause`. 정상 복귀 때 1건은 `netState` = 직전 문제 상태,
 *   `netDurationMs` = 문제 구간 길이(감사 2차 §7-14 — 인터넷이 없는 동안은 보내지 않고 복귀 때 모아 보냄).
 *   (설계 `network-error-ui-ssot-audit-2026-12-05` §2 결함 10 — 띠가 언제 왜 떴는지 운영 기록이 없었다). DB 저장 없음 — Vercel 로그 줄만.
 */
export const ENTRY_EVENT_TYPES = ["released", "failure", "no_release", "resume", "update_reload", "update_skip", "net_notice"] as const;
export type EntryEventType = (typeof ENTRY_EVENT_TYPES)[number];

export const ENTRY_PLATFORMS = ["android", "ios", "web"] as const;
export type EntryPlatform = (typeof ENTRY_PLATFORMS)[number];

/**
 * pre_hydration_chunk = React 마운트 전 번들·청크 실패 (루트 초기 가드, lib/startup/pre-hydration-guard-script.ts).
 * 이동 멈춤 3종 (설계 `docs/audit/idle-menu-freeze-design-2026-11-22.md` §S1):
 * - nav_stall = 화면 이동 요청(RSC)이 상한 안에 응답하지 않아 중단 → Next 가 문서 이동으로 넘김
 * - nav_watchdog = 하단 탭 감시가 끝나지 않은 이동을 문서 이동으로 바꿈
 * - chunk_stall = JS·CSS 조각 받기가 상한을 넘김 (관찰만 — 동작 변경 없음)
 * DB `failure` 열은 값 제한이 없어 마이그레이션이 필요 없다 (운영 제약 = ev·kind·platform 만, 2026-11-22 조회).
 */
export const ENTRY_FAILURE_CLASSES = [
  "chunk_reload",
  "error_boundary",
  "global_error",
  "pre_hydration_chunk",
  "nav_stall",
  "nav_watchdog",
  "chunk_stall",
  /** 화면 틀 안 오류 화면(`app/(main)/error.tsx`) — 설계 app-resume-nav-flicker 2-5 · 4단계(실패 위치) */
  "segment_error",
  /** 메신저 오류 화면(`community-messenger/error.tsx`) */
  "messenger_error",
  /** 셸 지연 조각 오류 경계(`ShellLazyPieceBoundary`) — 그 조각만 비움 */
  "shell_piece_error",
  /** 인터넷 검증 안 되는 망에서 화면 이동 보류(동작 무변경 · 기록만, 설계 1-5) */
  "nav_held",
] as const;
export type EntryFailureClass = (typeof ENTRY_FAILURE_CLASSES)[number];

export const ENTRY_STALL_FAILURES = ["nav_stall", "nav_watchdog", "chunk_stall"] as const;
export type EntryStallFailure = (typeof ENTRY_STALL_FAILURES)[number];

/**
 * 멈춤의 끝.
 * - chunk_stall: load·error = 늦게라도 끝남 · pending = 끝나기 전에 문서가 사라짐
 * - nav_watchdog: rsc_aborted = 진행 중인 이동 요청(RSC)을 끊어 Next 가 문서 이동 ·
 *   doc_nav = 진행 중인 이동 요청이 없어 감시가 직접 문서 이동(요청은 끝났는데 화면이 안 바뀜·통화 중 관문 꺼짐) ·
 *   router_retry = 목표 허브 보관 화면이 보이는 중이라 문서 이동 대신 같은 주소로 화면 이동을 1번 다시 함
 *   (설계 `app-resume-nav-flicker-design-2026-12-04` 1-3)
 */
export const ENTRY_STALL_RESULTS = ["load", "error", "pending", "rsc_aborted", "doc_nav", "router_retry"] as const;
export type EntryStallResult = (typeof ENTRY_STALL_RESULTS)[number];

/**
 * 멈춤 상세 — 멈춤 실패 3종에서만 채운다. DB 는 `stages` jsonb 의 `stall` 키에 함께 보존한다(열 추가 없음).
 * waitedMs = 멈춘 시간 · sinceShownMs = 마지막으로 화면이 다시 보인 뒤 지난 시간(방치 연관, 숨긴 적 없으면 null) ·
 * target = 하단 탭 허브 id 또는 other(주소 미수집) · result = 멈춤의 끝(조각 멈춤·하단 탭 감시).
 */
export type EntryStallDetail = {
  waitedMs: number;
  sinceShownMs: number | null;
  target: string | null;
  result: EntryStallResult | null;
  /**
   * 무엇을 기다리다 멈췄나 (설계 `app-resume-nav-flicker-design-2026-12-04` 4단계 — 감사 A3·A8 판정):
   * navigation = 화면 이동 요청 · prefetch_head = 전체 미리받기 응답 머리 전 · after_head = 요청은 머리를 받았는데 화면이 안 바뀜
   * (미리받기 본문 멈춤·그리기 대기). 모르면 null.
   */
  waitedOn?: EntryStallWaitedOn | null;
  /** 멈춘 순간 진행 중인 같은 출처 요청 수 */
  inflight?: number | null;
  /** 마지막 같은 출처 성공 응답 뒤 지난 시간 */
  sinceOkMs?: number | null;
  /** 이 이동에서 누를 때 전체 미리받기를 끊었나(설계 1-1) */
  prefetchAborted?: boolean | null;
};

export const ENTRY_STALL_WAITED_ON = ["navigation", "prefetch_head", "after_head"] as const;
export type EntryStallWaitedOn = (typeof ENTRY_STALL_WAITED_ON)[number];

/**
 * 새 배포 새로고침을 건너뛴 이유 (`update_skip` 에서만).
 * hidden = 화면 안 보임 · call = 내 통화 · editing = 입력 중 · modal = 열린 모달 · interacted = 복귀 뒤 누름 ·
 * navigating = 화면 이동 중(보류 포함) · file_chooser = 파일 고르기 · query = 허브 주소에 하위 화면 값 · not_hub = 허브 목록 화면 아님 ·
 * fetch_failed = 새 배포 확인 요청 실패
 */
export const ENTRY_UPDATE_SKIP_REASONS = [
  "hidden",
  "call",
  "editing",
  "modal",
  "interacted",
  "navigating",
  "file_chooser",
  "query",
  "not_hub",
  "fetch_failed",
] as const;
export type EntryUpdateSkipReason = (typeof ENTRY_UPDATE_SKIP_REASONS)[number];

/** 안내 띠 상태 (`net_notice` 에서만) — `lib/net/network-health.client.ts` `NetworkHealthState` 와 같은 값 */
export const ENTRY_NET_STATES = ["ok", "device_offline", "device_unstable", "dibay_unreachable"] as const;
export type EntryNetState = (typeof ENTRY_NET_STATES)[number];
/** 안내 띠 상태 변경 원인 (`net_notice` 에서만) — `NetworkHealthCause` 와 같은 값 */
export const ENTRY_NET_CAUSES = ["stall", "network", "device", "recheck", "online", "request"] as const;
export type EntryNetCause = (typeof ENTRY_NET_CAUSES)[number];

export const ENTRY_RECOVERY = ["none", "after_reload"] as const;
export type EntryRecovery = (typeof ENTRY_RECOVERY)[number];

/** 단계 시각 키 — 값은 문서 시작(performance.timeOrigin) 기준 ms. */
export const ENTRY_STAGE_KEYS = [
  "nativeStart",
  "webviewReady",
  "firstHtml",
  "responseStart",
  "domInteractive",
  "reactMounted",
  "firstPaint",
  "shellReady",
  "visualReady",
  "release",
] as const;
export type EntryStageKey = (typeof ENTRY_STAGE_KEYS)[number];
export type EntryStages = Partial<Record<EntryStageKey, number>>;

export type EntryTelemetryEvent = {
  v: number;
  /** 문서 1개당 무작위 실행 ID — 사용자와 연결하지 않는다. */
  run: string;
  seq: number;
  kind: EntryEventKind;
  ev: EntryEventType;
  platform: EntryPlatform;
  appVersion: string | null;
  appBuild: string | null;
  webSha: string | null;
  entryKind: string | null;
  restoreHint: string | null;
  releaseReason: string | null;
  failure: EntryFailureClass | null;
  recovery: EntryRecovery;
  prevFailure: EntryFailureClass | null;
  /** 같은 탭 세션에서 청크 실패로 새로고침한 횟수 (무한 새로고침 감지). */
  reloads: number;
  ageMs: number;
  hiddenMs: number | null;
  visible: boolean;
  t: EntryStages;
  /**
   * D3 (2026-11-19, `docs/audit/mac-bottom-nav-device-class-2026-11-19.md`) — 보낼 때의 기기 판정·메뉴 형태·창 폭.
   * 셸이 아직 없으면 null. DB 저장 열은 없고 Vercel 로그 줄에만 남는다.
   */
  deviceClass: string | null;
  deviceClassSource: string | null;
  nav: EntryNavKind | null;
  usableWidth: number | null;
  /** 멈춤 실패 3종에서만 — 그 밖에는 null */
  stall: EntryStallDetail | null;
  /** `update_skip` 에서만 — 그 밖에는 null */
  skipReason: EntryUpdateSkipReason | null;
  /** `net_notice` 에서만 — 그 밖에는 null */
  netState: EntryNetState | null;
  netCause: EntryNetCause | null;
  /** `net_notice` 정상 복귀 기록에서만 — 문제 구간 길이(ms). 없으면 필드 없음 */
  netDurationMs?: number;
};

export const ENTRY_NAV_KINDS = ["rail", "bottom"] as const;
export type EntryNavKind = (typeof ENTRY_NAV_KINDS)[number];

/** 시작 단계 시각(문서 시작 기준) 상한 — 시작 과정은 1시간을 넘지 않는다. 넘는 값은 그 단계만 버린다. */
const MAX_STAGE_MS = 3_600_000;
/**
 * 문서 나이(ageMs)·숨김 시간(hiddenMs) 상한 7일 — 넘으면 버리지 않고 상한값으로 고정한다.
 * (2026-11-08 검토 D1: 1시간 상한에서 이벤트 전체를 버려, 정작 재려던 장시간 사용·복귀 이벤트가 사라졌다.)
 * DB 열이 integer(최대 약 24.8일)라 7일로 둔다.
 */
export const ENTRY_TELEMETRY_MAX_DURATION_MS = 7 * 24 * 3_600_000;
const TOKEN_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

function asEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

function asToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim();
  return TOKEN_RE.test(s) ? s : null;
}

function asMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0 || value > MAX_STAGE_MS) return null;
  return Math.round(value);
}

/** 기간 값 — 음수·숫자 아님은 null, 상한 초과는 상한으로 고정(버리지 않음). */
function asDurationMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.round(Math.min(value, ENTRY_TELEMETRY_MAX_DURATION_MS));
}

function asStall(value: unknown, failure: EntryFailureClass | null): EntryStallDetail | null {
  if (!failure || !(ENTRY_STALL_FAILURES as readonly string[]).includes(failure)) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  const waitedMs = asDurationMs(r.waitedMs);
  if (waitedMs == null) return null;
  const out: EntryStallDetail = {
    waitedMs,
    sinceShownMs: asDurationMs(r.sinceShownMs),
    target: asToken(r.target),
    result: asEnum(r.result, ENTRY_STALL_RESULTS),
  };
  // 선택 필드는 값이 있을 때만 남긴다 — 예전 기록과 같은 모양 유지.
  const waitedOn = asEnum(r.waitedOn, ENTRY_STALL_WAITED_ON);
  if (waitedOn) out.waitedOn = waitedOn;
  const inflight = asCount(r.inflight, 1000);
  if (inflight != null) out.inflight = inflight;
  const sinceOkMs = asDurationMs(r.sinceOkMs);
  if (sinceOkMs != null) out.sinceOkMs = sinceOkMs;
  if (typeof r.prefetchAborted === "boolean") out.prefetchAborted = r.prefetchAborted;
  return out;
}

function asCount(value: unknown, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < 0 || value > max) return null;
  return value;
}

/**
 * 받은 값을 계약 필드만 남겨 정규화한다. 필수 필드가 틀리면 null (기록하지 않음).
 * 알 수 없는 필드는 모두 버린다 — 개인정보가 섞여 들어올 경로를 막는다.
 */
export function sanitizeEntryTelemetryEvent(raw: unknown): EntryTelemetryEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== ENTRY_TELEMETRY_SCHEMA_VERSION) return null;
  const run = asToken(r.run);
  const seq = asCount(r.seq, ENTRY_TELEMETRY_MAX_SEQ);
  const kind = asEnum(r.kind, ENTRY_EVENT_KINDS);
  const ev = asEnum(r.ev, ENTRY_EVENT_TYPES);
  const platform = asEnum(r.platform, ENTRY_PLATFORMS);
  const ageMs = asDurationMs(r.ageMs);
  if (!run || seq == null || !kind || !ev || !platform || ageMs == null) return null;

  const t: EntryStages = {};
  if (r.t && typeof r.t === "object" && !Array.isArray(r.t)) {
    const rt = r.t as Record<string, unknown>;
    for (const key of ENTRY_STAGE_KEYS) {
      const ms = asMs(rt[key]);
      if (ms != null) t[key] = ms;
    }
  }

  const failure = asEnum(r.failure, ENTRY_FAILURE_CLASSES);
  const netDurationMs = ev === "net_notice" ? asDurationMs(r.netDurationMs) : null;
  return {
    v: ENTRY_TELEMETRY_SCHEMA_VERSION,
    run,
    seq,
    kind,
    ev,
    platform,
    appVersion: asToken(r.appVersion),
    appBuild: asToken(r.appBuild),
    webSha: asToken(r.webSha),
    entryKind: asToken(r.entryKind),
    restoreHint: asToken(r.restoreHint),
    releaseReason: asToken(r.releaseReason),
    failure,
    recovery: asEnum(r.recovery, ENTRY_RECOVERY) ?? "none",
    prevFailure: asEnum(r.prevFailure, ENTRY_FAILURE_CLASSES),
    reloads: asCount(r.reloads, 1000) ?? 0,
    ageMs,
    hiddenMs: asDurationMs(r.hiddenMs),
    visible: r.visible === true,
    t,
    deviceClass: asToken(r.deviceClass),
    deviceClassSource: asToken(r.deviceClassSource),
    nav: asEnum(r.nav, ENTRY_NAV_KINDS),
    usableWidth: asCount(r.usableWidth, 20_000),
    stall: asStall(r.stall, failure),
    skipReason: ev === "update_skip" ? asEnum(r.skipReason, ENTRY_UPDATE_SKIP_REASONS) : null,
    netState: ev === "net_notice" ? asEnum(r.netState, ENTRY_NET_STATES) : null,
    netCause: ev === "net_notice" ? asEnum(r.netCause, ENTRY_NET_CAUSES) : null,
    ...(netDurationMs != null ? { netDurationMs } : {}),
  };
}
