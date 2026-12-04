/**
 * 설치 출처 「첫 실행 때 저장」 계약 (클라이언트·서버 공용, 순수 함수).
 * 설계 `docs/audit/install-referral-first-open-design-2026-12-02.md` (Owner 「권장안대로 구현」 2026-12-02).
 *
 * 출처 분류는 기존 `install-source.ts` 단일 정의를 그대로 쓴다(규칙을 새로 만들지 않는다).
 */

export const INSTALL_REFERRAL_ENDPOINT = "/api/telemetry/install-referral";
export const INSTALL_REFERRAL_LINK_ENDPOINT = "/api/telemetry/install-referral/link";
/** 설치 단계 기록 — 설계 `docs/marketing/install-funnel-measurement-design-2026-12-04.md` M2 */
export const INSTALL_REFERRAL_STEP_ENDPOINT = "/api/telemetry/install-referral/step";
export const INSTALL_REFERRAL_MAX_BODY_BYTES = 6 * 1024;
/** 연결(로그인) 안 된 행 보관 기간 — Owner 결정 3 「권장 90일」 2026-12-02 */
export const INSTALL_REFERRAL_UNLINKED_RETENTION_DAYS = 90;

const INSTALL_KEY_RE = /^ik_[A-Za-z0-9]{32}$/;

export function isInstallKey(value: unknown): value is string {
  return typeof value === "string" && INSTALL_KEY_RE.test(value);
}

export function createInstallKey(random: () => number = Math.random): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "ik_";
  for (let i = 0; i < 32; i++) out += chars[Math.floor(random() * chars.length)];
  return out;
}

export type InstallReferralBody = {
  installKey: string;
  platform: "android" | "ios";
  available: boolean;
  referrer: string;
  referrerClickTs: unknown;
  installBeginTs: unknown;
  appVersion: string | null;
};

/** 본문 정규화 — 키·플랫폼이 틀리면 null(기록하지 않음). 리퍼러는 분류 함수가 다시 자른다. */
export function sanitizeInstallReferralBody(raw: unknown): InstallReferralBody | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isInstallKey(r.install_key)) return null;
  const platform = r.platform === "android" || r.platform === "ios" ? r.platform : null;
  if (!platform) return null;
  const appVersion = typeof r.app_version === "string" && r.app_version.trim() ? r.app_version.trim().slice(0, 40) : null;
  return {
    installKey: r.install_key,
    platform,
    available: r.available === true,
    referrer: typeof r.referrer === "string" ? r.referrer.slice(0, 4096) : "",
    referrerClickTs: r.referrer_click_ts ?? null,
    installBeginTs: r.install_begin_ts ?? null,
    appVersion,
  };
}

/**
 * 설치 1건 단위 「첫 화면 → 로그인」 단계 (설계 `docs/marketing/install-funnel-measurement-design-2026-12-04.md`, Owner 「승인 후 구현」 2026-12-04).
 * 각 단계는 설치당 처음 1번만 — 서버는 열이 비어 있을 때만 채운다.
 */
export const INSTALL_FUNNEL_STEPS = ["first_nav", "login_prompt", "login_start", "login_fail", "return_open"] as const;
export type InstallFunnelStep = (typeof INSTALL_FUNNEL_STEPS)[number];

/** 단계 → 시각 열 · 이름표 열 */
export const INSTALL_FUNNEL_STEP_COLUMNS: Record<InstallFunnelStep, { at: string; detail: string | null }> = {
  first_nav: { at: "first_nav_at", detail: null },
  login_prompt: { at: "login_prompt_at", detail: "login_prompt_reason" },
  login_start: { at: "login_start_at", detail: "login_start_method" },
  login_fail: { at: "login_fail_at", detail: "login_fail_result" },
  return_open: { at: "return_open_at", detail: null },
};

const PROMPT_REASON_RE = /^[a-z_]{1,40}$/;
const LOGIN_METHODS = new Set(["google", "kakao", "apple", "naver", "password"]);
const FAIL_RESULTS = new Set(["fail", "cancel"]);

export type InstallFunnelStepBody = { installKey: string; step: InstallFunnelStep; detail: string | null };

/** 이름표 정규화 — 단계마다 허용 값만(DB check 와 같음). 틀리면 undefined(기록 안 함) */
export function normalizeInstallFunnelDetail(step: InstallFunnelStep, detail: unknown): string | null | undefined {
  const col = INSTALL_FUNNEL_STEP_COLUMNS[step].detail;
  if (!col) return null;
  const v = typeof detail === "string" ? detail.trim().toLowerCase() : "";
  if (step === "login_prompt") return PROMPT_REASON_RE.test(v) ? v : undefined;
  if (step === "login_start") return LOGIN_METHODS.has(v) ? v : undefined;
  return FAIL_RESULTS.has(v) ? v : undefined;
}

export function sanitizeInstallFunnelStepBody(raw: unknown): InstallFunnelStepBody | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isInstallKey(r.install_key)) return null;
  const step = (INSTALL_FUNNEL_STEPS as readonly unknown[]).includes(r.step) ? (r.step as InstallFunnelStep) : null;
  if (!step) return null;
  const detail = normalizeInstallFunnelDetail(step, r.detail);
  if (detail === undefined) return null;
  return { installKey: r.install_key, step, detail };
}

/** 필리핀 날짜(YYYY-MM-DD) — 「다시 옴」 판정용 */
export function manilaDayKey(ms: number): string {
  return new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** 오늘(필리핀) 0시의 UTC 시각 — 서버가 「첫 실행이 오늘 전」만 채우는 조건 */
export function manilaStartOfDayIso(ms: number): string {
  return new Date(`${manilaDayKey(ms)}T00:00:00+08:00`).toISOString();
}
