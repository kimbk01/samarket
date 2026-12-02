/**
 * telRING 방 상세 「운영 열람·조치 기록」 (최종 감사 A1 · Owner 「진행」 2026-12-02).
 * 이전: 유령 입장·나감·본문 열람 3종만 읽어 방 정지·삭제·신고 처리·메시지 숨김·채팅 이용 제한이 하나도 안 나왔다.
 * 지금: audit_logs 1회 조회(.or 4갈래, 모두 (target_type, target_id, created_at) 색인) —
 *  ① 이 방 대상 기록 전부 ② 이 방 신고 처리 ③ 이 방 메시지 숨김·해제 ④ 참여자 대상 채팅 이용 제한·해제.
 * 서버 전용.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminRoomAuditKind, type AdminRoomAuditRow } from "@/lib/admin-community-messenger/admin-room-audit-kinds";

export { adminRoomAuditKind, type AdminRoomAuditKind, type AdminRoomAuditRow } from "@/lib/admin-community-messenger/admin-room-audit-kinds";

const CHAT_BAN_ACTIONS = ["chat_member.chat_ban", "chat_member.chat_ban_lift"] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuids = (ids: Array<string | null | undefined>): string[] =>
  [...new Set(ids.map((x) => String(x ?? "").trim().toLowerCase()).filter((x) => UUID_RE.test(x)))];

/** `.or()` 문자열 — 4갈래 (빈 목록 갈래는 뺀다). 순수 — 시험 대상 */
export function adminRoomAuditOrFilter(input: {
  roomId: string;
  reportIds: string[];
  messageIds: string[];
  memberIds: string[];
}): string | null {
  const [roomId] = uuids([input.roomId]);
  if (!roomId) return null;
  const parts = [`and(target_type.eq.community_messenger_room,target_id.eq.${roomId})`];
  const reports = uuids(input.reportIds);
  if (reports.length) parts.push(`and(target_type.eq.community_messenger_report,target_id.in.(${reports.join(",")}))`);
  const messages = uuids(input.messageIds);
  if (messages.length) parts.push(`and(target_type.eq.community_messenger_message,target_id.in.(${messages.join(",")}))`);
  const members = uuids(input.memberIds);
  if (members.length) {
    parts.push(`and(target_type.eq.member,target_id.in.(${members.join(",")}),action.in.(${CHAT_BAN_ACTIONS.join(",")}))`);
  }
  return parts.join(",");
}

export async function listAdminRoomActionAudits(
  sb: SupabaseClient,
  input: { roomId: string; reportIds: string[]; messageIds: string[]; memberIds: string[]; limit?: number }
): Promise<AdminRoomAuditRow[]> {
  const filter = adminRoomAuditOrFilter(input);
  if (!filter) return [];
  const { data, error } = await sb
    .from("audit_logs")
    .select("id, actor_id, action, target_type, target_id, after_json, created_at")
    .or(filter)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(input.limit ?? 40, 1), 100));
  if (error) {
    console.warn("[admin-room-action-audits] load failed", error.message);
    return [];
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
    const after = (row.after_json ?? {}) as Record<string, unknown>;
    const kind = adminRoomAuditKind(String(row.action ?? ""));
    const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      id: String(row.id ?? ""),
      kind,
      actorId: s(row.actor_id),
      createdAt: String(row.created_at ?? ""),
      reason: s(after.reason),
      reportResult: kind === "report_action" ? s(after.action) : null,
      /** 제한·해제 = 대상 회원, 그룹에서 내보내기 = after.member_user_id */
      targetUserId: row.target_type === "member" ? s(row.target_id) : kind === "kick_member" ? s(after.member_user_id) : null,
    };
  });
}
