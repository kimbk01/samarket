import { Suspense } from "react";
import { AdminNotificationHistoryPage } from "@/components/admin/notifications/history/AdminNotificationHistoryPage";

/** 알림 › 발송 내역 (감사 2026-12-02 · 시안 ③) — 출처 탭은 주소 `source=` 로 유지(useSearchParams → Suspense). */
export default function Page() {
  return (
    <Suspense fallback={<div className="p-4 text-sam-muted">…</div>}>
      <AdminNotificationHistoryPage />
    </Suspense>
  );
}
