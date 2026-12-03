import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { isAdminListUuid } from "@/lib/admin/pagination/parse-admin-list-page";
import { parseSanctionLedgerQuery } from "@/lib/admin-reports/admin-sanction-ledger-query";
import { loadSanctionLedgerCursorPage } from "@/lib/admin-reports/admin-sanction-ledger-unified.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

/**
 * 이 회원 대상 신고 id 상한 — 신고 처리 기록(report_actions)을 `report_id in (…)` 로 좁힌다.
 * 넘으면 최근 신고 1,000건분만 보이고 `reportsCapped`·`partial` 로 화면에 「일부」 를 알린다(예고 없이 자르지 않음).
 */
const MEMBER_REPORT_ID_CAP = 1000;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users/{id}/sanctions — 회원 상세 「제재」 탭 (어드민 감사 5단계 G6). 읽기 전용.
 * 제재 기록(`/api/admin/reports/sanction-ledger`)과 같은 원장·같은 권한(`users` 키 + 원장·scope 별 도메인 화면 열람 권한)을
 * 이 회원으로 좁혀 커서 모드로 돌려준다: 신고 처리 기록(이 회원 대상 신고) · 기능 제한·경고(sanctions) · 계정 조치 ·
 * 모임 제재(회원·모임장 대상). 광고 제재 종료 기록은 회원 칸이 없어 「조건 제외」로 알린다.
 * query: limit(20/50/100) · cursor(첫 쪽은 빈 값) · from/to(PHT 날짜)
 * → { ok, rows, total, nextCursor, sourceCounts, includedSources, excludedSources, partial, reportsCapped }
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminPermission("users");
  if (!admin.ok) return admin.response;
  const { id } = await ctx.params;
  const userId = String(id ?? "").trim().toLowerCase();
  if (!isAdminListUuid(userId)) return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });

  const sp = new URLSearchParams(req.nextUrl.searchParams);
  sp.delete("action_type");
  sp.delete("q");
  const parsed = parseSanctionLedgerQuery(sp);
  const cursor = String(sp.get("cursor") ?? "").trim();

  try {
    // 상한 + 1건을 읽어 넘침을 안다 (최근 신고 먼저)
    const { data: reps, error: repErr } = await admin.sb
      .from("reports")
      .select("id")
      .eq("target_id", userId)
      .order("created_at", { ascending: false })
      .limit(MEMBER_REPORT_ID_CAP + 1);
    if (repErr) throw repErr;
    const allIds = ((reps ?? []) as { id: string }[]).map((r) => r.id);
    const reportsCapped = allIds.length > MEMBER_REPORT_ID_CAP;
    const reportIds = allIds.slice(0, MEMBER_REPORT_ID_CAP);
    const result = await loadSanctionLedgerCursorPage(admin.sb, parsed, cursor, admin.actor, {
      targetIds: [userId],
      reportIds,
    });
    return NextResponse.json({ ok: true, ...result, partial: result.partial || reportsCapped, reportsCapped });
  } catch (e) {
    return internalErrorResponse("member_sanctions_load_failed", "[/api/admin/users/[id]/sanctions GET]", e, 500);
  }
}
