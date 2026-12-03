/**
 * Supabase 세션 쿠키 이름 판정 — 단일 정의 (`sb-<ref>-auth-token` · 청크 `….auth-token.0` · 구버전 `supabase.auth.token`).
 * PKCE `…-code-verifier` 만 있는 요청은 로그인 진행 중일 뿐 세션이 아니므로 제외한다.
 * 쿠키 이름만 본다 — 검증은 하지 않는다. `next` 의존 없음(proxy·서버 화면·시험 공용).
 */
export function isSupabaseSessionCookieName(name: string): boolean {
  if (name.startsWith("sb-") && name.includes("auth-token") && !name.includes("code-verifier")) return true;
  return name === "supabase.auth.token" || name.startsWith("supabase.auth.token.");
}

export function cookieNamesHaveSupabaseSession(names: Iterable<string>): boolean {
  for (const name of names) {
    if (isSupabaseSessionCookieName(name)) return true;
  }
  return false;
}
