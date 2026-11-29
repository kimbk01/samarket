import { AdminDashboardPage } from "@/components/admin/dashboard/AdminDashboardPage";
import { loadAdminDashboardPageInitial } from "@/lib/admin/metrics/load-admin-dashboard-page-initial";

/**
 * 운영 홈 = 통합 대시보드 (설계 v4 §3 · F4).
 * 서버가 같은 overview 출처로 1회 시드 → 첫 paint에 숫자. 실패·비로그인은 클라가 `/api/admin/dashboard/overview` 로 읽는다.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = searchParams ? await searchParams : {};
  const initial = await loadAdminDashboardPageInitial({
    tabRaw: sp.tab,
    periodRaw: sp.period,
  });
  return <AdminDashboardPage initial={initial ?? undefined} />;
}
