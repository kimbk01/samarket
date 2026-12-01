import "server-only";

import { COMMUNITY_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";
import { adminDomainCountExact } from "@/lib/admin/domain-dashboard/count-exact";
import { getSupabaseServer } from "@/lib/chat/supabase-server";

/**
 * 신고함 범위 탭 건수 (정보 공유 단독 운영 1단계 · 2026-12-01).
 * 정보 공유 신고(`community_reports`)와 모임 신고(`moim_reports`)를 한 메뉴 「신고함」 안 두 탭으로 보여 줄 때
 * 각 탭의 처리할 건수 — 각 목록 화면의 「처리할 신고」 조건과 같다 (정보 공유 open·reviewing / 모임 received·reviewing).
 * 조회 실패 시 null (탭은 건수 없이 보임).
 */
export type ReportInboxScopeCounts = { community: number | null; moim: number | null };

export async function loadReportInboxScopeCounts(): Promise<ReportInboxScopeCounts> {
  const sb = getSupabaseServer() as unknown as {
    from: (t: string) => {
      select: (c: string, o: { count: "exact"; head: true }) => {
        in: (col: string, v: readonly string[]) => PromiseLike<{ count: number | null; error: { message?: string } | null }>;
      };
    };
  };
  const head = { count: "exact" as const, head: true as const };
  const [community, moim] = await Promise.all([
    adminDomainCountExact(() =>
      sb.from("community_reports").select("id", head).in("status", COMMUNITY_REPORT_ADMIN_ACTIONABLE)
    ),
    adminDomainCountExact(() => sb.from("moim_reports").select("id", head).in("status", ["received", "reviewing"])),
  ]);
  return { community, moim };
}
