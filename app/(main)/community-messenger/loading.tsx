import { MainSegmentPendingLoading } from "@/components/layout/MainSegmentPendingLoading";

/**
 * `/community-messenger` — 허브 첫 화면 = 하단 탭 뼈대와 같은 정지 목록 그림(`BottomNavHubSkeleton`, 계약 개정 2026-12-04) · 통화 화면은 그대로(통화 규정).
 * 그 밖의 하위 화면(연락처 등) 대기 = DIBAY 대기 스피너(450ms 뒤).
 */
export default function CommunityMessengerSegmentLoading() {
  return <MainSegmentPendingLoading />;
}
