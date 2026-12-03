/**
 * 검색 결과 → 앱 바로 열기 경로 SSOT (Owner 「앱 열기 진행」 2026-12-03 · 설계 `docs/marketing/search-to-app-open-design-2026-12-03.md` §3).
 *
 * - 이 주소(`DIBAY_APP_LINK_HOST`)의 이 경로만 앱이 연다: Android `AndroidManifest.xml` 의 dibay.app intent-filter,
 *   iOS `public/.well-known/apple-app-site-association-dibay`(dibay.app 에서만 나가는 AASA)와 같은 목록 — 시험이 셋을 대조한다.
 * - 로그인(/auth/·/login·/signup)·API·관리자·통화 경로는 넣지 않는다(로그인 콜백을 앱이 가로채면 로그인이 깨진다).
 * - `/download` 도 넣지 않는다 — 「앱 받기」(`/download?go=1`)가 앱 안에서 열리면 스토어 웹페이지를 앱 화면 안에 띄운다(독립 감사).
 * - 경로의 첫 칸은 Android `DibayAppRouteGuard.ALLOWED_ROOT_SEGMENTS` 에 있어야 앱이 이동한다(시험 대조).
 * - 옛 주소(samarket.vercel.app)는 친구 QR `/f/` 만 그대로 — 구 버전 앱 동작을 바꾸지 않는다. 친구 QR 은 옛 주소로만 만든다(`friend-qr-contract`)라 dibay.app 목록에 넣지 않는다.
 * - `next` 를 불러오지 않는다(시험 전역 타입 오염 방지).
 */
export const DIBAY_APP_LINK_HOST = "dibay.app" as const;

/** Android `pathPrefix` 와 같은 앞부분 일치 */
export const DIBAY_APP_LINK_PATH_PREFIXES = [
  "/community/posts/",
  "/philife",
  "/post/",
  "/market",
  "/stores",
  "/ko/",
  "/en/",
] as const;

/** 앱이 받은 https 주소 → 앱 안에서 열 경로(경로+쿼리). 대상이 아니면 null */
export function resolveDibayAppLinkPath(rawUrl: string | null | undefined): string | null {
  const raw = (rawUrl ?? "").trim();
  if (!raw.startsWith("https://")) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== DIBAY_APP_LINK_HOST) return null;
  const path = url.pathname || "/";
  if (!DIBAY_APP_LINK_PATH_PREFIXES.some((p) => path.startsWith(p))) return null;
  return `${path}${url.search}`;
}
