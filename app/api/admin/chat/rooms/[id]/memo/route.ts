import { NextRequest, NextResponse } from "next/server";
import { requireTradeChatRoomAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { resolveChatRoomId } from "@/lib/admin-chats/resolve-chat-room-id";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id: guardRoomId } = await params;
  // 재감사 v2 §4-4: O-2(관리자 전원)는 거래 방만 — 거래가 아닌 옛 방 메모는 chats 키
  const admin = await requireTradeChatRoomAdmin(guardRoomId);
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_server_config_required") }, { status: 500 });
  }

  const { id: paramId } = await params;
  const roomId = await resolveChatRoomId(sb, paramId.trim());
  if (!roomId) {
    return NextResponse.json({ ok: false, error: "room_not_found" }, { status: 404 });
  }

  let body: { memo?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const memo = typeof body.memo === "string" ? body.memo.trim().slice(0, 2000) : "";
  const db = sb as import("@supabase/supabase-js").SupabaseClient;

  const { error } = await db
    .from("chat_rooms")
    .update({ admin_memo: memo, updated_at: new Date().toISOString() })
    .eq("id", roomId);

  if (error) {
    if (/admin_memo|does not exist/i.test(error.message)) {
      return NextResponse.json({ ok: false, error: "migration_required" }, { status: 503 });
    }
    return internalErrorResponse("save_failed", "[/api/admin/chat/rooms/[id]/memo PATCH]", error);
  }

  await appendAdminRouteAudit(db, req, {
    actorId: admin.actor.userId,
    targetType: "chat_room",
    targetId: roomId,
    action: "chat_room.admin_memo_update",
    after: { memo_length: memo.length },
  });

  return NextResponse.json({ ok: true, adminMemo: memo });
}
