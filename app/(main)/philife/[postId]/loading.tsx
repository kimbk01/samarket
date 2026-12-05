import { PhilifePostDetailSkeleton } from "@/components/community/PhilifeRouteSkeletons";
import { CommunityPostDetailLoadingMark } from "@/components/community/CommunityPostDetailLoadingMark";

/**
 * `/philife/[postId]` 글 상세 — 상세 구조 스켈레톤 (이 경로의 유일한 스켈레톤 소유자).
 * 목록에서 누른 글은 이 뼈대 위를 읽기 첫 화면 층(`CommunityPostEntrySeedLayer`)이 덮는다 — 뼈대는 주소로 바로 연 글에만 보인다.
 */
export default function PhilifePostDetailLoading() {
  return (
    <>
      <CommunityPostDetailLoadingMark />
      <PhilifePostDetailSkeleton />
    </>
  );
}
