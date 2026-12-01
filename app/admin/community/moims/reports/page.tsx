import { Suspense } from "react";
import { AdminMoimReportsPage } from "@/components/admin/moim/AdminMoimReportsPage";
import { ReportInboxScopeTabs } from "@/components/admin/community/reports/ReportInboxScopeTabs";
import { loadReportInboxScopeCounts } from "@/lib/admin/community-admin/report-inbox-scope-counts";

/** 모임 어드민 (설계 docs/design/moim §8 · 권한 키 moim) — 메뉴 「신고함」의 「모임 신고」 탭 (정보 공유 단독 운영 1단계) */
export default async function Page() {
  const scopeCounts = await loadReportInboxScopeCounts();
  return (
    <Suspense fallback={null}>
      <AdminMoimReportsPage scopeTabs={<ReportInboxScopeTabs active="moim" counts={scopeCounts} />} />
    </Suspense>
  );
}
