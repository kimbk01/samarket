/**
 * E-11 (DIPICK 최종 감사) — 목록 화면이 서버 원인 코드(table_missing·supabase_unconfigured·forbidden…)를
 * `load_failed` 하나로 뭉개지 않게 한다. 화면 문구는 `AdminErrorState`·`adminOperatorErrorMessage` 가 코드로 고른다.
 * 코드 모양(소문자·숫자·밑줄)이 아니면(DB 원문 등) 버리고 일반 코드로 바꾼다.
 */
const CODE_RE = /^[a-z][a-z0-9_]{0,63}$/;

export function adminServerErrorCode(json: unknown, httpStatus: number, fallback = "load_failed"): string {
  const raw = json && typeof json === "object" ? (json as { error?: unknown }).error : null;
  if (typeof raw === "string" && CODE_RE.test(raw)) return raw;
  if (httpStatus === 403) return "forbidden";
  return fallback;
}
