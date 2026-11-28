/**
 * 앱 안 관리자 파일 내려받기 (설계 docs/audit/admin-owner-viewport-gate-audit-2026-11-28.md W2).
 *
 * 앱 웹뷰는 CSV 같은 첨부 응답을 저장하지 못한다. 그래서 앱에서는 내려받기 링크를 앱 안 브라우저로
 * `/admin/exports/open?to=<원래 API 주소>` 를 열고, 그 관리자 페이지가 원래 주소로 이동해 브라우저가 내려받는다.
 * 원래 API 의 권한 확인·감사 기록은 그대로다. 로그인·세션 경로는 바꾸지 않는다(Auth HARD LOCK 접촉 없음).
 */

export const ADMIN_EXPORT_OPEN_PAGE_PATH = "/admin/exports/open";

/** 같은 사이트 관리자 API 경로만 (다른 사이트·상위 경로 이동 거부) */
export function isAdminApiDownloadPath(pathname: string): boolean {
  if (!pathname.startsWith("/api/admin/")) return false;
  if (pathname.includes("..") || pathname.includes("//") || pathname.includes("\\")) return false;
  return true;
}

export function adminExportOpenPageHref(apiPathWithQuery: string): string {
  return `${ADMIN_EXPORT_OPEN_PAGE_PATH}?${new URLSearchParams({ to: apiPathWithQuery }).toString()}`;
}

/** `to` 값 검사 — 같은 사이트 `/api/admin/…` 경로·쿼리만 돌려준다. 아니면 null. */
export function parseAdminExportTarget(raw: string | null | undefined): string | null {
  const to = String(raw ?? "").trim();
  if (!to.startsWith("/") || to.startsWith("//")) return null;
  let url: URL;
  try {
    url = new URL(to, "https://dibay.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://dibay.invalid") return null;
  if (!isAdminApiDownloadPath(url.pathname)) return null;
  return `${url.pathname}${url.search}`;
}
