import { GUEST_NOT_FOUND_REWRITE_PATH, isGuestNotFoundPath } from "@/lib/routing/app-route-roots";
import {
  GUEST_DOCUMENT_REQUEST_HEADER,
  isGuestDocumentRequest,
  isGuestListSeedPath,
} from "@/lib/seo/guest-list-seed-request";
import { SEO_ROUTE_LANG_HEADER, seoLandingRouteLanguage } from "@/lib/seo/seo-landing-pages";
import { logServerSessionRefreshDiag } from "@/lib/auth/server-session-refresh-diag";
import { createServerClient } from "@supabase/ssr";
import { sanitizeSupabaseAuthCookiesForServer } from "@/lib/supabase/sanitize-supabase-auth-cookies";
import { type NextRequest, NextResponse } from "next/server";
import { cookieSecureFromNextRequest } from "@/lib/auth/cookie-secure-flag";
import {
  peekProxyAuthSessionCache,
  proxyAuthCookieFingerprint,
  runProxyAuthResolveSingleFlight,
  setProxyAuthSessionCache,
} from "@/lib/auth/proxy-auth-session-cache";
import { resolveProxyAuthFromSupabase } from "@/lib/auth/resolve-proxy-auth-from-supabase";
import {
  isAccessTokenWithinRefreshMargin,
  readAccessTokenFromCookies,
} from "@/lib/auth/read-access-token-from-cookies";
import {
  shouldAllowUnauthenticatedHtmlRequest,
  shouldBlockUnauthenticatedHtmlRequest,
} from "@/lib/auth/guest-browse-access-policy";
import { resolveProxySignupGateRedirect } from "@/lib/auth/proxy-signup-gate";
import { readVerifiedDibayMemberClaim } from "@/lib/auth/member-token-claims";
import { buildGuestLoginRedirectSearch } from "@/lib/auth/guest-login-redirect";
import { requireSupabaseEnv } from "@/lib/env/runtime";
import { devPerfNow, logDevApiPerf } from "@/lib/dev/dev-api-perf-log";
import { applyOwnerPathRequestHeader } from "@/lib/business/owner-path-request-header";
import { enforceApiMemberMutationPolicy } from "@/lib/auth/enforce-api-member-mutation-policy";
import { enforceApiMemberReadPolicy } from "@/lib/auth/enforce-api-member-read-policy";
import {
  DIBAY_APP_LANDING_PATH,
  DIBAY_APP_STORE_GO_QUERY,
  resolveDeviceStoreUrl,
} from "@/lib/share/app-store-links";

/**
 * 앱 UI(HTML·RSC) — 비회원은 `guest-access-contract` 의 공개·소개 패널 화면만 통과, 그 밖 회원 전용 URL 은 로그인 화면으로.
 * 행동 버튼 로그인 유도는 `requireAuthAction`·AuthModal 이 담당한다.
 * (탭 전환·뒤로가기·PWA 백그라운드는 로그아웃이 아님; 세션 만료/명시 로그아웃 후에는 여기서 매 요청 재검증)
 * - /api/* mutation: P0-R3 member action-class gate (PRODUCT_WRITE / EXEMPT / NON_MEMBER).
 *   Authenticated PRODUCT_WRITE fails closed when lifecycle authority is unavailable.
 *   Domain business policy stays in Route Handlers — not dumped into this proxy.
 *   Gate does not consume request body (uploads/webhooks/streams pass through).
 * - Next.js 16+: `proxy.ts` + `export function proxy` — 세션 쿠키 갱신 포함.
 *
 * 주의: `getUser()` 생략·짧은 TTL 캐시로 HTML 만 통과시키면, 토큰 만료 직후에는
 * RSC·프록시는 캐시로 통과하고 `/api/me/profile` 만 401이 되어 “로그인 필요”와
 * 뒤로가기 시 이전 화면의 로그인 UI가 어긋날 수 있음 → 매 요청 `getUser()` 검증 유지.
 */

function requestHasSupabaseAuthCookies(request: NextRequest): boolean {
  for (const { name } of request.cookies.getAll()) {
    // 현재: `sb-<ref>-auth-token` · 청크 `….auth-token.0` · PKCE `….auth-token-code-verifier`
    if (
      name.startsWith("sb-") &&
      (name.includes("auth-token") || name.includes("code-verifier"))
    ) {
      return true;
    }
    // @supabase/ssr·구버전 등 비표준 저장 키(청크: `…token.0`)
    if (name === "supabase.auth.token" || name.startsWith("supabase.auth.token.")) return true;
  }
  return false;
}

/** HTML 문서가 브라우저(웨일 등) 디스크 캐시에 오래 머물며 “예전처럼 로그인 없이 보임”으로 보이는 일 완화 */
function preventAuthPageCache(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "private, no-store, max-age=0, must-revalidate");
  res.headers.set("Vary", "Cookie");
  return res;
}

function finalizeOwnerDocResponse(res: NextResponse, pathname: string): NextResponse {
  // Response mirror for observability only — RSC layout reads the *request* header.
  applyOwnerPathRequestHeader(res.headers, pathname);
  return preventAuthPageCache(res);
}

/**
 * 목록 화면 서버 첫 목록(설계 §2 G1·G2) — 손님 목록 주소의 **문서 요청**이면 서버 화면에 표시 헤더를 넘긴다.
 * 문서/앱 이동 구분은 `isGuestDocumentRequest`(브라우저 표준 헤더) — 여기서 한 번 판정해 헤더로 넘긴다.
 * 그 밖의 요청은 지금과 같은 `NextResponse.next()`.
 */
function nextWithGuestDocumentFlag(request: NextRequest, pathname: string): NextResponse {
  if (
    /** 경로 + 화면 쿼리 없음(유입 쿼리는 무관) — 쿼리 주소는 지금처럼 회색 첫 화면(셸·page 모두 이 표시를 따른다) */
    !isGuestListSeedPath(pathname, request.nextUrl.searchParams) ||
    !isGuestDocumentRequest({
      accept: request.headers.get("accept"),
      secFetchDest: request.headers.get("sec-fetch-dest"),
      cookieNames: request.cookies.getAll().map((c) => c.name),
    })
  ) {
    /** 밖에서 손으로 붙인 표시 헤더는 지운다(재감사) — 대상이 아닌 요청이 서버 시드를 읽지 않게 */
    if (!request.headers.has(GUEST_DOCUMENT_REQUEST_HEADER)) return NextResponse.next();
    const stripped = new Headers(request.headers);
    stripped.delete(GUEST_DOCUMENT_REQUEST_HEADER);
    return NextResponse.next({ request: { headers: stripped } });
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(GUEST_DOCUMENT_REQUEST_HEADER, "1");
  return NextResponse.next({ request: { headers: requestHeaders } });
}

/** Pass owner pathname into RSC `headers()` (layout skip for order-chat ensure). */
function nextWithOwnerPathRequest(request: NextRequest, pathname: string): NextResponse {
  const requestHeaders = new Headers(request.headers);
  /** 회원 경로 — 손님 문서 표시 헤더는 proxy 만 붙인다(밖에서 온 값 제거) */
  requestHeaders.delete(GUEST_DOCUMENT_REQUEST_HEADER);
  applyOwnerPathRequestHeader(requestHeaders, pathname);
  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

async function maybeRedirectIncompleteSignup(
  request: NextRequest,
  supabase: ReturnType<typeof createServerClient>,
  userId: string,
  pathname: string
): Promise<NextResponse | null> {
  try {
    const env = requireSupabaseEnv({ requireAnonKey: true });
    /** 원래 화면 = 경로 + 검색어 (RSC 표지 `_rsc` 제외) — 단계 완료 뒤 같은 화면으로 (재감사 2026-11-24 R6) */
    const returnParams = new URLSearchParams(request.nextUrl.search);
    returnParams.delete("_rsc");
    const returnQs = returnParams.toString();
    const redirectPath = await resolveProxySignupGateRedirect(supabase, userId, pathname, {
      returnTo: returnQs ? `${pathname}?${returnQs}` : pathname,
      /** D5 (Amendment 2026-11-19 (2)) — 갱신 뒤 쿠키(request.cookies)의 토큰을 검증해 약관 완료면 profiles 생략 */
      loadVerifiedClaim: env.ok
        ? () =>
            readVerifiedDibayMemberClaim({
              cookies: request.cookies.getAll(),
              supabaseUrl: env.url,
              anonKey: env.anonKey,
              expectedUserId: userId,
            })
        : undefined,
    });
    if (!redirectPath) return null;
    const url = request.nextUrl.clone();
    const qIdx = redirectPath.indexOf("?");
    url.pathname = qIdx >= 0 ? redirectPath.slice(0, qIdx) : redirectPath;
    url.search = qIdx >= 0 ? redirectPath.slice(qIdx + 1) : "";
    return preventAuthPageCache(NextResponse.redirect(url, 307));
  } catch {
    return null;
  }
}

/** 미인증 private·회원 전용 URL — 로그인으로 replace (히스토리 오염 방지) */
function respondGuestBlocked(request: NextRequest, reason: "auth_required" | "session_expired"): NextResponse {
  const url = request.nextUrl.clone();
  const blockedPath = request.nextUrl.pathname;
  /** 내정보 회원 화면 — 내정보 로그인 화면(하단 탭 유지)으로, 로그인 후 원래 주소 (내정보 분류 설계 S3, 2026-11-02) */
  if (blockedPath.startsWith("/mypage/")) {
    url.pathname = "/mypage";
    url.search = `?next=${encodeURIComponent(`${blockedPath}${request.nextUrl.search}`)}`;
    return preventAuthPageCache(NextResponse.redirect(url, 307));
  }
  url.pathname = "/login";
  /**
   * 로그인 후 원래 화면으로 (통합 공유 S5 · Owner 2026-11-14 「S5 로그인 복귀 진행」).
   * 공유 링크(초대·모임·프로필 등)로 들어온 비회원이 로그인 뒤 원래 주소로 돌아오게 `next` 를 붙인다.
   * 열린 리다이렉트 차단(`sanitizeNextPath`) + 계정 의존 경로(채팅방·주문·통화 등)는 붙이지 않음(`sanitizeLoginNextPath`) — 기존 계약 그대로.
   */
  url.search = buildGuestLoginRedirectSearch(reason, `${blockedPath}${request.nextUrl.search}`);
  return preventAuthPageCache(NextResponse.redirect(url, 307));
}

function respondServerMisconfigured(message: string): NextResponse {
  return preventAuthPageCache(
    new NextResponse(message, {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
      },
    })
  );
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const tProxy0 = devPerfNow();
  let proxyAuthMs = 0;

  // P0-R3: API mutations — central member action-class enforcement (not HTML auth gate).
  // Matcher includes /api/*; early return here so HTML auth path never runs for APIs.
  if (pathname.startsWith("/api/")) {
    // P2-6: GET/HEAD — 차단·탈퇴 회원 읽기 거부 (lifecycle 캐시 경로, 조회 실패 시 fail-open).
    const denied =
      (await enforceApiMemberMutationPolicy(request)) ?? (await enforceApiMemberReadPolicy(request));
    if (denied) return denied;
    return NextResponse.next();
  }

  /**
   * 스티커 QR(`/download?go=1`) — 화면을 그리기 전에 기기별 스토어로 307 (Owner 2026-11-20 「찍으면 바로 스토어」).
   * 페이지에서 redirect() 하면 스트리밍 응답(200) 안에 이동 명령이 들어가 브라우저가 화면을 받은 뒤에야 넘어간다.
   * iPhone·iPad → App Store, Android → Google Play. 그 밖 기기는 착지 화면 그대로.
   */
  if (
    pathname === DIBAY_APP_LANDING_PATH &&
    request.nextUrl.searchParams.get(DIBAY_APP_STORE_GO_QUERY) === "1"
  ) {
    const store = resolveDeviceStoreUrl(request.headers.get("user-agent") ?? "");
    if (store) return NextResponse.redirect(store, 307);
  }

  const shouldLogProxyPerf =
    process.env.NODE_ENV === "development" &&
    (pathname === "/mypage" ||
      pathname.startsWith("/mypage/") ||
      pathname === "/stores/owner" ||
      pathname.startsWith("/stores/owner/") ||
      pathname.startsWith("/stores/browse/") ||
      pathname === "/community-messenger" ||
      pathname.startsWith("/community-messenger/") ||
      pathname === "/admin" ||
      pathname.startsWith("/admin/"));

  if (pathname === "/test-signup" || pathname.startsWith("/test-signup/")) {
    const u = request.nextUrl.clone();
    u.pathname = "/login";
    u.search = "";
    return NextResponse.redirect(u, 308);
  }

  if (pathname.startsWith("/_next/")) {
    return NextResponse.next();
  }
  if (
    pathname === "/favicon.ico" ||
    pathname === "/manifest.webmanifest" ||
    // Service Worker 스크립트 — 브라우저가 쿠키 없이도 주기적으로 다시 받아 업데이트를 확인한다.
    // 인증 게이트에 걸리면 비로그인·세션 만료 상태에서 307 → /login HTML 이 와서 SW 업데이트가 실패한다.
    pathname === "/sw.js" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    /\.(?:svg|png|jpg|jpeg|gif|webp|avif|wav|mp3|mp4|ico|webmanifest|json|xml|txt|map|woff2?|ttf|otf|eot)$/i.test(
      pathname
    )
  ) {
    return NextResponse.next();
  }
  // Next.js App Router metadata routes (확장자 없음): `app/icon.tsx`·`app/apple-icon.tsx`·`app/opengraph-image.tsx` 등.
  // 이들은 `/icon`, `/apple-icon`, `/opengraph-image[/...]` 처럼 노출되며 페이지가 아니라 이미지 응답이다.
  // 인증 게이트에서 빼야 비로그인 상태에서도 정상 로딩되고, 잘못된 `?next=%2Ficon` 도 만들지 않는다.
  if (
    /^\/(?:icon|apple-icon|opengraph-image|twitter-image)(?:\/|$|-)/i.test(pathname) ||
    /^\/(?:icon|apple-icon|opengraph-image|twitter-image)$/i.test(pathname)
  ) {
    return NextResponse.next();
  }

  /**
   * 검색 키워드 화면 `/ko/…`·`/en/…` — 주소 언어를 요청 헤더로 넘겨 루트 레이아웃 `<html lang>` 에 쓴다(검색 감사 F5).
   * 공개 화면이라 아래 공개 경로와 같은 응답(세션 갱신 없음) — 헤더만 추가.
   */
  const seoRouteLang = seoLandingRouteLanguage(pathname);
  if (seoRouteLang) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(SEO_ROUTE_LANG_HEADER, seoRouteLang);
    return preventAuthPageCache(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  if (shouldAllowUnauthenticatedHtmlRequest(pathname)) {
    return preventAuthPageCache(nextWithGuestDocumentFlag(request, pathname));
  }

  /**
   * 그런 화면이 없는 주소(첫 칸이 앱 라우트 목록에 없음) — 로그인으로 보내지 않고 Next 404 화면(검색 감사 S4).
   * 예전엔 `/아무거나` 도 로그인(307)으로 보내 구글이 「가짜 404」로 봤다. 있는 회원 화면은 아래 그대로.
   */
  if (isGuestNotFoundPath(pathname)) {
    return preventAuthPageCache(NextResponse.rewrite(new URL(GUEST_NOT_FOUND_REWRITE_PATH, request.url)));
  }

  const supabaseEnv = requireSupabaseEnv({ requireAnonKey: true });
  if (!supabaseEnv.ok) {
    return respondServerMisconfigured(
      `${supabaseEnv.error}\n로그인 인증을 초기화할 수 없어 요청을 처리하지 못했습니다.`
    );
  }

  if (!requestHasSupabaseAuthCookies(request)) {
    if (shouldBlockUnauthenticatedHtmlRequest(pathname)) {
      /** 회원 전용 주소에 앱 밖에서 직접 들어옴 — 로그인 화면(닫기 = 홈). 앱 안 입구는 `requireAuthAction`(로그인 창) */
      return respondGuestBlocked(request, "auth_required");
    }
    return preventAuthPageCache(nextWithGuestDocumentFlag(request, pathname));
  }

  let response = nextWithOwnerPathRequest(request, pathname);

  const cookieSecure = cookieSecureFromNextRequest(request);
  const supabase = createServerClient(supabaseEnv.url, supabaseEnv.anonKey, {
    cookieOptions: {
      path: "/",
      sameSite: "lax",
      secure: cookieSecure,
    },
    cookies: {
      getAll() {
        return sanitizeSupabaseAuthCookiesForServer(request.cookies.getAll(), "proxy", { path: pathname });
      },
      setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
        logServerSessionRefreshDiag({
          component: "proxy",
          requestCookies: request.cookies.getAll(),
          cookiesToSet,
          headers: request.headers,
        });
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        // Must re-inject request header — bare `NextResponse.next({ request })` drops it.
        response = nextWithOwnerPathRequest(request, pathname);
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  /**
   * 세션 검증: `getUser()` + fail-open 정책.
   *
   * 프록시는 HTML 페이지 게이트일 뿐 — 실제 데이터 보호는 API Route Handler 가 담당.
   * 일시 실패(메모리 부족·네트워크·동시 refresh token rotation race)에도 `/login` 으로
   * 튕기면 폼 데이터 손실·루프가 발생하므로, **쿠키가 존재하는 한 일시 실패는 통과**시킨다.
   *
   * - user 확인 성공 → 통과 (쿠키 갱신 포함)
   * - user null + error 없음 → 진짜 미인증 → `/login`
   * - user null + error 있음 → 일시 실패 → 통과 (API 가 401 로 처리)
   * - 예외 → 일시 실패 → 통과
   */
  try {
    const gu0 = devPerfNow();
    const authFp = proxyAuthCookieFingerprint(request);
    let proxyAuthCacheHit = 0;
    let userId = peekProxyAuthSessionCache(authFp);
    /**
     * Phase 3-1 (Auth HARD LOCK Amendment 2026-11-08 (6)): 화면 문서·RSC 경로의 proxy 는 서버 측 유일 갱신자다.
     * 12초 신원 캐시가 적중해도 토큰이 만료 90초 이내(또는 만료)면 캐시를 쓰지 않고 갱신 경로로 보낸다 —
     * 캐시로 건너뛰면 뒤 RSC 렌더에서 갱신되고 그 쿠키는 브라우저에 쓰이지 못한다(Server Component 쿠키 쓰기 불가).
     */
    if (userId) {
      const cookieToken = await readAccessTokenFromCookies(request.cookies.getAll(), supabaseEnv.url);
      if (cookieToken && isAccessTokenWithinRefreshMargin(cookieToken.expiresAtSec)) {
        userId = null;
      }
    }

    if (userId) {
      proxyAuthCacheHit = 1;
      proxyAuthMs = devPerfNow() - gu0;
      const signupRedirect = await maybeRedirectIncompleteSignup(
        request,
        supabase,
        userId,
        pathname
      );
      if (signupRedirect) return signupRedirect;
      if (shouldLogProxyPerf) {
        logDevApiPerf(
          "proxy.ts",
          {
            auth_session_ms: Math.round(proxyAuthMs),
            total_route_ms: Math.round(devPerfNow() - tProxy0),
          },
          { pathname, auth_cache_hit: proxyAuthCacheHit }
        );
      }
      return finalizeOwnerDocResponse(response, pathname);
    }

    const resolved = await runProxyAuthResolveSingleFlight(authFp, () =>
      resolveProxyAuthFromSupabase(supabase)
    );
    proxyAuthMs = devPerfNow() - gu0;
    userId = resolved.userId;

    if (userId) {
      setProxyAuthSessionCache(authFp, userId);
      const signupRedirect = await maybeRedirectIncompleteSignup(
        request,
        supabase,
        userId,
        pathname
      );
      if (signupRedirect) return signupRedirect;
      if (shouldLogProxyPerf) {
        logDevApiPerf(
          "proxy.ts",
          {
            auth_session_ms: Math.round(proxyAuthMs),
            total_route_ms: Math.round(devPerfNow() - tProxy0),
          },
          { pathname, auth_cache_hit: proxyAuthCacheHit }
        );
      }
      return finalizeOwnerDocResponse(response, pathname);
    }

    if (resolved.terminalAuthFailure) {
      if (shouldLogProxyPerf) {
        logDevApiPerf(
          "proxy.ts",
          {
            auth_session_ms: Math.round(proxyAuthMs),
            total_route_ms: Math.round(devPerfNow() - tProxy0),
          },
          { pathname, session_expired_redirect: 1, auth_cache_hit: proxyAuthCacheHit }
        );
      }
      return respondGuestBlocked(request, "session_expired");
    }

    if (!resolved.transientError) {
      if (shouldLogProxyPerf) {
        logDevApiPerf(
          "proxy.ts",
          {
            auth_session_ms: Math.round(proxyAuthMs),
            total_route_ms: Math.round(devPerfNow() - tProxy0),
          },
          { pathname, guest_blocked: 1, auth_cache_hit: proxyAuthCacheHit }
        );
      }
      return respondGuestBlocked(request, "auth_required");
    }

    if (shouldLogProxyPerf) {
      logDevApiPerf(
        "proxy.ts",
        {
          auth_session_ms: Math.round(proxyAuthMs),
          total_route_ms: Math.round(devPerfNow() - tProxy0),
        },
        { pathname, fail_open: 1, auth_cache_hit: proxyAuthCacheHit }
      );
    }
    return finalizeOwnerDocResponse(response, pathname);
  } catch {
    if (shouldLogProxyPerf) {
      logDevApiPerf(
        "proxy.ts",
        {
          auth_session_ms: Math.round(proxyAuthMs),
          total_route_ms: Math.round(devPerfNow() - tProxy0),
        },
        { pathname, fail_open: 1, exception: 1 }
      );
    }
    return finalizeOwnerDocResponse(response, pathname);
  }
}

export const config = {
  matcher: [
    // Include /api/* for P0-R3 member mutation action-class gate.
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.webmanifest|robots\\.txt|sitemap\\.xml|icon(?:[/-]|$)|apple-icon(?:[/-]|$)|opengraph-image(?:[/-]|$)|twitter-image(?:[/-]|$)|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|wav|mp3|mp4|ico|webmanifest|json|xml|txt|map|woff|woff2|ttf|otf|eot)$).*)",
  ],
};
