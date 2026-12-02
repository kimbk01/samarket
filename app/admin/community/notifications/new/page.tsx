import { Suspense } from "react";
import { CommunityNotificationComposePage } from "@/components/admin/community/notifications/community-notification-scope";

/** 정보 공유 › 알림 › 알림 보내기 (범위판 · 원본 `/admin/notifications/create`) */
export default function Page() {
  return (
    <Suspense fallback={<div className="p-4 text-sam-muted">…</div>}>
      <CommunityNotificationComposePage />
    </Suspense>
  );
}
