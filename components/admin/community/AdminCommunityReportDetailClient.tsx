"use client";

/**
 * `/admin/reports/[id]` — 피드 신고 상세 (설계 §C-3).
 * 처리함 오른쪽 시트와 **같은 처리 패널**(`CommunityReportDecisionPanel`)을 그대로 쓴다 — 두 번째 구현 없음.
 * 「목록으로」는 returnTo(처리함의 탭·필터·페이지) → 없으면 처리함.
 */
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { CommunityReportAdminRow } from "@/lib/community-feed/admin-community-reports";
import { readAdminReturnToFromSearch } from "@/lib/admin/admin-operation-return-context";
import { ARO_IA_001_COMMUNITY_REPORTS_PATH } from "@/lib/admin/aro-ia-001-community-common-links";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { CommunityReportDecisionPanel } from "@/components/admin/community/reports/CommunityReportDecisionPanel";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

export function AdminCommunityReportDetailClient({ initialRow }: { initialRow: CommunityReportAdminRow }) {
  const { t } = useI18n();
  const sp = useSearchParams();
  const backHref = readAdminReturnToFromSearch(sp) ?? ARO_IA_001_COMMUNITY_REPORTS_PATH;
  return (
    <div className="mx-auto max-w-3xl space-y-3" data-admin-community-report-detail={initialRow.id}>
      <AdminPageHeader
        titleKey="admin_community_reports_handle_title"
        descriptionKey="admin_community_reports_detail_desc"
        actions={{
          secondary: [
            <AdminActionLink key="back" href={backHref} variant="secondary">
              {t("admin_community_reports_back_to_list")}
            </AdminActionLink>,
          ],
        }}
      />
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-4">
        <CommunityReportDecisionPanel reportId={initialRow.id} initialRow={initialRow} />
      </div>
    </div>
  );
}
