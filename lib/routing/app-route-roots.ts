import { isSeoLandingPath } from "@/lib/seo/seo-landing-pages";

/**
 * 실제 앱 화면 주소의 첫 칸 목록 (검색 감사 S4 · Owner 「S4 진행」 2026-12-03 · 설계 `docs/marketing/seo-ssr-fix-design-2026-12-03.md` §2 S4).
 *
 * - proxy: 비회원 요청인데 첫 칸이 이 목록에 없으면(= 그런 화면이 없음) 로그인으로 보내지 않고 Next 404 화면으로 —
 *   예전엔 `/아무거나` 도 로그인(307)으로 보내 구글이 「가짜 404」로 봤다.
 * - 목록에 있는 첫 칸(회원 전용 화면 포함)은 예전 그대로(공개 화면 통과·회원 화면 로그인).
 * - `app/(main)/*`·`app/(seo)/*`·`app/*` 폴더와 같아야 한다 — `lib/routing/__tests__/app-route-roots-sync.test.ts` 가 대조.
 * - `next` 를 불러오지 않는다.
 */

export const APP_ROUTE_ROOT_SEGMENTS: ReadonlySet<string> = new Set([
  "account", "address", "admin", "auth", "biz", "business-info", "chat", "chats", "community",
  "community-messenger", "debug", "delivery", "dev", "download", "en", "events", "f", "features",
  "group", "group-chat", "home", "ko", "login", "market", "moim", "my", "mypage", "notifications",
  "onboarding", "orders", "philife", "post", "posts", "privacy", "products", "regions", "rider",
  "search", "services", "settings", "shop", "signup", "stores", "support", "terms", "u", "write",
]);

/** 첫 칸이 실제 앱 화면이면 true. `/`(홈)도 true. */
export function isKnownAppRouteRoot(pathname: string): boolean {
  if (!pathname || pathname === "/") return true;
  const first = pathname.split("/")[1] ?? "";
  if (!first) return true;
  let decoded = first;
  try {
    decoded = decodeURIComponent(first);
  } catch {
    return false;
  }
  return APP_ROUTE_ROOT_SEGMENTS.has(decoded);
}

/**
 * 비회원 요청을 로그인으로 보내지 않고 404 화면으로 보낼 주소 — 첫 칸이 없는 화면이거나,
 * 키워드 화면 첫 칸(`ko`·`en`)인데 등록되지 않은 화면(`app/(seo)/[lang]/[slug]` 가 notFound).
 */
/**
 * 404 로 보낼 때 다시 쓰는 주소 — 어떤 라우트와도 맞지 않아 Next 가 상태 404 + not-found 화면을 낸다.
 * (화면 안 `notFound()` 는 루트 레이아웃 스트리밍이 먼저 시작돼 상태가 200 으로 남는다 — 로컬 확인 2026-12-03)
 */
export const GUEST_NOT_FOUND_REWRITE_PATH = "/dibay-route-not-found" as const;

export function isGuestNotFoundPath(pathname: string): boolean {
  if (!isKnownAppRouteRoot(pathname)) return true;
  const first = pathname.split("/")[1] ?? "";
  return (first === "ko" || first === "en") && !isSeoLandingPath(pathname);
}
