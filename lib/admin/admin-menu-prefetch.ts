/**
 * 관리자 사이드 메뉴 prefetch 화이트리스트 — 전부 켜면 부하↑, 자주 쓰는 leaf만.
 * exact `/admin` + 아래 prefix.
 *
 * 대상 메뉴는 `prefetch={null}`(자동 = 가장 가까운 `loading.tsx` 까지의 틀만) 으로만 켠다.
 * `prefetch={true}` 는 페이지 서버 데이터까지 미리 읽어 — `/admin` 은 대시보드 전체 집계를 서버에서 돌린다 —
 * 사이드 메뉴가 보이는 모든 관리자 화면에서 호출이 늘어난다. 쓰지 않는다.
 */
const PREFETCH_EXACT = new Set(["/admin"]);
const PREFETCH_PREFIXES = [
  "/admin/users",
  "/admin/stores/orders",
  "/admin/store-orders",
  "/admin/customer-platform",
  "/admin/inbox",
  "/admin/reports",
] as const;

export function shouldPrefetchAdminMenuPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const p = path.split("?")[0]?.split("#")[0] ?? "";
  if (!p.startsWith("/admin")) return false;
  if (PREFETCH_EXACT.has(p)) return true;
  return PREFETCH_PREFIXES.some((pre) => p === pre || p.startsWith(`${pre}/`));
}
