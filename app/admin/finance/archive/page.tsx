import { Suspense } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminFinanceArchiveView } from "@/components/finance/AdminFinanceArchiveView";

/** 시스템 › 자료 › 보관 기록 (압축본, 어드민 감사 4단계: 재무 탭에서 옮김 · 주소 그대로) — docs/data-backup-retention-ssot.md */
export default function AdminFinanceArchivePage() {
  return (
    <div className="space-y-4 p-4">
      <AdminPageHeader titleKey="admin_menu_system_data_archive" />
      <Suspense fallback={null}>
        <AdminFinanceArchiveView />
      </Suspense>
    </div>
  );
}
