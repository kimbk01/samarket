/**
 * 가입 약관 화면 흐름 기록 계약 (클라이언트·서버 공용, 순수 함수).
 * 근거: docs/audit/signup-terms-dropoff-audit-design-2026-12-02.md S1 (Owner 「네, 3개 구현」 2026-12-02).
 *
 * 목적: 약관 화면에서 어디서 빠지는지(표시 → 전체 동의 → 생년월일 → 저장 → 거절/완료/떠남)를 Vercel 로그 1줄로 남긴다.
 * 금지: 사용자 ID·이메일·생년월일 값·IP·User-Agent. 화이트리스트 필드만 통과한다.
 */

export const SIGNUP_TERMS_TELEMETRY_SCHEMA_VERSION = 1;
export const SIGNUP_TERMS_TELEMETRY_ENDPOINT = "/api/telemetry/signup-terms";
export const SIGNUP_TERMS_TELEMETRY_LOG_TAG = "[signup-terms]";
export const SIGNUP_TERMS_TELEMETRY_MAX_BODY_BYTES = 1024;
/** 화면 머문 시간 상한 24시간 — 넘으면 상한값. */
export const SIGNUP_TERMS_MAX_ELAPSED_MS = 24 * 3_600_000;

/**
 * shown = 화면 표시 · all_on = 「전체 동의」 켬 · dob_done = 생년월일 3칸 다 고름 · submit = 저장 누름
 * rejected = 저장 거절(화면 검사·서버 응답) · saved = 저장 완료 · exit_cancel = 「가입 취소」 누름
 * leave = 저장 없이 화면을 벗어남(다른 화면 이동·앱 숨김 뒤 닫힘)
 */
export const SIGNUP_TERMS_EVENTS = [
  "shown",
  "all_on",
  "dob_done",
  "submit",
  "rejected",
  "saved",
  "exit_cancel",
  "leave",
] as const;
export type SignupTermsEventName = (typeof SIGNUP_TERMS_EVENTS)[number];

/** new = 신규 가입 · reconsent = 약관 개정 재동의 · age = 나이 확인만 */
export const SIGNUP_TERMS_SCREEN_KINDS = ["new", "reconsent", "age"] as const;
export type SignupTermsScreenKind = (typeof SIGNUP_TERMS_SCREEN_KINDS)[number];

export type SignupTermsTelemetryEvent = {
  v: number;
  /** 화면 1회 무작위 ID (`st_…`) — 사용자와 연결하지 않는다. */
  flowId: string;
  ev: SignupTermsEventName;
  kind: SignupTermsScreenKind;
  /** rejected 사유 (예: both_required·dob_required·consent_version_stale·save_failed) */
  code: string | null;
  /** 화면 표시부터 이 이벤트까지 걸린 시간 */
  elapsedMs: number;
  platform: string;
};

const TOKEN_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const FLOW_ID_RE = /^st_[A-Za-z0-9]{6,32}$/;

function asToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim();
  return TOKEN_RE.test(s) ? s : null;
}

function asEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** 계약 필드만 남겨 정규화. 필수 필드가 틀리면 null (기록하지 않음). 알 수 없는 필드는 버린다. */
export function sanitizeSignupTermsTelemetryEvent(raw: unknown): SignupTermsTelemetryEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== SIGNUP_TERMS_TELEMETRY_SCHEMA_VERSION) return null;
  const flowId = typeof r.flowId === "string" && FLOW_ID_RE.test(r.flowId) ? r.flowId : null;
  const ev = asEnum(r.ev, SIGNUP_TERMS_EVENTS);
  const kind = asEnum(r.kind, SIGNUP_TERMS_SCREEN_KINDS);
  const platform = asToken(r.platform);
  const elapsed =
    typeof r.elapsedMs === "number" && Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0
      ? Math.round(Math.min(r.elapsedMs, SIGNUP_TERMS_MAX_ELAPSED_MS))
      : null;
  if (!flowId || !ev || !kind || !platform || elapsed == null) return null;
  return {
    v: SIGNUP_TERMS_TELEMETRY_SCHEMA_VERSION,
    flowId,
    ev,
    kind,
    code: asToken(r.code),
    elapsedMs: elapsed,
    platform,
  };
}
