import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdminPlatformEventsListClient } from "@/components/admin/platform-events/AdminPlatformEventsListClient";
import { AdsConsoleEditorNotice } from "@/components/admin/ads-console/AdsConsoleEditorNotice";

/** 이벤트 관리 — 이벤트 배너(광고) 노출·순서는 광고·배너 (광고 설계 v4 7-19 · 2026-12-01) — 맨 위 안내 링크 */
export default function AdminPlatformEventsPage() {
  return (
    <div className="space-y-3">
      <AdsConsoleEditorNotice screen="platform_events" />
      <Suspense fallback={<AdminLoadingFallback />}>
        <AdminPlatformEventsListClient />
      </Suspense>
    </div>
  );
}
