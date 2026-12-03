import type { User } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { sanitizeSupabaseAuthCookiesForServer } from "@/lib/supabase/sanitize-supabase-auth-cookies";
import { NextRequest, NextResponse } from "next/server";
import { cookieSecureFromNextRequest } from "@/lib/auth/cookie-secure-flag";
import { DIBAY_SIGNUP_TERMS_PATH } from "@/lib/auth/dibay-signup-status";
import { ensureAuthProfileForLogin } from "@/lib/auth/completion/ensure-auth-profile-for-login.server";
import { getOnboardingStatus } from "@/lib/auth/get-onboarding-status";
import { POST_LOGIN_PATH } from "@/lib/auth/post-login-path";
import { resolveCommonAuthDestination } from "@/lib/auth/completion/resolve-common-auth-destination.server";
import { buildRequestSessionMeta } from "@/lib/auth/request-device-info";
import { syncActiveSessionForUser } from "@/lib/auth/server-guards";
import { sanitizeNextPath, withNextSearchParam } from "@/lib/auth/safe-next-path";
import { APP_LANGUAGE_COOKIE, parseExplicitAppLanguage } from "@/lib/i18n/config";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { revokeSessionForWithdrawnMember } from "@/lib/auth/withdrawn-account-guard";
import {
  enforceWebOAuthProviderPolicy,
  persistOAuthProviderIdentity,
} from "@/lib/auth/provider-identity/web-oauth-policy.server";
import { newWebOAuthCallbackAttemptId } from "@/lib/auth/provider-identity/web-oauth-policy-diagnostics.server";
import { rebindWebOAuthSessionToOwner, wipeSupabaseAuthCookies } from "@/lib/auth/provider-identity/web-oauth-owner-rebind.server";

export const dynamic = "force-dynamic";

const SIGNUP_NICKNAME_COOKIE = "samarket_signup_nickname";

function buildProviderCallbackRedirect(req: NextRequest): NextResponse | null {
  const provider = String(req.nextUrl.searchParams.get("provider") ?? "").trim().toLowerCase();
  if (provider !== "naver") return null;

  const callbackUrl = new URL("/api/auth/naver/callback", req.url);
  for (const [key, value] of req.nextUrl.searchParams.entries()) {
    callbackUrl.searchParams.set(key, value);
  }
  return NextResponse.redirect(callbackUrl);
}

export async function GET(req: NextRequest) {
  const providerCallbackRedirect = buildProviderCallbackRedirect(req);
  if (providerCallbackRedirect) return providerCallbackRedirect;

  const code = req.nextUrl.searchParams.get("code");
  const safeNext = sanitizeNextPath(req.nextUrl.searchParams.get("next"));
  const oauthError = req.nextUrl.searchParams.get("error");
  const oauthErrorDescription = req.nextUrl.searchParams.get("error_description");
  const next = safeNext ?? POST_LOGIN_PATH;
  const redirectUrl = new URL(next, req.url);
  const loginUrl = new URL("/login", req.url);
  if (safeNext) {
    loginUrl.searchParams.set("next", safeNext);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anon) {
    loginUrl.searchParams.set("auth_error", "supabase_unconfigured");
    const res = NextResponse.redirect(loginUrl);
    res.cookies.set(SIGNUP_NICKNAME_COOKIE, "", { path: "/", maxAge: 0 });
    return res;
  }

  const cookieRaw = req.cookies.get(SIGNUP_NICKNAME_COOKIE)?.value;
  const localeCookieRaw = req.cookies.get(APP_LANGUAGE_COOKIE)?.value;

  let response = NextResponse.redirect(redirectUrl);
  const cookieSecure = cookieSecureFromNextRequest(req);
  const supabase = createServerClient(url, anon, {
    cookieOptions: {
      path: "/",
      sameSite: "lax",
      secure: cookieSecure,
    },
    cookies: {
      getAll() {
        return sanitizeSupabaseAuthCookiesForServer(req.cookies.getAll(), "auth_callback", {
          path: req.nextUrl.pathname,
        });
      },
      setAll(
        cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]
      ) {
        for (const { name, value, options } of cookiesToSet) {
          try {
            response.cookies.set(name, value, options);
          } catch {
            /* ignore malformed cookie options */
          }
        }
      },
    },
  });

  let exchangedOk = false;
  if (oauthError) {
    loginUrl.searchParams.set("auth_error", "callback_failed");
    const detail = String(oauthErrorDescription ?? oauthError).trim();
    if (detail) loginUrl.searchParams.set("auth_error_detail", detail.slice(0, 300));
    response = NextResponse.redirect(loginUrl);
  } else if (code) {
    try {
      await supabase.auth.exchangeCodeForSession(code);
      exchangedOk = true;
    } catch {
      loginUrl.searchParams.set("auth_error", "callback_failed");
      loginUrl.searchParams.set("auth_error_detail", "exchange_code_for_session_failed");
      response = NextResponse.redirect(loginUrl);
    }
  } else {
    loginUrl.searchParams.set("auth_error", "missing_code");
    response = NextResponse.redirect(loginUrl);
  }

  if (exchangedOk) {
    let nick = "";
    if (cookieRaw) {
      let decoded = cookieRaw;
      try {
        decoded = decodeURIComponent(cookieRaw.trim());
      } catch {
        decoded = cookieRaw.trim();
      }
      nick = decoded.trim().slice(0, 20);
    }
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const serviceSb = tryCreateSupabaseServiceClient();
    const writeSb = serviceSb ?? supabase;
    if (user) {
      const baseMeta =
        user.user_metadata && typeof user.user_metadata === "object"
          ? { ...(user.user_metadata as Record<string, unknown>) }
          : {};
      if (nick) {
        baseMeta.nickname = nick;
      }
      if (localeCookieRaw) {
        const explicitLocale = parseExplicitAppLanguage(localeCookieRaw);
        if (explicitLocale) {
          baseMeta.preferred_language = explicitLocale;
        }
      }
      const mergedUser = { ...user, user_metadata: baseMeta } as User;

      const callbackAttemptId = newWebOAuthCallbackAttemptId();
      const providerPolicy = await enforceWebOAuthProviderPolicy(writeSb, mergedUser, {
        callbackAttemptId,
        // P1-6: start route 가 callback `?provider=` 로 넘긴 이번 로그인 provider.
        loginProvider: req.nextUrl.searchParams.get("provider"),
      });
      if (!providerPolicy.ok) {
        // Package B — never leave callback authenticated as wrong / conflicting principal.
        wipeSupabaseAuthCookies(req, response);
        try {
          await supabase.auth.signOut({ scope: "local" });
        } catch {
          /* ignore */
        }
        wipeSupabaseAuthCookies(req, response);
        loginUrl.searchParams.set("auth_error", providerPolicy.errorCode);
        // Reconciliation copy is safe (no PII). Other conflicts keep short detail for login mapper.
        const omitDetail =
          providerPolicy.errorCode === "provider_account_reconciliation_required"
          || providerPolicy.errorCode === "provider_account_link_required"
          || providerPolicy.errorCode === "account_suspended"
          || providerPolicy.errorCode === "account_blocked"
          || providerPolicy.errorCode === "account_withdrawn";
        if (!omitDetail) {
          loginUrl.searchParams.set("auth_error_detail", providerPolicy.message.slice(0, 300));
        }
        loginUrl.searchParams.set("auth_callback_attempt", callbackAttemptId);
        if (providerPolicy.diag.conflictReason) {
          loginUrl.searchParams.set("auth_conflict_reason", providerPolicy.diag.conflictReason);
        }
        if (providerPolicy.conflict) {
          loginUrl.searchParams.set("auth_stash", providerPolicy.conflict.stashToken);
          loginUrl.searchParams.set("auth_conflict_email", providerPolicy.conflict.email);
          loginUrl.searchParams.set(
            "auth_conflict_attempted",
            providerPolicy.conflict.attemptedProvider,
          );
          loginUrl.searchParams.set(
            "auth_conflict_existing",
            providerPolicy.conflict.existingProviders.join(","),
          );
        }
        response = NextResponse.redirect(loginUrl);
        return response;
      }

      let activeUser = mergedUser;
      if (providerPolicy.rebindToUserId && providerPolicy.candidate) {
        const adminSb = serviceSb;
        if (!adminSb) {
          await supabase.auth.signOut();
          loginUrl.searchParams.set("auth_error", "oauth_rebind_failed");
          loginUrl.searchParams.set("auth_error_detail", "supabase_service_role_missing");
          loginUrl.searchParams.set("auth_callback_attempt", callbackAttemptId);
          response = NextResponse.redirect(loginUrl);
          return response;
        }
        const rebind = await rebindWebOAuthSessionToOwner({
          adminSb,
          routeSb: supabase,
          temporaryUser: mergedUser,
          ownerUserId: providerPolicy.rebindToUserId,
          candidate: providerPolicy.candidate,
          callbackAttemptId,
          wipeAuthCookies: () => wipeSupabaseAuthCookies(req, response),
        });
        if (!rebind.ok) {
          wipeSupabaseAuthCookies(req, response);
          try {
            await supabase.auth.signOut({ scope: "local" });
          } catch {
            /* ignore */
          }
          wipeSupabaseAuthCookies(req, response);
          loginUrl.searchParams.set("auth_error", rebind.errorCode);
          if (rebind.errorCode !== "provider_account_reconciliation_required") {
            loginUrl.searchParams.set("auth_error_detail", rebind.message.slice(0, 300));
          }
          loginUrl.searchParams.set("auth_callback_attempt", callbackAttemptId);
          response = NextResponse.redirect(loginUrl);
          return response;
        }
        const ownerMeta =
          rebind.ownerUser.user_metadata && typeof rebind.ownerUser.user_metadata === "object"
            ? { ...(rebind.ownerUser.user_metadata as Record<string, unknown>) }
            : {};
        if (nick) ownerMeta.nickname = nick;
        if (localeCookieRaw) {
          const explicitLocale = parseExplicitAppLanguage(localeCookieRaw);
          if (explicitLocale) ownerMeta.preferred_language = explicitLocale;
        }
        activeUser = { ...rebind.ownerUser, user_metadata: ownerMeta } as User;
      }

      const withdrawalState = await revokeSessionForWithdrawnMember(
        supabase,
        response,
        activeUser.id,
        writeSb,
      );
      if (withdrawalState === "withdrawn") {
        loginUrl.searchParams.set("auth_error", "account_withdrawn");
        loginUrl.searchParams.set(
          "auth_error_detail",
          "withdrawn_member_cannot_sign_in",
        );
        response = NextResponse.redirect(loginUrl);
        return response;
      }

      let onboardingTarget = withNextSearchParam(DIBAY_SIGNUP_TERMS_PATH, safeNext);
      try {
        const status = await getOnboardingStatus(writeSb, activeUser.id);
        // Slice 7-3 PLAN_W2: single Canonical facade — incomplete→false, signupComplete→true.
        try {
          const ensured = await ensureAuthProfileForLogin(writeSb, activeUser, {
            nicknameOverride: nick || null,
            enrichMemberProfile: status.signupComplete === true,
          });
          if (providerPolicy.candidate) {
            // OA-17: 1회 재시도 + oauth_identity_persist_failed 로그 (로그인은 계속).
            await persistOAuthProviderIdentity(writeSb, activeUser.id, providerPolicy.candidate, {
              callbackAttemptId,
            });
          }
          const outcome = ensured.ensureUserProfileOutcome;
          if (outcome?.duplicateWarning && process.env.NODE_ENV !== "production") {
            console.warn("[auth/callback] duplicate profile candidate detected", {
              userId: activeUser.id,
              candidates: outcome.duplicateCandidates,
            });
          }
        } catch {
          /* 클라이언트 ensure 에 맡김 */
        }
        const resolved = await resolveCommonAuthDestination(writeSb, {
          userId: activeUser.id,
          next: safeNext,
          status,
        });
        onboardingTarget = resolved.destination;
      } catch {
        // Status read failed — still seed pending once (parity with pre-W2 always-upsert).
        try {
          await ensureAuthProfileForLogin(writeSb, activeUser, {
            nicknameOverride: nick || null,
            enrichMemberProfile: false,
          });
          if (providerPolicy.candidate) {
            // OA-17: 1회 재시도 + oauth_identity_persist_failed 로그 (로그인은 계속).
            await persistOAuthProviderIdentity(writeSb, activeUser.id, providerPolicy.candidate, {
              callbackAttemptId,
            });
          }
        } catch {
          /* 클라이언트 ensure 에 맡김 */
        }
        /* 상태 조회 실패 시 약관 화면으로 — 메인 직행 금지 */
      }
      const onboardingUrl = new URL(onboardingTarget, req.url);
      response.headers.set("Location", onboardingUrl.toString());

      const sessionMeta = buildRequestSessionMeta(req);
      await syncActiveSessionForUser(activeUser.id, response, {
        sessionMeta,
        loginIdentifier: activeUser.email?.trim().toLowerCase() ?? null,
        request: req,
      });
    }
  }

  response.cookies.set(SIGNUP_NICKNAME_COOKIE, "", { path: "/", maxAge: 0 });
  /** 화면 언어 쿠키는 기기 값이라 지우지 않는다 — 지우면 로그인 직후 첫 화면이 다른 언어로 그려진다 (`docs/i18n-ssot.md` §2) */
  return response;
}
