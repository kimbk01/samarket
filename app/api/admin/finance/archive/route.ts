import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import type { ArchiveBackupItem } from "@/lib/finance/archive/archive-backup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/finance/archive — 보관 기록(압축본) 목록. 최고관리자만.
 * DB 함수 `admin_archive_backup_list` (service_role 전용, 읽기 전용).
 */
export async function GET() {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;
  const { data, error } = await gate.sb.rpc("admin_archive_backup_list");
  if (error) {
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  const items = (Array.isArray(data) ? data : []) as ArchiveBackupItem[];
  return NextResponse.json({ ok: true, items });
}
