import { redirect } from "next/navigation";

/** 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「전체 처리 대기함」 한 곳 — 같은 카드 화면은 시스템 › 전체 처리 대기함(/admin/customer-platform). */
export default function AdminRetiredRoutePage() {
  redirect("/admin/customer-platform");
}
