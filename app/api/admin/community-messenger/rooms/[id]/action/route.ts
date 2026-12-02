import { NextRequest, NextResponse } from "next/server";
import { chatAdminReasonRequired, requireChatRoomAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import {
  CHAT_ADMIN_ACTION_REASON_MIN_LENGTH,
  isChatAdminReasonValid,
  normalizeChatAdminReason,
  type CmRoomAdminAction,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import { runCmRoomActionCas } from "@/lib/admin-community-messenger/admin-chat-moderation-cas";
import {
  MOIM_ROOM_READONLY_MANAGED_BY_MOIM,
  MOIM_ROOM_READONLY_MANAGED_BY_MOIM_MESSAGE_KEY,
} from "@/lib/admin-community-messenger/moim-room-admin-guard";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import {
  runAdminGroupEdit,
  runAdminGroupKick,
  runAdminRoomDeleteToggle,
  runAdminRoomMemoSave,
  type ManageResult,
} from "@/lib/admin-community-messenger/admin-room-manage";
import { isAdminUuid } from "@/lib/admin/chat-admin/admin-chat-list-url-state";
import { TELRING_ADMIN_ERROR_MESSAGE_KEYS } from "@/lib/admin/chat-admin/telring-admin-error-keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROOM_ACTIONS: readonly CmRoomAdminAction[] = [
  "block_room",
  "unblock_room",
  "archive_room",
  "unarchive_room",
  "readonly_on",
  "readonly_off",
];

/** telRING SSOT (Owner 2026-12-02) — 방 관리 조치 (설계 §6-4 S2 삭제·복구 · S7 그룹 정보 수정 · S8 내보내기 · 운영 메모) */
const MANAGE_ACTIONS = ["delete_room", "restore_room", "edit_group", "kick_member", "save_memo"] as const;
type ManageAction = (typeof MANAGE_ACTIONS)[number];

type ActionBody = {
  action?: string;
  reason?: string;
  note?: string;
  memo?: string;
  title?: string;
  notice?: string;
  summary?: string;
  targetUserId?: string;
  /** edit_group: 화면을 연 시점 값 · save_memo: 화면을 연 시점 메모 (동시 수정 검사) */
  before?: { title?: unknown; notice?: unknown; summary?: unknown } | null;
  memoBefore?: unknown;
};

async function respond(result: ManageResult | { ok: true } | { ok: false; error: string; status: number }) {
  if (result.ok) return NextResponse.json({ ok: true });
  /** 모임 방 = 모임 어드민에서 (모임 R4 §5(c)) — 코드 + 요청 언어 안내 */
  if (result.error === MOIM_ROOM_READONLY_MANAGED_BY_MOIM) {
    return NextResponse.json(
      { ok: false, error: result.error, message: await adminServerText(MOIM_ROOM_READONLY_MANAGED_BY_MOIM_MESSAGE_KEY) },
      { status: result.status }
    );
  }
  const key = TELRING_ADMIN_ERROR_MESSAGE_KEYS[result.error];
  if (key) {
    return NextResponse.json({ ok: false, error: result.error, message: await adminServerText(key) }, { status: result.status });
  }
  return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
}

/**
 * POST — 메신저 방 조치 (R1-A C-5 + telRING SSOT): 방 권한 + 사유 2자 이상(메모 저장 제외) + 상태 조건 갱신(409) + audit_logs + 방 갱신 신호.
 * Body: { action, reason } (`note` 는 구 클라이언트 호환 별칭)
 *  · edit_group: { title, notice, summary } · kick_member: { targetUserId } · save_memo: { memo } (사유 없음)
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const roomId = String(id ?? "").trim();
  const admin = await requireChatRoomAdmin(roomId);
  if (!admin.ok) return admin.response;

  let body: ActionBody;
  try {
    body = (await req.json()) as ActionBody;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const rawAction = String(body.action ?? "");
  if (rawAction === "save_memo") {
    return respond(
      await runAdminRoomMemoSave(admin.sb, req, {
        roomId,
        adminUserId: admin.actor.userId,
        memo: String(body.memo ?? ""),
        memoBefore: typeof body.memoBefore === "string" ? body.memoBefore : null,
      })
    );
  }
  const isRoomAction = (ROOM_ACTIONS as readonly string[]).includes(rawAction);
  const isManageAction = (MANAGE_ACTIONS as readonly string[]).includes(rawAction);
  if (!isRoomAction && !isManageAction) {
    return NextResponse.json({ ok: false, error: "bad_action" }, { status: 400 });
  }
  const reason = normalizeChatAdminReason(body.reason ?? body.note);
  if (!isChatAdminReasonValid(reason, CHAT_ADMIN_ACTION_REASON_MIN_LENGTH)) {
    return chatAdminReasonRequired(CHAT_ADMIN_ACTION_REASON_MIN_LENGTH);
  }
  const adminUserId = admin.actor.userId;

  if (isRoomAction) {
    return respond(
      await runCmRoomActionCas(admin.sb, req, { roomId, adminUserId, action: rawAction as CmRoomAdminAction, reason })
    );
  }
  const action = rawAction as ManageAction;
  if (action === "delete_room" || action === "restore_room") {
    return respond(
      await runAdminRoomDeleteToggle(admin.sb, req, { roomId, adminUserId, reason, restore: action === "restore_room" })
    );
  }
  if (action === "edit_group") {
    return respond(
      await runAdminGroupEdit(admin.sb, req, {
        roomId,
        adminUserId,
        reason,
        title: String(body.title ?? ""),
        notice: String(body.notice ?? ""),
        summary: String(body.summary ?? ""),
        before:
          body.before && typeof body.before === "object"
            ? {
                title: String(body.before.title ?? ""),
                notice: String(body.before.notice ?? ""),
                summary: String(body.before.summary ?? ""),
              }
            : null,
      })
    );
  }
  const targetUserId = String(body.targetUserId ?? "").trim().toLowerCase();
  if (!isAdminUuid(targetUserId)) return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });
  return respond(await runAdminGroupKick(admin.sb, req, { roomId, adminUserId, reason, targetUserId }));
}
