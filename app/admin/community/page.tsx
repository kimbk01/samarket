import { Suspense } from "react";
import { CommunityDashboard } from "@/components/admin/community/dashboard/CommunityDashboard";
import { loadCommunityDomainDashboard } from "@/lib/admin/domain-dashboard/load-community-domain-dashboard";
import { AdminAccessDeniedPanel } from "@/components/admin/AdminAccessDeniedPanel";
import { requireAdminPageAccess } from "@/lib/admin/access/require-admin-page-access";
import { loadCommunityLiveSurfaces } from "@/lib/admin/domain-dashboard/load-community-live-surfaces";
import { getSupabaseServer } from "@/lib/chat/supabase-server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function one(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : null;
}

export default async function AdminCommunityRoute({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  // P1-11 · AD-01: 관리자 actor 를 읽지 못하면(scope 없음) 전체 지표를 보여 주지 않고 거부한다.
  const access = await requireAdminPageAccess("/admin/community");
  if (!access.ok) return <AdminAccessDeniedPanel backHref="/admin" />;
  // 보는 관리자의 권한 — 권한 밖 지표는 숨긴다 (설계 §D-1).
  const scope = { isSuperAdmin: access.actor.isSuperAdmin, permissions: access.actor.permissions };
  const [model, liveSurfaces] = await Promise.all([
    loadCommunityDomainDashboard({
      period: one(sp.period) ?? "7d",
      from: one(sp.from),
      to: one(sp.to),
      scope,
    }),
    // 「지금 앱에 떠 있는 것」 (정보 공유 5단계 S14) — 읽기 실패 = null(화면 「확인 불가」)
    (async () => {
      try {
        return await loadCommunityLiveSurfaces(getSupabaseServer(), { scope });
      } catch (e) {
        console.error("[community dashboard] live surfaces", e instanceof Error ? e.message : e);
        return null;
      }
    })(),
  ]);
  return (
    <Suspense fallback={null}>
      <CommunityDashboard model={model} isSuperAdmin={scope.isSuperAdmin} liveSurfaces={liveSurfaces} />
    </Suspense>
  );
}
