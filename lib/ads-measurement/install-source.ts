/**
 * 가입자 설치 출처(어느 광고에서 왔는지) — 리퍼러 파싱·출처 분류 단일 정의.
 * 설계 `docs/audit/install-attribution-design-2026-11-30.md` (Owner 「승인, 진행해」 2026-11-30).
 *
 * - 입력 = Android Google Play 설치 리퍼러 문자열(예: `utm_source=google-play&utm_medium=organic`).
 * - 저장하는 값 = utm 4개(각 120자) + gclid 「있음/없음」. 클릭 ID 값·리퍼러 원문은 저장하지 않는다.
 * - 분류 규칙은 서버에만 둔다 — 규칙을 바꿔도 앱을 다시 낼 필요가 없다.
 */

export const INSTALL_SOURCE_VALUES = [
  "google_ads",
  "meta",
  "tiktok",
  "organic",
  "other",
  "ios_unknown",
  "unavailable",
] as const;
export type InstallSource = (typeof INSTALL_SOURCE_VALUES)[number];

export const INSTALL_SOURCE_UTM_MAX = 120;
export const INSTALL_REFERRER_MAX = 1024;

export type ParsedInstallReferrer = {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  hasGclid: boolean;
};

const EMPTY: ParsedInstallReferrer = {
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
  utmContent: null,
  hasGclid: false,
};

function clean(v: string | null): string | null {
  if (v == null) return null;
  const t = v.trim().slice(0, INSTALL_SOURCE_UTM_MAX);
  return t ? t : null;
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v.replace(/\+/g, " "));
  } catch {
    return v;
  }
}

/** 리퍼러 문자열 → utm 4개 + gclid 여부. 빈 값·깨진 값은 모두 null. */
export function parseInstallReferrer(raw: unknown): ParsedInstallReferrer {
  if (typeof raw !== "string") return { ...EMPTY };
  const s = raw.trim().slice(0, INSTALL_REFERRER_MAX);
  if (!s) return { ...EMPTY };
  // 한 번 더 인코딩된 리퍼러(utm_source%3D...)도 받는다
  const text = !s.includes("=") && /%3d/i.test(s) ? safeDecode(s) : s;
  const map = new Map<string, string>();
  for (const part of text.split("&")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const k = safeDecode(part.slice(0, i)).trim().toLowerCase();
    if (!k || map.has(k)) continue;
    map.set(k, safeDecode(part.slice(i + 1)));
  }
  const gclid = map.get("gclid");
  return {
    utmSource: clean(map.get("utm_source") ?? null),
    utmMedium: clean(map.get("utm_medium") ?? null),
    utmCampaign: clean(map.get("utm_campaign") ?? null),
    utmContent: clean(map.get("utm_content") ?? null),
    hasGclid: typeof gclid === "string" && gclid.trim().length > 0,
  };
}

/**
 * 앱이 보낼지 정하는 기준 — 일시 실패(시간 초과·연결 끊김·서비스 일시 불가 등)는 보내지 않고 다음에 다시 읽는다.
 * 처음 값을 지키는 표라 일시 실패를 「unavailable」로 굳히면 안 된다(재감사 2026-11-30 #1).
 * 보내는 실패 = iOS · FEATURE_NOT_SUPPORTED(2) · DEVELOPER_ERROR(3) 처럼 다시 해도 같은 것뿐.
 */
export function shouldReportInstallReferrer(result: { available?: unknown; reason?: unknown } | null | undefined): boolean {
  if (!result) return false;
  if (result.available === true) return true;
  return result.reason === "ios" || result.reason === "response_2" || result.reason === "response_3";
}

/** 플랫폼 + 리퍼러 → 출처 */
export function classifyInstallSource(input: {
  platform: "android" | "ios";
  available: boolean;
  parsed: ParsedInstallReferrer;
}): InstallSource {
  if (input.platform === "ios") return "ios_unknown";
  if (!input.available) return "unavailable";
  const p = input.parsed;
  const src = (p.utmSource ?? "").toLowerCase();
  const med = (p.utmMedium ?? "").toLowerCase();
  if (p.hasGclid) return "google_ads";
  if (/(^|[^a-z])(facebook|instagram|meta|fb|ig)([^a-z]|$)/.test(src) || src.includes("facebook") || src.includes("instagram")) {
    return "meta";
  }
  if (src.includes("tiktok")) return "tiktok";
  if (src === "google" && (med === "cpc" || med === "paid")) return "google_ads";
  const unset = (v: string) => !v || v === "(not set)" || v === "(not%20set)";
  if (src === "google-play" && (med === "organic" || unset(med))) return "organic";
  if (unset(src) && unset(med) && unset((p.utmCampaign ?? "").toLowerCase()) && !p.utmContent) return "organic";
  return "other";
}

/** 초(Play 리퍼러 타임스탬프) → ISO. 0·음수·비정상은 null */
export function epochSecondsToIso(v: unknown): string | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  // 2020-01-01 ~ 2100-01-01 사이만
  if (n < 1577836800 || n > 4102444800) return null;
  return new Date(Math.floor(n) * 1000).toISOString();
}
