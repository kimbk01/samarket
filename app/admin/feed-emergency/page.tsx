import { redirect } from "next/navigation";

/** 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 피드 긴급 차단 — 저장값을 앱이 읽는 코드가 없음(/api/feed/emergency 호출 0곳) · 메뉴 숨김(화면 코드 보존). */
export default function AdminRetiredRoutePage() {
  redirect("/admin/customer-platform");
}
