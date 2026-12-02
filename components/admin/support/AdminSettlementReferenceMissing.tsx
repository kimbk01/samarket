"use client";

import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminErrorState, AdminTechDetails } from "@/components/admin/ui/AdminStateViews";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/** 정산-2 — 고객지원 정산 참조의 기록이 없거나(레거시 store_settlements 운영 0행) 조회 실패일 때. */
export function AdminSettlementReferenceMissing({ referenceId, failed }: { referenceId: string; failed: boolean }) {
  const { language, t } = useI18n();
  const ko = language !== "en";
  return (
    <div className="space-y-4 p-4 md:p-6" data-testid="admin-settlement-reference-missing">
      <AdminPageHeader titleKey="admin_support_link_settlement" backHref="/admin/support" />
      {failed ? (
        <AdminErrorState ko={ko} code="load_failed" />
      ) : (
        <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-4 text-sm text-sam-muted">
          {t("admin_dipick_v2_support_settlement_ref_missing")}
          <AdminTechDetails ko={ko}>referenceId={referenceId}</AdminTechDetails>
        </div>
      )}
      <Link href="/admin/store-settlements" className="sam-text-body-secondary text-signature underline">
        {t("admin_dipick_v2_support_settlement_ref_open_ledger")}
      </Link>
    </div>
  );
}
