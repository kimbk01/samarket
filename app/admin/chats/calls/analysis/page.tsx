import { redirect } from "next/navigation";

/**
 * 옛 「강제 종료 분석」 화면 — telRING SSOT (Owner 2026-12-02 · 설계 §3-4): 활성 통화·통화 기록·강제 종료 기록이 통화 화면 탭과 중복이라
 * 통화 기록·강제 종료 화면 「강제 종료 기록」 탭의 사유별·관리자별 카드 1개로 합쳤다. 옛 주소는 그 탭으로 이동만.
 */
export default function AdminChatsCallsAnalysisPage() {
  redirect("/admin/chats/calls?tab=audits");
}
