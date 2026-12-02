import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { loadCommunityAppealsPage } from "@/app/api/admin/community/appeals/community-appeals.server";
import { parseCommunityAppealTab } from "@/components/admin/community/appeals/community-appeal-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/community/appeals — 정보 공유 이의신청 목록 (설계 §4-3 C10 · 시안 §4-3)
 * query: tab=pending|accepted|rejected|all (기본 pending) · limit(1~100, 기본 50) · offset
 * → { ok, tab, total, counts: { pending, accepted, rejected, all }, limit, offset, rows }
 * 권한 = 원본(고객지원 문의 `/api/admin/support/cases`)과 같은 `support` 키 — 이의신청 데이터가 고객지원 문의다.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("support");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const tabRaw = sp.get("tab");
  const tab = tabRaw ? parseCommunityAppealTab(tabRaw) : "pending";
  if (!tab) return NextResponse.json({ ok: false, error: "invalid_tab" }, { status: 400 });
  const limit = Math.min(100, Math.max(1, Number(sp.get("limit") ?? 50) || 50));
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);

  const res = await loadCommunityAppealsPage(gate.sb, { tab, limit, offset });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
  return NextResponse.json({ ok: true, tab, total: res.total, counts: res.counts, limit, offset, rows: res.rows });
}
