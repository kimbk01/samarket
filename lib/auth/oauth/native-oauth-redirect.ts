/** App deep link — AndroidManifest intent-filter + OAuthReturnListener */
export const NATIVE_OAUTH_CALLBACK_URL = "dibay://auth/callback";

import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";

export const WEB_OAUTH_CALLBACK_ORIGIN = "https://samarket.vercel.app";

/**
 * 웹 소셜 로그인이 돌아와도 되는 주소 — 로그인을 **시작한 주소**로 돌아와 그 주소 쿠키로 마무리한다
 * (설계 `docs/marketing/dibay-app-login-design-2026-12-04.md` L1 · Owner 「승인 후 진행」 2026-12-04).
 * 증거: 돌아올 주소가 samarket 으로 고정되어 dibay.app 에서 시작하면 확인 값(PKCE)은 dibay.app 쿠키, 마무리는 samarket 이 됐다.
 * Supabase 「Redirect URLs」에 같은 주소가 허용돼 있어야 한다(설계 L2).
 */
export const WEB_OAUTH_ALLOWED_ORIGINS: readonly string[] = [WEB_OAUTH_CALLBACK_ORIGIN, DIBAY_PUBLIC_WEB_ORIGIN];

/** 웹 로그인 돌아올 주소 — 요청 주소가 허용 목록이면 그 주소, 아니면 지금처럼 samarket(로컬 개발·미리보기 주소 동작 그대로) */
export function resolveWebOAuthCallbackOrigin(requestOrigin: string | null | undefined): string {
  const o = (requestOrigin ?? "").trim().replace(/\/+$/, "");
  return WEB_OAUTH_ALLOWED_ORIGINS.includes(o) ? o : WEB_OAUTH_CALLBACK_ORIGIN;
}

/**
 * Supabase OAuth redirectTo for native (Custom Tab).
 * Chrome Custom Tabs reliably load https; JS on this page hands off to dibay://.
 */
export const NATIVE_OAUTH_CAPACITOR_RETURN_PATH = "/auth/oauth/capacitor-return";

export function isNativeOAuthSupabaseRedirectUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === WEB_OAUTH_CALLBACK_ORIGIN
      && parsed.pathname === NATIVE_OAUTH_CAPACITOR_RETURN_PATH
    );
  } catch {
    return false;
  }
}

export function buildNativeOAuthAppCallbackUrl(search: string, hash: string): string {
  return `${NATIVE_OAUTH_CALLBACK_URL}${search}${hash}`;
}
