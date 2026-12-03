import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { listSupportAssigneeCandidates } from "@/lib/support/support-assignee-candidates.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/support/assignees — 고객센터 담당자 후보 (어드민 감사 5단계 NS7). 읽기 전용.
 * 권한 = `support` (문의를 여는 가드와 같은 키). 후보 = support 권한이 있는 활성 관리자 (담당 지정 서버 판정과 같은 규칙).
 * 지정 자체는 기존 `PATCH /api/admin/support/cases/:id` action=assign (서버가 다시 판정 · 감사 기록).
 * → { ok, assignees: { id, name }[] }
 */
export async function GET() {
  const admin = await requireAdminPermission("support");
  if (!admin.ok) return admin.response;
  const res = await listSupportAssigneeCandidates(admin.sb);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 500 });
  return NextResponse.json({ ok: true, assignees: res.assignees });
}
