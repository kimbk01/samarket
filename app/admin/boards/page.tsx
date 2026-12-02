import { redirect } from "next/navigation";

/**
 * 옛 게시판 관리 — 앱은 `boards` 표를 읽지 않는다(정보 공유 분류 정본 = 주제 `community_topics`).
 * 메뉴·링크 없는 고아 화면이라 화면을 지우고 주소는 「설정 › 주제」로 넘긴다 (정보 공유 단독 운영 1단계 · 2026-12-01).
 * 이 화면만 쓰던 `/api/admin/boards` 도 함께 지운다. `boards` 표는 그대로 둔다(데이터 변경 없음).
 */
export default function LegacyBoardsRedirect() {
  redirect("/admin/community/topics");
}
