import { AdminExportOpenPage } from "@/components/admin/exports/AdminExportOpenPage";
import { parseAdminExportTarget } from "@/lib/admin/exports/admin-export-open";

/** 앱 안 브라우저에서 여는 관리자 파일 내려받기 페이지 — `lib/admin/exports/admin-export-open.ts` */
export default async function AdminExportOpenRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.to) ? sp.to[0] : sp.to;
  return <AdminExportOpenPage target={parseAdminExportTarget(raw)} />;
}
