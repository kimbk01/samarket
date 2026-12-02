import { Suspense } from "react";
import { CommunityNotificationSentPage } from "@/components/admin/community/notifications/community-notification-scope";

/** 정보 공유 › 알림 › 보낸 알림 (범위판 · 원본 `/admin/notifications`) */
export default function Page() {
  return (
    <Suspense fallback={<div className="p-4 text-sam-muted">…</div>}>
      <CommunityNotificationSentPage />
    </Suspense>
  );
}
