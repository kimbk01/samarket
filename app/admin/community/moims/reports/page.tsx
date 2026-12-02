import { Suspense } from "react";
import { AdminAccessDeniedPanel } from "@/components/admin/AdminAccessDeniedPanel";
import { AdminMoimReportsPage } from "@/components/admin/moim/AdminMoimReportsPage";
import { ReportInboxScopeTabs } from "@/components/admin/community/reports/ReportInboxScopeTabs";
import { adminPageRouteActor, requireAdminPageAccess } from "@/lib/admin/access/require-admin-page-access";
import { loadReportInboxScopeCounts } from "@/lib/admin/community-admin/report-inbox-scope-counts";

/**
 * 모임 어드민 (설계 docs/design/moim §8 · 권한 키 moim) — 메뉴 「신고·제재 › 신고함」의 「모임 신고」 탭 (정보 공유 단독 운영 1단계).
 * 탭 건수를 서버에서 세므로 페이지 자체 권한 가드를 먼저 둔다(레이아웃 게이트에만 의존하지 않음).
 */
export default async function Page() {
  const access = await requireAdminPageAccess("/admin/community/moims/reports");
  if (!access.ok) return <AdminAccessDeniedPanel backHref="/admin" />;
  const scopeCounts = await loadReportInboxScopeCounts(adminPageRouteActor(access.actor));
  return (
    <Suspense fallback={null}>
      <AdminMoimReportsPage
        scopeTabs={
          scopeCounts.community.allowed && scopeCounts.moim.allowed ? (
            <ReportInboxScopeTabs active="moim" counts={scopeCounts} />
          ) : null
        }
      />
    </Suspense>
  );
}
