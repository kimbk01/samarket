import { BottomNavHubSkeleton } from "@/components/layout/BottomNavHubSkeleton";

/**
 * 모임 첫 화면(`/moim`) 로딩 경계 — 라운지 메뉴 전환·하단 탭 뼈대와 **같은 그림**(`MoimHubFirstFold`) (감사 L8 · Owner 「승인, 구현」 2026-12-05).
 * 예전에는 이 경계가 없어 서버 응답 동안 본문이 비었다(「뼈대 → 빈 화면 → 모임」).
 * 라우트 그룹 `(home)` 안에 두어 모임 첫 화면만 감싼다 — 하위 화면(상세·글·관리 등)은 예전 동작 그대로(이 경계 밖).
 */
export default function MoimHomeLoading() {
  /** 탭 프레임 뼈대와 같은 도메인 색 — 목표 주소를 넘긴다 */
  return <BottomNavHubSkeleton hub="moim" targetPath="/moim" />;
}
