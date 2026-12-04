import { MainSegmentPendingLoading } from "@/components/layout/MainSegmentPendingLoading";

/**
 * `/stores` — 허브 첫 화면 = 하단 탭 뼈대(`BottomNavHubSkeleton` → DIPICK 첫 화면 자리 `StoresHubFirstFold`, 하나뿐인 부품 ·
 * 전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C6). 하위 화면 대기 = DIBAY 대기 스피너(450ms 뒤).
 */
export default function StoresSegmentLoading() {
  return <MainSegmentPendingLoading />;
}
