import { redirect } from "next/navigation";

/** 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 내부 도구 — 운영 DB 저장 0건(코드 예시 데이터만 보임) · 메뉴 숨김(화면 코드 보존). */
export default function AdminRetiredRoutePage() {
  redirect("/admin/customer-platform");
}
