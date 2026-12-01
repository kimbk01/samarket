import { redirect } from "next/navigation";

/** 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 추천 — 앱이 읽는 코드 0곳·노출 기록원 없음·운영 DB 저장 0건 · 메뉴 숨김(화면 코드 보존). */
export default function AdminRetiredRoutePage() {
  redirect("/admin/platform-promotion");
}
