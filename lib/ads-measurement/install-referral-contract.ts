/**
 * 설치 출처 「첫 실행 때 저장」 계약 (클라이언트·서버 공용, 순수 함수).
 * 설계 `docs/audit/install-referral-first-open-design-2026-12-02.md` (Owner 「권장안대로 구현」 2026-12-02).
 *
 * 출처 분류는 기존 `install-source.ts` 단일 정의를 그대로 쓴다(규칙을 새로 만들지 않는다).
 */

export const INSTALL_REFERRAL_ENDPOINT = "/api/telemetry/install-referral";
export const INSTALL_REFERRAL_LINK_ENDPOINT = "/api/telemetry/install-referral/link";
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
