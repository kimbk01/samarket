import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiActor } from "@/lib/admin/require-admin-permission";
import { permissionKeyAllowed } from "@/lib/admin/admin-user-server";
import { hasCommunityScopePermission, parseAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  listAdminNoteThreads,
  listAdminNoteThreadsPage,
  listMemberNoteThreads,
} from "@/lib/notifications/member-admin-notes-service";
import { parseMemberOpsListPageIfRequested } from "@/lib/admin/member-ops-list/member-ops-list-page";
import { enrichAdminNoteThreadsForDisplay } from "@/lib/notifications/admin-member-notes-display";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/member-notes
 * - `limit`/`offset` 이 있으면 (R7 목록 표준 · 이전 문의 기록 화면): limit 20/50/100 서버 페이지 + `total`(count exact).
 * - 없으면 기존 응답 그대로(최근 200건) — 다른 호출자 `AdminMemberNotesPage`·`AdminStorePointPendingProvider` 호환.
 */
export async function GET(req: NextRequest) {
  const memberUserId = req.nextUrl.searchParams.get("memberUserId")?.trim() ?? "";
  /**
   * 어드민 감사 2단계 PM10 (2026-12-03) — 회원 문의 원문은 고객지원 권한(이전 문의 기록 화면 규칙과 같은 키).
   * 한 회원의 쪽지 목록(`memberUserId`)만은 그 회원 상세를 보는 관리자에게도 연다: 회원 권한, 또는 정보 공유 회원 상세(`scope=community`)의 `community` 키.
   */
  const actorGate = await requireAdminApiActor();
  if (!actorGate.ok) return actorGate.response;
  const { actor } = actorGate;
  const scope = parseAdminPermissionScope(req.nextUrl.searchParams.get("scope"));
  const allowed =
    actor.isSuperAdmin ||
    permissionKeyAllowed(actor.permissions, "support") ||
    (Boolean(memberUserId) &&
      (permissionKeyAllowed(actor.permissions, "users") ||
        (scope === "community" && hasCommunityScopePermission(actor.permissions))));
  if (!allowed) {
    return NextResponse.json({ ok: false, error: "forbidden_permission", permission: "support" }, { status: 403 });
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  const kindRaw = req.nextUrl.searchParams.get("kind")?.trim() ?? "";
  const kind = kindRaw === "inquiry" || kindRaw === "inbox" ? kindRaw : undefined;
  const page = memberUserId ? null : parseMemberOpsListPageIfRequested(req.nextUrl.searchParams);
  if (page) {
    const paged = await listAdminNoteThreadsPage(sb, { kind, limit: page.limit, offset: page.offset });
    if (!paged.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    const threads = await enrichAdminNoteThreadsForDisplay(sb, paged.threads);
    return NextResponse.json({ ok: true, threads, total: paged.total, limit: page.limit, offset: page.offset });
  }
  const res = memberUserId
    ? await listMemberNoteThreads(sb, memberUserId, kind ? { kind } : undefined)
    : await listAdminNoteThreads(sb, kind ? { kind } : undefined);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 500 });
  const threads = await enrichAdminNoteThreadsForDisplay(sb, res.threads);
  return NextResponse.json({ ok: true, threads });
}

/** Create Inbox thread: Admin → member — A2-2 disabled (Support Center SSOT). */
export async function POST(req: NextRequest) {
  void req;
  return NextResponse.json(
    {
      ok: false,
      error: "legacy_writer_disabled",
      message: "Use /admin/support for new admin support messages.",
    },
    { status: 410 }
  );
}
