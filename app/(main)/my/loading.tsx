import { MainSegmentPendingLoading } from "@/components/layout/MainSegmentPendingLoading";

/**
 * `/my` 세그먼트 로딩 경계 — 공용 `MainSegmentPendingLoading`.
 * - 허브 첫 화면(`/my`, `/mypage` 와 같은 화면): 하단 탭 뼈대와 같은 내정보 첫 화면 자리(`BottomNavHubSkeleton hub="mypage"` →
 *   `MypageHubFirstFold`)를 그린다. 예전 주석의 「스켈레톤 없이 비움」은 사실과 달랐다(전체 감사 M5).
 * - 하위 화면: DIBAY 대기 스피너(450ms 뒤).
 */
export default function MySegmentLoading() {
  return <MainSegmentPendingLoading />;
}
