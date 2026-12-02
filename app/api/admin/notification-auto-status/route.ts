import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { loadNotificationAutoStatus } from "@/lib/admin/notification-auto-status/load-notification-auto-status.server";
import { parseNotificationAutoStatusDays } from "@/lib/admin/notification-auto-status/notification-auto-status-types";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — 「알림 › 자동 알림 현황」(읽기 전용 · docs/audit/admin-notifications-audit-2026-12-02.md 설계 「자동 알림 현황」).
 * `?days=7|30|90` (기본 30). 권한은 「매장 알림」 결과 라우트(owner-notices)와 같은 관리자 확인.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const svc = tryCreateSupabaseServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });
  const days = parseNotificationAutoStatusDays(req.nextUrl.searchParams.get("days") ?? "30");
  try {
    const payload = await loadNotificationAutoStatus(svc, { days });
    return NextResponse.json({ ok: true, ...payload });
  } catch (err) {
    console.error("[admin/notification-auto-status]", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
