import { redirect } from "next/navigation";
import { adminMenuLegacyRedirectTarget } from "@/lib/admin/admin-menu-legacy-redirects";

/**
 * 옛 프로모션 홈 — 어드민 감사 4단계 (§1-3 · 2026-12-03): 「프로모션」 탭 삭제, 광고·이벤트 탭 첫 화면으로 흡수.
 * 하위 주소(entry · os-start · intro · banners · notifications)는 그대로 열린다.
 */
export default function AdminPromotionLandingPage() {
  redirect(adminMenuLegacyRedirectTarget("/admin/platform-promotion"));
}
