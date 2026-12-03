import type { NextRequest } from "next/server";
import { cookieNamesHaveSupabaseSession } from "@/lib/auth/supabase-session-cookie-name";

/**
 * Supabase 세션 쿠키(`sb-<ref>-auth-token` · 청크 `….auth-token.0` · 구버전 `supabase.auth.token`) 존재 여부.
 * PKCE `…-code-verifier` 만 있는 요청은 로그인 진행 중일 뿐 세션이 아니므로 제외한다.
 * 쿠키 이름만 본다 — 검증은 하지 않는다 (identity 확정은 getClaims/getUser). 이름 규칙 = `supabase-session-cookie-name.ts`.
 */
export function requestHasSupabaseSessionCookie(request: NextRequest): boolean {
  return cookieNamesHaveSupabaseSession(request.cookies.getAll().map((c) => c.name));
}
