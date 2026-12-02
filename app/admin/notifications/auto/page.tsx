import { Suspense } from "react";
import { AdminNotificationAutoStatusPage } from "@/components/admin/notifications/auto/AdminNotificationAutoStatusPage";

export default function Page() {
  return (
    <Suspense fallback={<div className="p-4 text-sam-muted">…</div>}>
      <AdminNotificationAutoStatusPage />
    </Suspense>
  );
}
