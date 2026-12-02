/**
 * 배달 하단 메뉴(`delivery_bottom_nav_items`) 이동 주소 검사 — 클라이언트·서버 공용 (서버 전용 모듈 import 금지).
 *
 * 연동-1 (DIPICK 감사 v2 2026-12-02): 저장 전에 「앱에 있는 화면 주소」인지 확인한다.
 * 런타임에 `app/` 폴더를 읽을 수 없으므로(배포본에는 소스 폴더 없음) 허용 주소 목록을 두고,
 * 목록의 각 주소가 실제 `app/**\/page.tsx` 로 있는지는 시험
 * (`lib/delivery/__tests__/delivery-bottom-nav-href.test.ts`)이 확인한다 — 화면을 지우면 시험이 깨진다.
 *
 * 목록 = 코드의 배달 고정 5칸 주소(`composeDeliveryBottomNavDisplayTabs`) + 감사 시점 운영 저장 주소 5개
 * (지금 행을 그대로 다시 저장할 수 있게) + 배달 관련 진입 화면.
 */

/** 경로(쿼리·# 제외) — 모두 `app/` 아래 page 가 있는 고객 화면 */
export const DELIVERY_BOTTOM_NAV_ALLOWED_PATHS = [
  // 배달 고정 5칸 (lib/main-menu/delivery-bottom-nav-layout.ts)
  "/orders/activity",
  "/stores/cart",
  "/stores",
  "/community-messenger/delivery-chats",
  "/mypage",
  // 감사 시점 운영 저장값 (docs/audit/dipick-admin-audit-v2-2026-12-02.md §3-4 연동-1)
  "/my/store-orders",
  "/philife",
  "/my/business",
  // 배달 관련 진입 화면
  "/orders",
  "/mypage/store-orders",
  "/stores/search",
  "/stores/owner",
  "/home",
] as const;

export type DeliveryBottomNavHrefError = "href_required" | "href_not_internal" | "href_unknown_route";

export type DeliveryBottomNavHrefCheck =
  | { ok: true; href: string; path: string }
  | { ok: false; error: DeliveryBottomNavHrefError };

/** `/a/b?x=1#y` → `/a/b` (끝 `/` 제거, 루트는 `/`) */
export function deliveryBottomNavHrefPath(href: string): string {
  const base = href.split("#")[0]?.split("?")[0]?.trim() ?? "";
  const trimmed = base.replace(/\/+$/, "");
  return trimmed || "/";
}

/** 저장 전 검사 — 앱 안 주소(`/` 시작, `//`·`\` 아님)이고 허용 목록 경로일 때만 통과. */
export function checkDeliveryBottomNavHref(raw: unknown): DeliveryBottomNavHrefCheck {
  const href = typeof raw === "string" ? raw.trim() : "";
  if (!href) return { ok: false, error: "href_required" };
  if (!href.startsWith("/") || href.startsWith("//") || href.includes("\\") || /\s/.test(href)) {
    return { ok: false, error: "href_not_internal" };
  }
  const path = deliveryBottomNavHrefPath(href);
  if (!(DELIVERY_BOTTOM_NAV_ALLOWED_PATHS as readonly string[]).includes(path)) {
    return { ok: false, error: "href_unknown_route" };
  }
  return { ok: true, href, path };
}
