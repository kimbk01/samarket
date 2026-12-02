import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { loadCommunityAppealRow, loadCommunityAppealsPage } from "@/app/api/admin/community/appeals/community-appeals.server";
import { parseCommunityAdminPeriodFromSearch } from "@/lib/admin/community-admin/community-admin-period";
import { parseCommunityAppealTab } from "@/components/admin/community/appeals/community-appeal-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/community/appeals — 정보 공유 이의신청 목록 (설계 §4-3 C10 · 시안 §4-3)
 * query: tab=pending|accepted|rejected|all (기본 pending) · limit(1~100, 기본 50) · offset
 *        · period=today|7d|30d|custom|all (+from,to = YYYY-MM-DD PHT, 둘 다 포함) — 접수 시각 기준 (다른 정보 공유 목록과 같은 기간 줄)
 *        · caseId=<문의 id> → 그 이의신청 1건만 { ok, row } (판정 시트 단건 열기)
 * → { ok, tab, total, counts: { pending, accepted, rejected, all }, limit, offset, rows }
 * 권한 = 원본(고객지원 문의 `/api/admin/support/cases`)과 같은 `support` 키 — 이의신청 데이터가 고객지원 문의다.
 */
export async function GET(req: NextRequest) {
  // 정보 공유 5단계 D7: 정보 공유 이의신청 목록만 다루는 API — 범위 = 정보 공유 고정이라 `community` 키도 인정
  const gate = await requireAdminPermissionInScope("support", "community");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  // 단건 — 판정 시트 `?caseId=` 가 지금 쪽에 없을 때 (탭·기간과 무관)
  const caseId = (sp.get("caseId") ?? "").trim();
  if (caseId) {
    const one = await loadCommunityAppealRow(gate.sb, caseId);
    if (!one.ok) return NextResponse.json({ ok: false, error: one.error }, { status: one.status });
    return NextResponse.json({ ok: true, row: one.row });
  }
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return NextResponse.json({ ok: false, error: period.error }, { status: 400 });
  const tabRaw = sp.get("tab");
  const tab = tabRaw ? parseCommunityAppealTab(tabRaw) : "pending";
  if (!tab) return NextResponse.json({ ok: false, error: "invalid_tab" }, { status: 400 });
  const limit = Math.min(100, Math.max(1, Number(sp.get("limit") ?? 50) || 50));
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);

  const res = await loadCommunityAppealsPage(gate.sb, { tab, limit, offset, fromIso: period.fromIso, toIso: period.toIso });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
  return NextResponse.json({ ok: true, tab, total: res.total, counts: res.counts, limit, offset, rows: res.rows });
}
