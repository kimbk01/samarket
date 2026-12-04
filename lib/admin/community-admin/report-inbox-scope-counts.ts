import "server-only";

import { COMMUNITY_REPORT_LISTED_TARGET_TYPES } from "@/lib/admin/admin-action-queue";
import { COMMUNITY_REPORT_ADMIN_ACTIONABLE, MOIM_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";
import { canAccessAdminRoute, type AdminRouteAccessActor } from "@/lib/admin/access/admin-route-access";
import { adminDomainCountExact } from "@/lib/admin/domain-dashboard/count-exact";
import { getSupabaseServer } from "@/lib/chat/supabase-server";

/**
 * 신고함 범위 탭 (정보 공유 단독 운영 1단계 · 2026-12-01).
 * 정보 공유 신고(`community_reports`)와 모임 신고(`moim_reports`)를 한 메뉴 「신고함」 안 두 탭으로 보여 줄 때의 처리할 건수.
 * 단위는 대시보드 「처리할 일」과 같다 (재감사: 목록·대시보드와 단위가 달라 숫자가 어긋났음):
 * - 정보 공유 = 처리 대기·검토 중 신고의 **대상 묶음 수** (목록 `admin_community_report_groups_page`·대시보드 큐와 같은 단위·대상 종류)
 * - 모임 = **처리 대기(접수 + 검토 중)** 건수 (모임 신고 목록 기본 탭 「처리 대기」·처리 대기 칸 `moim_reports` 와 같음 · 재감사 v2 1-1)
 * 두 탭을 모두 열 수 있는 관리자에게만 탭을 그리므로 그때만 센다. 그 밖에는 조회 없이 null. 조회 실패 시 count null.
 */
export const REPORT_INBOX_SCOPE_PATH = {
  community: "/admin/community/reports",
  moim: "/admin/community/moims/reports",
} as const;

export type ReportInboxScopeKey = keyof typeof REPORT_INBOX_SCOPE_PATH;
export type ReportInboxScopeCounts = Record<ReportInboxScopeKey, { allowed: boolean; count: number | null }>;

type Res = { count?: number | null; data?: unknown; error: { message?: string } | null };
type ScopeClient = {
  from: (t: string) => {
    select: (
      c: string,
      o?: { count: "exact"; head: true }
    ) => {
      in: (col: string, v: readonly string[]) => {
        in: (col: string, v: readonly string[]) => { limit: (n: number) => PromiseLike<Res> };
      } & PromiseLike<{ count: number | null; error: { message?: string } | null }>;
    };
  };
};

/** Supabase 행 응답 상한(max_rows 기본 1000) 안 — 이 수에 닿으면 잘린 값일 수 있어 숫자를 숨긴다(null). */
const SCOPE_SCAN_LIMIT = 1000;

async function countCommunityReportGroups(sb: ScopeClient): Promise<number | null> {
  try {
    const res = await sb
      .from("community_reports")
      .select("target_type, target_id")
      .in("status", COMMUNITY_REPORT_ADMIN_ACTIONABLE)
      .in("target_type", COMMUNITY_REPORT_LISTED_TARGET_TYPES)
      .limit(SCOPE_SCAN_LIMIT);
    if (res.error || !Array.isArray(res.data) || res.data.length >= SCOPE_SCAN_LIMIT) return null;
    const keys = new Set(
      res.data.map((row) => {
        const r = row as { target_type?: unknown; target_id?: unknown };
        return `${String(r.target_type ?? "")}:${String(r.target_id ?? "")}`;
      })
    );
    return keys.size;
  } catch {
    return null;
  }
}

export async function loadReportInboxScopeCounts(actor: AdminRouteAccessActor): Promise<ReportInboxScopeCounts> {
  const allowed = {
    community: canAccessAdminRoute(REPORT_INBOX_SCOPE_PATH.community, actor),
    moim: canAccessAdminRoute(REPORT_INBOX_SCOPE_PATH.moim, actor),
  };
  if (!allowed.community || !allowed.moim) {
    return { community: { allowed: allowed.community, count: null }, moim: { allowed: allowed.moim, count: null } };
  }
  const sb = getSupabaseServer() as unknown as ScopeClient;
  const [community, moim] = await Promise.all([
    countCommunityReportGroups(sb),
    adminDomainCountExact(() =>
      sb.from("moim_reports").select("id", { count: "exact", head: true }).in("status", MOIM_REPORT_ADMIN_ACTIONABLE)
    ),
  ]);
  return { community: { allowed: true, count: community }, moim: { allowed: true, count: moim } };
}
