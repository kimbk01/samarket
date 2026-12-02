/**
 * telRING 방 상세 「운영 열람·조치 기록」 종류·행 타입·action 분류 (최종 감사 A1). Client-safe.
 * 조회는 서버 전용 `admin-room-action-audits.ts`.
 */
export type AdminRoomAuditKind =
  | "ghost_enter"
  | "ghost_exit"
  | "content_view"
  | "block_room"
  | "unblock_room"
  | "archive_room"
  | "unarchive_room"
  | "readonly_on"
  | "readonly_off"
  | "delete_room"
  | "restore_room"
  | "edit_group"
  | "kick_member"
  | "memo_save"
  | "message_hide"
  | "message_unhide"
  | "report_action"
  | "chat_ban"
  | "chat_ban_lift"
  | "other";

export type AdminRoomAuditRow = {
  id: string;
  kind: AdminRoomAuditKind;
  actorId: string | null;
  createdAt: string;
  reason: string | null;
  /** 신고 처리 결과(reviewing·resolved·rejected) */
  reportResult: string | null;
  /** 채팅 이용 제한 대상 회원 */
  targetUserId: string | null;
};

const ROOM_ACTIONS = new Set([
  "block_room",
  "unblock_room",
  "archive_room",
  "unarchive_room",
  "readonly_on",
  "readonly_off",
  "delete_room",
  "restore_room",
  "edit_group",
  "kick_member",
  "memo_save",
]);

/** action 문자열 → 화면 종류 (순수 — 시험 대상) */
export function adminRoomAuditKind(action: string): AdminRoomAuditKind {
  const a = String(action ?? "").trim();
  if (a === "community_messenger.ghost_enter") return "ghost_enter";
  if (a === "community_messenger.ghost_exit") return "ghost_exit";
  if (a === "chat_room.content_view") return "content_view";
  if (a.startsWith("community_messenger_room.")) {
    const k = a.slice("community_messenger_room.".length);
    return ROOM_ACTIONS.has(k) ? (k as AdminRoomAuditKind) : "other";
  }
  if (a === "chat_message.hide" || a === "chat_message.hide.bulk") return "message_hide";
  if (a === "chat_message.unhide" || a === "chat_message.unhide.bulk") return "message_unhide";
  /** 방장이 앱에서 그룹 삭제 */
  if (a === "community_messenger.group_deleted") return "delete_room";
  if (a === "chat_report.action") return "report_action";
  if (a === "chat_member.chat_ban") return "chat_ban";
  if (a === "chat_member.chat_ban_lift") return "chat_ban_lift";
  return "other";
}
