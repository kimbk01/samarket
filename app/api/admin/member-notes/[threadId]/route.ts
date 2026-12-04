import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  getNoteThreadWithMessages,
  markAdminNoteThreadRead,
} from "@/lib/notifications/member-admin-notes-service";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ threadId: string }> };

export async function GET(_req: NextRequest, ctx: Ctx) {
  /** 어드민 감사 2단계 PM10 (2026-12-03) — 회원 문의 원문 = 고객지원 권한(화면 규칙과 같은 키) */
  const supportGate = await requireAdminPermission("support");
  if (!supportGate.ok) return supportGate.response;
  const { threadId: raw } = await ctx.params;
  const threadId = String(raw ?? "").trim();
  if (!threadId) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  const res = await getNoteThreadWithMessages(sb, threadId);
  if (!res.ok) {
    return adminErrorResponse(res.error, res.notFound ? 404 : 500);
  }
  await markAdminNoteThreadRead(sb, threadId);
  return NextResponse.json({
    ok: true,
    thread: { ...res.thread, admin_unread_count: 0 },
    messages: res.messages,
  });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  // A2-2: legacy Care write disabled — Support Center is SSOT.
  void req;
  void ctx;
  return NextResponse.json(
    {
      ok: false,
      error: "legacy_writer_disabled",
      message: "Use /admin/support for new admin support replies.",
    },
    { status: 410 }
  );
}
