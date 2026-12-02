import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { listAppReleaseHistoryRecipients } from "@/lib/admin/notification-history/app-release-recipients.server";
import { parseHistoryQuery, parseVersionCode } from "@/lib/admin/notification-history/history-model";
import { listNotificationHistory } from "@/lib/admin/notification-history/history-service.server";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — 알림 › 발송 내역 (감사 2026-12-02 · 시안 ③). 읽기만.
 * `?source=all|direct|event|app_release|owner_notice|test_push&page=&pageSize=` → 출처를 합친 목록(첫 발송 내림차순).
 * `?recipients=app_release&platform=android&version_code=24` → 앱 업데이트 줄 받은 사람. 번호 없는 iOS 줄은 `&version=1.3.1`(이름), 둘 다 없는 옛 기록은 둘 다 생략.
 * 권한: 알림 보내기 목록(`/api/admin/notification-campaigns` GET)과 같은 `requireAdminApiUser`.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const svc = tryCreateSupabaseServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });
  const sp = req.nextUrl.searchParams;
  try {
    if (sp.get("recipients") === "app_release") {
      const platform = sp.get("platform")?.trim() ?? "";
      if (!platform) return NextResponse.json({ ok: false, error: "platform_required" }, { status: 400 });
      const result = await listAppReleaseHistoryRecipients(
        svc,
        platform,
        parseVersionCode(sp.get("version_code")?.trim()),
        sp.get("version")?.trim().slice(0, 40) || null
      );
      return NextResponse.json({ ok: true, ...result });
    }
    const result = await listNotificationHistory(svc, parseHistoryQuery(sp));
    return NextResponse.json(result);
  } catch (err) {
    console.error("[admin/notification-history] failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
