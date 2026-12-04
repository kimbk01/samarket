import { MainSegmentPendingLoading } from "@/components/layout/MainSegmentPendingLoading";

/** `/stores` — 허브 첫 화면 = 하단 탭 뼈대와 같은 정지 그림(`BottomNavHubSkeleton`, 계약 개정 2026-12-04). 하위 화면 대기 = DIBAY 대기 스피너(450ms 뒤). */
export default function StoresSegmentLoading() {
  return <MainSegmentPendingLoading />;
}
