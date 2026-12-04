import { MainSegmentPendingLoading } from "@/components/layout/MainSegmentPendingLoading";

/**
 * `/market` 세그먼트 — 허브 첫 화면 = 하단 탭 뼈대와 같은 정지 사진 격자(`BottomNavHubSkeleton`, 계약 개정 2026-12-04).
 * 본문은 클라 피드 캐시가 채우고, 캐시가 없으면 `HomeProductList` 도 같은 격자로 기다린다. 하위 화면 대기 = DIBAY 대기 스피너(450ms 뒤).
 */
export default function MarketSegmentLoading() {
  return <MainSegmentPendingLoading />;
}
