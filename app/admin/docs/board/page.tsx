import { redirect } from "next/navigation";

/** 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 게시판 사용 설명서 파일(docs/admin-guide-board.md)이 저장소에 없어 늘 깨지던 화면 — 메뉴 숨김 · 채팅 사용 설명서로 이동. */
export default function AdminRetiredRoutePage() {
  redirect("/admin/docs/chat");
}
