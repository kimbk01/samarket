import { MainSegmentPendingLoading } from "@/components/layout/MainSegmentPendingLoading";

/**
 * `/philife/**` 세그먼트 로딩.
 * - 허브 첫 화면(`/philife`): 하단 탭 뼈대와 **같은 그림** — `MainSegmentPendingLoading` → `BottomNavHubSkeleton` → `PhilifeHubFirstFold`
 *   (기억한 이벤트 배너 칸 + 실제 격자 피드 뼈대, 정지 그림 · 감사 L3·L13 2026-12-05).
 *   피드 자체 첫 데이터 대기도 같은 피드 뼈대라 「뼈대 → 빈 화면 → 피드」가 생기지 않는다.
 * - 하위 화면에는 피드 뼈대를 두지 않는다(설계서 §13-2·3: 피드가 아닌 화면에 피드가 보이고 2번 깜빡임).
 *   하위 화면 뼈대 소유자: `[postId]/loading.tsx` · `write/page.tsx` Suspense · `my/page.tsx` Suspense.
 *   그 밖의 하위 화면 대기 = DIBAY 대기 스피너(450ms 뒤).
 */
export default function PhilifeSegmentLoading() {
  return <MainSegmentPendingLoading />;
}
