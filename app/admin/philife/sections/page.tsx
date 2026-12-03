import { redirect } from "next/navigation";

/**
 * 옛 Philife 어드민 주소 — 화면을 다시 내보내면 경로 권한이 `/admin/philife`(전원)로 판정돼 권한 없는 관리자도 화면 틀이 열렸다.
 * 정보 공유 주소로 넘겨 그 주소의 권한 규칙을 그대로 쓴다 (어드민 감사 2단계 PM15 · 2026-12-03).
 */
export default function LegacyPhilifeAdminRedirect() {
  redirect("/admin/community/sections");
}
