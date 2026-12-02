import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdminPlatformEventsListClient } from "@/components/admin/platform-events/AdminPlatformEventsListClient";

/**
 * 정보 공유 › 광고 › 이벤트 — 공통 이벤트(`/admin/platform-events`) 범위판, 기존 `?domain=community` 거름 고정 (설계 info-share §5-2).
 * 원본 맨 위 안내(이벤트 배너 자리 → 앱 공통 자리·순서)는 다른 도메인 화면으로 나가는 링크라 범위판에는 두지 않는다.
 */
export default function AdminCommunityEventsPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdminPlatformEventsListClient lockedDomain="community" />
    </Suspense>
  );
}
