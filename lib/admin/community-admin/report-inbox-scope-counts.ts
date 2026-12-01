import "server-only";

import { COMMUNITY_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";
import { canAccessAdminRoute, type AdminRouteAccessActor } from "@/lib/admin/access/admin-route-access";
import { adminDomainCountExact } from "@/lib/admin/domain-dashboard/count-exact";
import { getSupabaseServer } from "@/lib/chat/supabase-server";

/**
 * 신고함 범위 탭 (정보 공유 단독 운영 1단계 · 2026-12-01).
 * 정보 공유 신고(`community_reports`)와 모임 신고(`moim_reports`)를 한 메뉴 「신고함」 안 두 탭으로 보여 줄 때,
 * 관리자가 **열 수 있는 탭만** 처리할 건수를 센다 — 각 목록의 「처리할 신고」 조건과 같다
 * (정보 공유 open·reviewing / 모임 received·reviewing, 신고 행 수). 권한 없는 탭은 세지 않고 숨긴다. 조회 실패 시 count null.
 */
export const REPORT_INBOX_SCOPE_PATH = {
  community: "/admin/community/reports",
  moim: "/admin/community/moims/reports",
} as const;

export type ReportInboxScopeKey = keyof typeof REPORT_INBOX_SCOPE_PATH;
export type ReportInboxScopeCounts = Record<ReportInboxScopeKey, { allowed: boolean; count: number | null }>;

type CountClient = {
  from: (t: string) => {
    select: (c: string, o: { count: "exact"; head: true }) => {
      in: (col: string, v: readonly string[]) => PromiseLike<{ count: number | null; error: { message?: string } | null }>;
    };
  };
};

export async function loadReportInboxScopeCounts(actor: AdminRouteAccessActor): Promise<ReportInboxScopeCounts> {
  const allowed = {
    community: canAccessAdminRoute(REPORT_INBOX_SCOPE_PATH.community, actor),
    moim: canAccessAdminRoute(REPORT_INBOX_SCOPE_PATH.moim, actor),
  };
  const sb = getSupabaseServer() as unknown as CountClient;
  const head = { count: "exact" as const, head: true as const };
  const [community, moim] = await Promise.all([
    allowed.community
      ? adminDomainCountExact(() =>
          sb.from("community_reports").select("id", head).in("status", COMMUNITY_REPORT_ADMIN_ACTIONABLE)
        )
      : Promise.resolve(null),
    allowed.moim
      ? adminDomainCountExact(() => sb.from("moim_reports").select("id", head).in("status", ["received", "reviewing"]))
      : Promise.resolve(null),
  ]);
  return {
    community: { allowed: allowed.community, count: community },
    moim: { allowed: allowed.moim, count: moim },
  };
}
