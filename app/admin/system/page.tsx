import { redirect } from "next/navigation";

/** 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 가짜 고정 숫자(가동률·활성 사용자·에러율) 화면 — 메뉴 숨김. 실제 상태는 「시스템 상태」(/admin/runtime-health). */
export default function AdminRetiredRoutePage() {
  redirect("/admin/runtime-health");
}
