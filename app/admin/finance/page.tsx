import { Suspense } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminFinanceSettlementView } from "@/components/admin/finance/settlement/AdminFinanceSettlementView";

/** 결제·정산 한 화면 — 회원 | 매장 요약 · [회원] [매장] [처리 대기] [관리자 조치] [보관 기록] */
export default function AdminFinancePage() {
  return (
    <div className="min-w-0 space-y-4 p-4">
      <AdminPageHeader titleKey="admin_menu_store_finance" />
      <Suspense fallback={null}>
        <AdminFinanceSettlementView />
      </Suspense>
    </div>
  );
}
