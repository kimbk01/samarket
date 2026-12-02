import { Suspense } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminFinanceArchiveView } from "@/components/finance/AdminFinanceArchiveView";

/** 결제·정산 › 보관 기록 (압축본) — docs/data-backup-retention-ssot.md */
export default function AdminFinanceArchivePage() {
  return (
    <div className="space-y-4 p-4">
      <AdminPageHeader titleKey="admin_finance_archive_title" />
      <Suspense fallback={null}>
        <AdminFinanceArchiveView />
      </Suspense>
    </div>
  );
}
