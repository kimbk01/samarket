import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminDeletionRequestsQueue } from "@/components/admin/users/AdminDeletionRequestsQueue";
import { AdminManagementSurfaceRoot } from "@/components/admin/management";
import { MEMBER_ADMIN_COPY_KEY } from "@/lib/admin-users/member-admin-copy-ssot";
import { MEMBER_LIST_DELETION_REQUESTS_KEY } from "@/lib/admin-users/member-list-presentation";
import { ADMIN_USERS_LITE_PAGE_BG } from "@/lib/ui/admin-users-lite-styles";
import { adminServerTranslator } from "@/lib/i18n/admin-server-language";

export default async function AdminMemberDeletionRequestsPage() {
  const t = await adminServerTranslator();
  return (
    <AdminManagementSurfaceRoot proofSurface="users" wave="w2" className={`${ADMIN_USERS_LITE_PAGE_BG} space-y-4 pb-6`}>
      <nav className="text-xs font-medium text-sam-muted" aria-label={t("admin_shell_breadcrumb")}>
        <Link href="/admin/users" className="hover:underline">
          {t(MEMBER_ADMIN_COPY_KEY.member_management)}
        </Link>
        <span className="mx-1.5 text-sam-meta">›</span>
        <span className="text-sam-fg">{t(MEMBER_LIST_DELETION_REQUESTS_KEY)}</span>
      </nav>
      <AdminPageHeader
        titleKey="admin_menu_users_deletion_requests"
        descriptionKey="admin_users_deletion_requests_description"
        titleClassName="text-xl font-bold text-sam-fg"
        descriptionClassName="text-[13px] text-sam-muted"
      />
      <div data-admin-member-deletion-request-queue="1">
        <AdminDeletionRequestsQueue />
      </div>
    </AdminManagementSurfaceRoot>
  );
}
