import { AdminAccessDeniedPanel } from "@/components/admin/AdminAccessDeniedPanel";
import { requireAdminPageAccess } from "@/lib/admin/access/require-admin-page-access";
import { AdminYoutubeNewsPage } from "@/components/admin/community/AdminYoutubeNewsPage";

/** 어드민 정보 공유 「유튜브 뉴스」 — 설계 §3-7 */
export default async function AdminYoutubeNewsRoute() {
  const access = await requireAdminPageAccess("/admin/community/youtube-news");
  if (!access.ok) return <AdminAccessDeniedPanel backHref="/admin" />;
  return <AdminYoutubeNewsPage />;
}
