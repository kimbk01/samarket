import { isCommunityHomeSurfacePath, isHomeSurfacePath } from "@/lib/layout/resolve-main-surface";
import { isHubRetentionEntryHeld, resolveHubRetentionId } from "@/lib/layout/hub-retention-state";

/**
 * 하단 탭 Link `prefetch` 대상 — 비활성 MAIN 허브 루트만 (첫 탭 진입이 콜드가 되지 않게).
 * `BottomNav` Link 와 복귀 재준비(`bottom-nav-resume-rewarm`)가 같은 규칙을 쓴다(단일 정의).
 */
export function shouldPrefetchMainBottomNavHref(href: string, isActive: boolean): boolean {
  if (isActive) return false;
  const path = (href.split("?")[0] ?? "").trim().replace(/\/+$/, "") || "/";
  if (isHomeSurfacePath(path)) return true;
  if (isCommunityHomeSurfacePath(path)) return true;
  if (path === "/market" || path === "/stores" || path === "/mypage") return true;
  if (path === "/community-messenger") return true;
  return false;
}

/**
 * 하단 탭 Link `prefetch` 최종 판정 (감사 2026-12-03 A2).
 * - `routeActive` = **지금 경로** 기준 활성(누름 순간 바뀌는 선택 표시가 아님) — 선택 표시로 판정하면 떠나는 탭이 누름 순간 미리받기로 바뀐다.
 * - 보관대가 들고 있는 허브는 누르면 보관 화면이 바로 보이므로 미리 받지 않는다. 보관하지 않는 화면(채팅 등)은 그대로.
 */
export function shouldPrefetchMainBottomNavTabLink(href: string, routeActive: boolean): boolean {
  if (!shouldPrefetchMainBottomNavHref(href, routeActive)) return false;
  return !isHubRetentionEntryHeld(resolveHubRetentionId(href.split("?")[0] ?? ""));
}
