import { redirect } from "next/navigation";
import { adminMenuLegacyRedirectTarget } from "@/lib/admin/admin-menu-legacy-redirects";

/**
 * 옛 「운영 이력」 안내 화면 (안내 문구뿐) — 어드민 감사 4단계 L5 (2026-12-03): 회원 전체 조치 기록 = 회원·제재 › 제재 기록
 * (`/admin/reports/log`, 같은 users 권한). 회원 한 명의 운영 이력은 회원 상세 「운영 이력」 탭 그대로.
 */
export default function AdminMemberOpsHistoryEntryPage() {
  redirect(adminMenuLegacyRedirectTarget("/admin/users/ops-history"));
}
