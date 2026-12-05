import { PhilifePostDetailSkeleton } from "@/components/community/PhilifeRouteSkeletons";
import { CommunityPostDetailLoadingMark } from "@/components/community/CommunityPostDetailLoadingMark";

/**
 * `/philife/[postId]` 글 상세 — 상세 구조 스켈레톤 (이 경로의 유일한 스켈레톤 소유자).
 * 숨은 표시(`data-community-post-detail-loading`)는 서버가 그려 뼈대가 화면에 붙은 순간부터 첫 화면 층이 알아본다 —
 * 알림 부품은 코드 조각을 받은 뒤에야 돌아서(첫 사용·느린 망), 그 사이 층이 「뼈대 없음」으로 잘못 판정하지 않게.
 * 목록에서 누른 글은 이 뼈대 위를 읽기 첫 화면 층(`CommunityPostEntrySeedLayer`)이 덮는다 — 뼈대는 주소로 바로 연 글에만 보인다.
 */
export default function PhilifePostDetailLoading() {
  return (
    <>
      <span hidden aria-hidden data-community-post-detail-loading="" />
      <CommunityPostDetailLoadingMark />
      <PhilifePostDetailSkeleton />
    </>
  );
}
