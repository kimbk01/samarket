import { AdminPlatformEventEditorClient } from "@/components/admin/platform-events/AdminPlatformEventEditorClient";
import { normalizeAdminDomainScope } from "@/lib/admin/list-query/admin-domain-scope-core";

/** 어드민 감사 5단계 PR8: 목록의 `?domain=` 을 편집 화면 기본값으로 넘긴다 */
export default async function AdminPlatformEventNewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.domain) ? sp.domain[0] : sp.domain;
  const defaultDomain = normalizeAdminDomainScope(raw) || undefined;
  return <AdminPlatformEventEditorClient eventId={null} defaultDomain={defaultDomain} />;
}
