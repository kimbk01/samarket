import { NextRequest, NextResponse } from "next/server";
import { chatAdminReasonRequired, requireChatAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import {
  CHAT_ADMIN_ACTION_REASON_MIN_LENGTH,
  isChatAdminReasonValid,
  normalizeChatAdminReason,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import { liftChatBan } from "@/lib/admin-community-messenger/admin-chat-ban";
import { isAdminUuid } from "@/lib/admin/chat-admin/admin-chat-list-url-state";
import { TELRING_ADMIN_ERROR_MESSAGE_KEYS } from "@/lib/admin/chat-admin/telring-admin-error-keys";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/admin/chat/restrictions/{id}/lift — 채팅 이용 제한 해제. body: { reason(2자 이상) } · 이미 끝났거나 해제됨 = 409 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireChatAdmin();
  if (!admin.ok) return admin.response;
  const { id } = await params;
  const sanctionId = String(id ?? "").trim().toLowerCase();
  if (!isAdminUuid(sanctionId)) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const reason = normalizeChatAdminReason(body.reason);
  if (!isChatAdminReasonValid(reason, CHAT_ADMIN_ACTION_REASON_MIN_LENGTH)) {
    return chatAdminReasonRequired(CHAT_ADMIN_ACTION_REASON_MIN_LENGTH);
  }
  const r = await liftChatBan(admin.sb, req, { sanctionId, reason, actorId: admin.actor.userId });
  if (!r.ok) {
    const key = TELRING_ADMIN_ERROR_MESSAGE_KEYS[r.error];
    return NextResponse.json(
      key ? { ok: false, error: r.error, message: await adminServerText(key) } : { ok: false, error: r.error },
      { status: r.status }
    );
  }
  return NextResponse.json({ ok: true });
}
