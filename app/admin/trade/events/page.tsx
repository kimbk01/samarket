import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdminPlatformEventsListClient } from "@/components/admin/platform-events/AdminPlatformEventsListClient";

/**
 * 마켓 › 광고·홍보 › 이벤트 — 공통 이벤트(`/admin/platform-events`) 범위판, 기존 `?domain=trade` 거름 고정 (어드민 감사 6단계 G11 · 정보 공유 이벤트 범위판과 같은 방식).
 * 원본 맨 위 안내(이벤트 배너 자리 → 앱 공통 자리·순서)는 다른 도메인 화면으로 나가는 링크라 범위판에는 두지 않는다.
 */
export default function AdminTradeEventsPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdminPlatformEventsListClient lockedDomain="trade" />
    </Suspense>
  );
}
