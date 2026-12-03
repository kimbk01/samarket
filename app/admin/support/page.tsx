import { redirect } from "next/navigation";
import { AdminSupportPage } from "@/components/admin/support/AdminSupportPage";
import { adminMenuLegacyRedirectTarget } from "@/lib/admin/admin-menu-legacy-redirects";

/**
 * 고객센터 문의함. 어드민 감사 4단계 NS10 (2026-12-03): 옛 매장 문의 사본 보기(`?view=store_inquiries`)는
 * 배달·매장 › 매장 문의 한 곳으로 넘긴다 (도착 화면은 모든 관리자가 연다 — 열던 사람 그대로).
 */
export default async function AdminSupportRoutePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const view = Array.isArray(sp.view) ? sp.view[0] : sp.view;
  if (view === "store_inquiries") redirect(adminMenuLegacyRedirectTarget("/admin/support?view=store_inquiries"));
  return <AdminSupportPage />;
}
