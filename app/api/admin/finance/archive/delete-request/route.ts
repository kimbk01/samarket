import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { createAdminNotification } from "@/lib/admin/notifications/admin-notification-service";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import type { ArchiveBackupItem } from "@/lib/finance/archive/archive-backup";
import { buildArchiveGroups } from "@/lib/finance/archive/archive-retention-view";
import { translateBy } from "@/lib/i18n/translate-by";
import { manilaDateKey } from "@/lib/admin/metrics/manila-period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/finance/archive/delete-request — 어드민 감사 8단계 R3·NS9 「삭제 요청」. 최고관리자만.
 * 기한이 지난 백업 묶음에 대해 **감사 기록 1건 + 관리자 알림(최고관리자)** 만 남긴다. 실제 삭제는 하지 않는다
 * (docs/data-backup-retention-ssot.md: 기한이 된 항목은 Owner 승인 후 지운다).
 * 호출: 목록 DB 함수 1 + 감사 1 + 알림(받는 사람 확인·쓰기).
 */
export async function POST(req: Request) {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;
  const body = (await req.json().catch(() => ({}))) as { label?: unknown; reason?: unknown };
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 200) : "";
  if (!label) return NextResponse.json({ ok: false, error: "label_required" }, { status: 400 });
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });

  const { data, error } = await gate.sb.rpc("admin_archive_backup_list");
  if (error) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  const group = buildArchiveGroups((Array.isArray(data) ? data : []) as ArchiveBackupItem[]).find((g) => g.label === label);
  if (!group) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!group.expired) return NextResponse.json({ ok: false, error: "not_overdue" }, { status: 409 });

  const requestedOn = manilaDateKey(new Date().toISOString()) ?? "";
  await appendAdminRouteAudit(gate.sb, req, {
    actorId: gate.actor.userId,
    targetType: "data_backup",
    targetId: label,
    action: "data_backup.delete_requested",
    after: {
      label,
      reason,
      deadline: group.deadline,
      tables: group.items.map((it) => ({ id: it.id, source_schema: it.source_schema, source_table: it.source_table, row_count: it.row_count })),
      deleted: false,
    },
  });
  const notified = await createAdminNotification(gate.sb, {
    superAdminOnly: true,
    broadcastPermission: null,
    requiredPermission: null,
    kind: "data_backup_delete_requested",
    severity: "warning",
    title: translateBy("ko", "admin_data_backup_delete_requested_title"),
    body: translateBy("ko", "admin_data_backup_delete_requested_body", {
      label,
      actor: gate.actor.profile?.nickname ?? gate.actor.userId,
      reason,
    }),
    linkUrl: "/admin/finance/archive",
    dedupeKey: `data_backup_delete_requested:${label}:${requestedOn}`,
    actorUserId: gate.actor.userId,
    push: true,
  });
  return NextResponse.json({ ok: true, label, deleted: false, notified: notified.ok ? notified.created : 0 });
}
