/**
 * P2-6 (SV-04) — 차단·탈퇴 회원의 GET /api/* 읽기를 access token 만료 전에도 거부.
 *
 * - 대상: 세션 쿠키가 있는 GET/HEAD /api/* (관리자·cron·webhook 등 NON_MEMBER, 아래 읽기 예외 제외).
 * - D5: 검증된 토큰 클레임 `dibay_m` 이 활성·정지면 DB 없이 통과(차단·탈퇴는 다음 토큰 갱신 때 클레임이 바뀌고 DB 경로로 403).
 * - 판정: lifecycle authority **캐시 경로**(member-lifecycle-authority-cache TTL 5s, 모더레이션 시 무효화).
 *   요청마다 비캐시 DB 읽기를 추가하지 않는다 — miss 시 profiles PK 1회 조회(사용자별 단일 비행).
 * - blocked / withdrawn → 403 `account_restricted`. suspended 는 읽기 허용(설계).
 * - 조회 실패·identity 일시 오류 → 통과(읽기 fail-open, 장애 방지) + 로그.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requestHasSupabaseSessionCookie } from "@/lib/auth/api-auth-cookie-presence";
import { resolveApiIdentity } from "@/lib/auth/enforce-api-member-mutation-policy";
import {
  isMemberReadViaPostPath,
  isNonMemberMutationPath,
  normalizeApiPath,
} from "@/lib/auth/member-action-policy";
import { resolveMemberLifecycleAuthority } from "@/lib/auth/resolve-member-lifecycle-authority";
import {
  isDibayMemberClaimReadAllowed,
  readVerifiedDibayMemberClaim,
} from "@/lib/auth/member-token-claims";
import { requireSupabaseEnv } from "@/lib/env/runtime";
import { runSingleFlight } from "@/lib/http/run-single-flight";

const READ_METHODS = new Set(["GET", "HEAD"]);

export const API_ACCOUNT_RESTRICTED = {
  status: 403,
  code: "account_restricted",
  messageKo: "이용이 제한된 계정입니다.",
} as const;

/**
 * 제한 회원도 읽을 수 있어야 하는 GET — 로그아웃·세션 정리·이의제기·프로필 부트스트랩
 * (`/api/me/profile` 은 차단·탈퇴 회원에게 profile:null 을 돌려 클라이언트 로그아웃을 유도한다).
 */
export function isMemberReadExemptPath(pathname: string): boolean {
  const p = normalizeApiPath(pathname);
  if (!p.startsWith("/api/")) return true;
  if (isNonMemberMutationPath(p)) return true;
  if (p === "/api/auth" || p.startsWith("/api/auth/")) return true;
  if (p === "/api/support" || p.startsWith("/api/support/")) return true;
  if (p === "/api/me/profile" || p === "/api/me/signup-status") return true;
  // C3 복귀 시 웹 버전 확인 — 회원 데이터 없음·DB 미사용 (app/api/app/web-version/route.ts).
  if (p === "/api/app/web-version") return true;
  // D3 (Amendment 2026-11-19 · Reopen §4 trigger 4) — 모든 회원에게 같은 공개 설정. 회원 상태 확인을 거치면 CDN 이
  // 맞아도 요청마다 proxy 가 profiles 를 읽는다. 차단 회원이 읽어도 비로그인 방문자와 같은 공개값뿐이다.
  if (PUBLIC_CONFIG_READ_PATHS.has(p)) return true;
  return false;
}

/**
 * D3 — 회원별 값이 없는 공개 설정 GET. 정확히 같은 경로만(하위 경로 없음).
 * 각 route.ts 가 인증을 요구하지 않음을 확인한 경로만 넣는다 — 추가 시 auth-hard-lock.md Amendment 필요.
 */
export const PUBLIC_CONFIG_READ_PATHS: ReadonlySet<string> = new Set([
  "/api/app/startup-config",
  "/api/app-settings",
  "/api/app/main-bottom-nav",
  "/api/philife/neighborhood-topic-options",
  "/api/public/categories",
]);

/**
 * @returns null to continue to route handler; NextResponse(403) when blocked/withdrawn.
 */
export async function enforceApiMemberReadPolicy(
  request: NextRequest
): Promise<NextResponse | null> {
  const method = request.method.toUpperCase();
  /** Amendment 2026-12-01 — 회원 데이터를 바꾸지 않는 POST 3개(읽기 2·성능 기록 1)도 GET 과 같은 읽기 관문 (`isMemberReadViaPostPath`) */
  if (!READ_METHODS.has(method) && !(method === "POST" && isMemberReadViaPostPath(request.nextUrl.pathname))) return null;
  if (isMemberReadExemptPath(request.nextUrl.pathname)) return null;
  // 익명 요청은 추가 비용 0 — 쿠키 이름 스캔만.
  if (!requestHasSupabaseSessionCookie(request)) return null;

  try {
    const identity = await resolveApiIdentity(request);
    const userId = identity.userId;
    if (!userId) return null;

    /**
     * D5 (Amendment 2026-11-19 (2)) — 검증된 토큰 클레임이 활성·정지면 DB 를 읽지 않고 통과.
     * 클레임 없음·만료·차단·탈퇴·불명 → 아래 기존 DB 경로(같은 판정).
     */
    const env = requireSupabaseEnv({ requireAnonKey: true });
    if (env.ok) {
      const claim = await readVerifiedDibayMemberClaim({
        cookies: request.cookies.getAll(),
        supabaseUrl: env.url,
        anonKey: env.anonKey,
        expectedUserId: userId,
      });
      if (claim && isDibayMemberClaimReadAllowed(claim)) return null;
    }

    const authority = await runSingleFlight(`api-read-lifecycle:${userId}`, () =>
      resolveMemberLifecycleAuthority(userId)
    );
    if (authority.kind !== "RESOLVED") {
      if (authority.kind === "AUTHORITY_UNAVAILABLE") {
        console.warn("[api-read-policy] lifecycle unavailable — fail-open", authority.reason);
      }
      return null;
    }
    if (authority.lifecycle !== "blocked" && authority.lifecycle !== "withdrawn") return null;
    return NextResponse.json(
      {
        ok: false,
        error: API_ACCOUNT_RESTRICTED.code,
        code: API_ACCOUNT_RESTRICTED.code,
        message: API_ACCOUNT_RESTRICTED.messageKo,
        authenticated: true,
        lifecycle: authority.lifecycle,
      },
      { status: API_ACCOUNT_RESTRICTED.status }
    );
  } catch (err) {
    console.warn(
      "[api-read-policy] identity/lifecycle lookup failed — fail-open",
      err instanceof Error ? err.message : "unknown"
    );
    return null;
  }
}
