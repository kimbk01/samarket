import { createServerClient } from "@supabase/ssr";
import { sanitizeSupabaseAuthCookiesForServer } from "@/lib/supabase/sanitize-supabase-auth-cookies";
import { sanitizeNextPath } from "@/lib/auth/safe-next-path";
import {
  NATIVE_OAUTH_CAPACITOR_RETURN_PATH,
  NATIVE_OAUTH_CALLBACK_URL,
  WEB_OAUTH_CALLBACK_ORIGIN,
  resolveWebOAuthCallbackOrigin,
} from "@/lib/auth/oauth/native-oauth-redirect";

export {
  NATIVE_OAUTH_CALLBACK_URL,
  NATIVE_OAUTH_CAPACITOR_RETURN_PATH,
  WEB_OAUTH_CALLBACK_ORIGIN,
} from "@/lib/auth/oauth/native-oauth-redirect";

export const SUPABASE_OAUTH_PROVIDER_SET = new Set(["google", "kakao", "apple"]);
const KAKAO_SCOPE = "profile_nickname profile_image";

export type SupabaseOAuthProvider = "google" | "kakao" | "apple";

export type OAuthCookieStore = {
  getAll(): { name: string; value: string }[];
  setAll(
    cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[],
  ): void;
};

export type SupabaseOAuthStartSuccess = {
  ok: true;
  authorizeUrl: string;
  provider: SupabaseOAuthProvider;
  redirectTo: string;
};

export type SupabaseOAuthStartFailure = {
  ok: false;
  errorCode: string;
  message: string;
  status: number;
};

export type SupabaseOAuthStartResult = SupabaseOAuthStartSuccess | SupabaseOAuthStartFailure;

export function normalizeSupabaseOAuthProvider(value: string | null | undefined): SupabaseOAuthProvider | null {
  const provider = value?.trim().toLowerCase() ?? "";
  return SUPABASE_OAUTH_PROVIDER_SET.has(provider)
    ? (provider as SupabaseOAuthProvider)
    : null;
}

export function buildOAuthRedirectTo(
  provider: SupabaseOAuthProvider,
  native: boolean,
  next: string | null,
  /** 웹만 사용 — 로그인을 시작한 주소(허용 목록 안에서만). 앱(native·Windows)은 항상 samarket capacitor-return */
  requestOrigin?: string | null,
): string {
  const callback = native
    ? new URL(NATIVE_OAUTH_CAPACITOR_RETURN_PATH, WEB_OAUTH_CALLBACK_ORIGIN)
    : new URL("/auth/callback", resolveWebOAuthCallbackOrigin(requestOrigin));
  callback.searchParams.set("provider", provider);
  if (next) {
    callback.searchParams.set("next", next);
  }
  return callback.toString();
}

/**
 * Account chooser / re-auth policy (login start only — `/api/auth/oauth/start`):
 * - Google → `prompt=select_account` (account picker)
 * - Kakao → `prompt=login` (force Kakao Account ID login screen; select_account
 *   auto-logs in when a single browser session exists — proven against kauth)
 * - Account link / auto-restore do NOT use this start route
 * - Apple → unchanged (system sheet owns account UI)
 */
function oauthLoginProviderOptions(
  provider: SupabaseOAuthProvider,
): { queryParams: Record<string, string> } | Record<string, never> {
  if (provider === "google") {
    return { queryParams: { prompt: "select_account" } };
  }
  if (provider === "kakao") {
    return {
      queryParams: {
        scope: KAKAO_SCOPE,
        prompt: "login",
      },
    };
  }
  return {};
}

function createOAuthSupabaseClient(cookieStore: OAuthCookieStore, secureCookies: boolean) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !supabaseAnonKey) return null;

  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookieOptions: {
      path: "/",
      sameSite: "lax",
      secure: secureCookies,
    },
    cookies: {
      getAll: () => sanitizeSupabaseAuthCookiesForServer(cookieStore.getAll(), "oauth_start"),
      setAll: (cookiesToSet: Parameters<OAuthCookieStore["setAll"]>[0]) => cookieStore.setAll(cookiesToSet),
    },
  });
}

export async function runSupabaseOAuthStart(input: {
  provider: SupabaseOAuthProvider;
  native: boolean;
  next: string | null | undefined;
  cookieStore: OAuthCookieStore;
  secureCookies: boolean;
  /** 로그인을 시작한 주소(`req.nextUrl.origin`) — 웹 돌아올 주소 결정 */
  requestOrigin?: string | null;
}): Promise<SupabaseOAuthStartResult> {
  const safeNext = sanitizeNextPath(input.next);
  const redirectTo = buildOAuthRedirectTo(input.provider, input.native, safeNext, input.requestOrigin);
  const supabase = createOAuthSupabaseClient(input.cookieStore, input.secureCookies);
  if (!supabase) {
    return {
      ok: false,
      errorCode: "supabase_unconfigured",
      /** 문장 대신 코드(언어 재감사 2026-11-27) — 화면은 errorCode → 키 */
      message: "supabase_unconfigured",
      status: 503,
    };
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: input.provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      ...oauthLoginProviderOptions(input.provider),
    },
  });

  if (error) {
    console.error("[oauth-start] signInWithOAuth failed", { provider: input.provider, message: error.message });
    return {
      ok: false,
      errorCode: "oauth_start_failed",
      message: "oauth_start_failed",
      status: 400,
    };
  }

  const authorizeUrl = data?.url?.trim();
  if (!authorizeUrl) {
    return {
      ok: false,
      errorCode: "missing_authorize_url",
      message: "missing_authorize_url",
      status: 400,
    };
  }

  return {
    ok: true,
    authorizeUrl,
    provider: input.provider,
    redirectTo,
  };
}
