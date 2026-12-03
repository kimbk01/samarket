import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { isAdminListUuid } from "@/lib/admin/pagination/parse-admin-list-page";
import { parseSanctionLedgerQuery } from "@/lib/admin-reports/admin-sanction-ledger-query";
import { loadSanctionLedgerCursorPage } from "@/lib/admin-reports/admin-sanction-ledger-unified.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users/{id}/sanctions — 회원 상세 「제재」 탭 (어드민 감사 5단계 G6). 읽기 전용.
 * 제재 기록(`/api/admin/reports/sanction-ledger`)과 같은 원장·같은 권한(`users` 키 + 원장·scope 별 도메인 화면 열람 권한)을
 * 이 회원으로 좁혀 커서 모드로 돌려준다: 신고 처리 기록(이 회원 대상 신고) · 기능 제한·경고(sanctions) · 계정 조치 ·
 * 모임 제재(회원·모임장 대상). 광고 제재 종료 기록은 회원 칸이 없어 「조건 제외」로 알린다.
 * query: limit(20/50/100) · cursor(첫 쪽은 빈 값) · from/to(PHT 날짜)
 * → { ok, rows, total, nextCursor, sourceCounts, includedSources, excludedSources, partial }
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
    const { data: reps, error: repErr } = await admin.sb.from("reports").select("id").eq("target_id", userId).limit(1000);
    if (repErr) throw new Error(repErr.message);
    const reportIds = ((reps ?? []) as { id: string }[]).map((r) => r.id);
    const result = await loadSanctionLedgerCursorPage(admin.sb, parsed, cursor, admin.actor, {
      targetIds: [userId],
      reportIds,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "member_sanctions_load_failed" },
      { status: 500 }
    );
  }
}
