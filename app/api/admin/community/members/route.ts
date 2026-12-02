/**
 * GET /api/admin/community/members — 커뮤니티 작성자 조회 (설계 §C-10). 읽기 전용.
 * query: q(닉네임·아이디·DIBAY ID·회원 UUID) · restricted=1 · account=suspended|active ·
 *        sort=recent|posts|comments|joined|nickname · period=today|7d|30d|custom|all (+from,to YYYY-MM-DD, 마닐라)
 *        — 기간 안에 글·댓글을 쓴 회원만 · limit(≤100) · offset
 *        · tabCounts=1 — 탭(전체·활동 제한·계정 정지)별 건수를 같은 조건(탭 제외: 검색어·기간)으로 함께 준다
 *          (정보 공유 단독 운영 2단계 · 탭 건수 표준 E10, 목록과 병렬 · 같은 DB 함수를 1행으로 불러 total 만 읽음)
 * → { ok, total, limit, offset, period, rows: CommunityMemberRow[], tabCounts? }
 */
import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import {
  parseCommunityAdminPage,
  parseCommunityAdminPeriodFromSearch,
} from "@/lib/admin/community-admin/community-admin-period";
import { COMMUNITY_MEMBER_SORTS, type CommunityMemberSort } from "@/lib/admin/community-admin/community-admin-read-contract";
import {
  communityPeriodError,
  communityReadError,
  isMissingRpcError,
} from "@/lib/admin/community-admin/community-admin-read-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireCommunityAdmin("read");
  if (!gate.ok) return gate.response;
  const sb = gate.sb;
  const sp = req.nextUrl.searchParams;

  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return communityPeriodError(period.error);
  const { limit, offset } = parseCommunityAdminPage(sp);
  const sortRaw = String(sp.get("sort") ?? "").trim();
  const sort: CommunityMemberSort = (COMMUNITY_MEMBER_SORTS as readonly string[]).includes(sortRaw)
    ? (sortRaw as CommunityMemberSort)
    : "recent";
  const accountRaw = String(sp.get("account") ?? "").trim();
  const account = accountRaw === "suspended" || accountRaw === "active" ? accountRaw : null;
  const restricted = sp.get("restricted") === "1" || sp.get("restricted") === "true";
  const q = String(sp.get("q") ?? "").trim().slice(0, 60) || null;

  /** 탭 건수 — 화면 탭 정의(전체 = 제한·계정 조건 없음 · 활동 제한 = restricted · 계정 정지 = account=suspended)와 같은 조건 */
  async function countOf(tab: { restricted: boolean; account: "suspended" | null }): Promise<number | null> {
    try {
      const { data, error } = await sb.rpc("admin_community_members", {
        p_q: q,
        p_restricted: tab.restricted,
        p_account: tab.account,
        p_sort: "recent",
        p_limit: 1,
        p_offset: 0,
        p_from: period.ok ? period.fromIso : null,
        p_to: period.ok ? period.toIso : null,
      });
      const res = (data ?? {}) as { ok?: boolean; total?: number };
      return error || res.ok !== true ? null : Number(res.total ?? 0);
    } catch {
      return null;
    }
  }
  const tabCountsPromise =
    sp.get("tabCounts") === "1"
      ? Promise.all([
          countOf({ restricted: false, account: null }),
          countOf({ restricted: true, account: null }),
          countOf({ restricted: false, account: "suspended" }),
        ]).then(([all, restrictedCount, suspended]) => ({ all, restricted: restrictedCount, suspended }))
      : Promise.resolve(undefined);

  const { data, error } = await gate.sb.rpc("admin_community_members", {
    p_q: q,
    p_restricted: restricted,
    p_account: account,
    p_sort: sort,
    p_limit: limit,
    p_offset: offset,
    p_from: period.fromIso,
    p_to: period.toIso,
  });
  if (error) {
    if (isMissingRpcError(error)) return communityReadError("rpc_missing", 503, { rpc: "admin_community_members" });
    return communityReadError(error.message, 500);
  }
  const res = (data ?? {}) as { ok?: boolean; error?: string; total?: number; rows?: unknown[] };
  if (res.ok !== true) return communityReadError(res.error ?? "members_failed", res.error === "forbidden" ? 403 : 500);
  const tabCounts = await tabCountsPromise;
  return NextResponse.json({
    ok: true,
    total: Number(res.total ?? 0),
    limit,
    offset,
    period: { period: period.period, from: period.fromDate, to: period.toDate, fromIso: period.fromIso, toIso: period.toIso },
    filters: { q, restricted, account, sort },
    rows: Array.isArray(res.rows) ? res.rows : [],
    ...(tabCounts ? { tabCounts } : {}),
  });
}
