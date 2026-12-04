import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiActor } from "@/lib/admin/require-admin-permission";
import { parseMemberOpsListPage } from "@/lib/admin/member-ops-list/member-ops-list-page";
import {
  listAdminNotifications,
  listAdminNotificationsPage,
  type AdminRecipientAuthority,
} from "@/lib/admin/notifications/admin-notification-service";
import { loadAdminInboxSummary } from "@/lib/admin/notifications/admin-inbox-summary";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/inbox — ADMIN NOTIFICATION inbox (R13).
 *   ?summary=1          → { unread } only (header inbox badge)
 *   ?limit&before&unread=1 → page of the caller's own notifications (커서 · 예전 「더 보기」)
 *   ?offset&limit(20/50/100)&unread=1 → R7 서버 페이지 { items, total, unread, limit, offset } (`/admin/inbox` 화면)
 *
 * HARD LOCK: inbox unread ≠ Admin Action Queue total (/api/admin/admin-bell).
 * Authority is re-resolved on every request (revoked admin → 401/403, rows stay stored).
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminApiActor();
  if (!gate.ok) return gate.response;

  const authority: AdminRecipientAuthority = {
    active: true,
    isSuperAdmin: gate.actor.isSuperAdmin,
    permissions: gate.actor.permissions,
  };
  const sp = req.nextUrl.searchParams;

  if (sp.get("summary") === "1") {
    const r = await loadAdminInboxSummary(gate.sb, gate.actor);
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 500 });
    return NextResponse.json(r);
  }

  if (sp.has("offset")) {
    const page = parseMemberOpsListPage(sp);
    const r = await listAdminNotificationsPage(gate.sb, {
      adminUserId: gate.actor.userId,
      authority,
      limit: page.limit,
      offset: page.offset,
      unreadOnly: sp.get("unread") === "1",
    });
    if (!r.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    return NextResponse.json({ ok: true, items: r.items, total: r.total, unread: r.unread, limit: page.limit, offset: page.offset });
  }

  const before = sp.get("before")?.trim() || null;
  if (before && Number.isNaN(Date.parse(before))) {
    return NextResponse.json({ ok: false, error: "invalid_before" }, { status: 400 });
  }
  const r = await listAdminNotifications(gate.sb, {
    adminUserId: gate.actor.userId,
    authority,
    limit: Number(sp.get("limit")) || 30,
    before,
    unreadOnly: sp.get("unread") === "1",
  });
  if (!r.ok) return adminErrorResponse(r.error, 500);
  return NextResponse.json({ ok: true, items: r.items, unread: r.unread, hasMore: r.hasMore });
}
