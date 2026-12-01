/**
 * 비회원 HTML/RSC 브라우징 allowlist · private URL 차단 정책.
 * `proxy.ts` 와 private 라우트 가드에서 공유한다.
 */

import { resolveGuestSurface } from "@/lib/auth/guest-access-contract";

function isAuthEntryPath(pathname: string): boolean {
  if (pathname === "/login" || pathname.startsWith("/login/")) return true;
  if (pathname === "/signup" || pathname.startsWith("/signup/")) return true;
  if (pathname.startsWith("/auth/")) return true;
  if (pathname === "/terms" || pathname.startsWith("/terms/")) return true;
  if (pathname === "/privacy" || pathname.startsWith("/privacy/")) return true;
  if (pathname === "/account/delete-request" || pathname.startsWith("/account/delete-request/")) return true;
  if (pathname === "/account/delete" || pathname.startsWith("/account/delete/")) return true;
  return false;
}

/** 로그인·약관 등 인증 플로우 전용 — 미인증 통과 */
export function isAuthFlowPublicPath(pathname: string): boolean {
  return isAuthEntryPath(pathname);
}

/** 비회원이 볼 수 있는 화면 — 판정은 `guest-access-contract.ts` `resolveGuestSurface` 단일 정의 */
export function isGuestPublicBrowsePath(pathname: string): boolean {
  return resolveGuestSurface(pathname) !== null;
}

/** proxy: 미인증 + 쿠키 없음 시 통과 허용 여부 */
export function shouldAllowUnauthenticatedHtmlRequest(pathname: string): boolean {
  return isAuthFlowPublicPath(pathname) || isGuestPublicBrowsePath(pathname);
}

/** proxy: 미인증 + 쿠키 없음 시 로그인 화면(`/login?next=`·`/mypage?next=`)으로 보내는 대상 — 앱 밖 직접 진입 */
export function shouldBlockUnauthenticatedHtmlRequest(pathname: string): boolean {
  if (isAuthFlowPublicPath(pathname) || isGuestPublicBrowsePath(pathname)) return false;
  return true;
}
