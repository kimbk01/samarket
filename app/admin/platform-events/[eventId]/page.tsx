import { AdminPlatformEventEditorClient } from "@/components/admin/platform-events/AdminPlatformEventEditorClient";
import { normalizeAdminDomainScope } from "@/lib/admin/list-query/admin-domain-scope-core";

export default async function AdminPlatformEventEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { eventId } = await params;
  const sp = await searchParams;
  const raw = Array.isArray(sp.domain) ? sp.domain[0] : sp.domain;
  // 어드민 감사 5단계 PR8: 새로 만든 뒤 넘어온 `?domain=` — 노출 설정의 배너 자리 기본값
  const defaultDomain = normalizeAdminDomainScope(raw) || undefined;
  return <AdminPlatformEventEditorClient eventId={String(eventId ?? "")} defaultDomain={defaultDomain} />;
}
