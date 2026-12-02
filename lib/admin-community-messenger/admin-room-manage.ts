/**
 * telRING 어드민 방 관리 (Owner 2026-12-02 「설계안과 시안대로 구현」 · `docs/audit/telring-admin-audit-2026-12-02.md` §5·§6-4)
 * — 방 삭제·삭제 복구(S2) · 그룹 정보 수정(S7) · 그룹에서 내보내기(S8) · 운영 메모 저장 · 조치 뒤 앱 갱신 신호.
 * 서버 전용. 호출 전 라우트에서 방 권한(`requireChatRoomAdmin`) + 사유 검증을 끝낸다.
 *
 * 방 삭제 대상 = **비공개 그룹방만** (모임 방 제외). 근거:
 * - 1:1 방은 `direct_key` 가 고유 키라, 지우면 두 사람이 다시 대화를 열어도 삭제된 같은 방으로 연결돼 영구히 막힌다
 *   (`service.ts` 일반 1:1 ensure 가 `deleted_at` 을 보지 않고 같은 방을 돌려줌) → 1:1 은 정지·보관.
 * - 거래 방은 `product_chats.community_messenger_room_id` 로 거래 기록과 연결, 배달 주문 방은 지우면 주문 쪽이 새 방을 만든다
 *   (`store-order-chat-service.ts` 의 `.is("deleted_at", null)`) → 정지·보관.
 * - 앱의 방장 삭제(`community_messenger_delete_private_group`)와 같은 방식 — `deleted_at`·`deleted_by` 표시만, 행·메시지·신고·통화 기록 보존
 *   (CM 방 영구 삭제는 신고·통화·감시 기록이 CASCADE 로 지워져 만들지 않는다 — 설계 v2 §6-3).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { isMoimOwnedRoomRow, MOIM_ROOM_MANAGED_BY_MOIM, MOIM_ROOM_MANAGED_BY_MOIM_STATUS } from "@/lib/admin-community-messenger/moim-room-admin-guard";
import { publishMessengerRoomBumpAfterMutation } from "@/lib/community-messenger/server/publish-messenger-room-bump";
import { adminKickGroupMember } from "@/lib/community-messenger/group/group-room-service";
import { adminGroupEditable, adminGroupKickable, adminRoomDeletable } from "@/lib/admin-community-messenger/admin-room-manage-rules";

export { adminGroupEditable, adminGroupKickable, adminRoomDeletable };

/** 화면을 연 시점 값과 지금 DB 값이 같은가 (앞뒤 공백 무시, null = "") — 순수 */
export function adminGroupEditBeforeMatches(
  before: { title: string; notice: string; summary: string },
  row: { title?: string | null; notice_text?: string | null; summary?: string | null }
): boolean {
  const n = (v: string | null | undefined) => String(v ?? "").trim();
  return n(before.title) === n(row.title) && n(before.notice) === n(row.notice_text) && n(before.summary) === n(row.summary);
}

export type ManageResult = { ok: true } | { ok: false; error: string; status: number };

export const ADMIN_GROUP_TITLE_MAX = 120;
export const ADMIN_GROUP_NOTICE_MAX = 1000;
export const ADMIN_GROUP_SUMMARY_MAX = 500;
export const ADMIN_ROOM_MEMO_MAX = 2000;

type RoomRow = {
  id: string;
  room_type?: string | null;
  chat_domain?: string | null;
  owner_domain?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
  title?: string | null;
  summary?: string | null;
  notice_text?: string | null;
  admin_note?: string | null;
};

const ROOM_SELECT = "id, room_type, chat_domain, owner_domain, deleted_at, deleted_by, title, summary, notice_text, admin_note";

async function readRoom(sb: SupabaseClient, roomId: string): Promise<RoomRow | null> {
  const { data } = await sb.from("community_messenger_rooms").select(ROOM_SELECT).eq("id", roomId).maybeSingle();
  return (data as RoomRow | null) ?? null;
}

/**
 * 관리자 조치 성공 직후 — 방을 연 참여자 화면이 다시 불러오도록 서버가 방 갱신 신호를 보낸다
 * (메신저 계약: mutation 직후 서버만 bump 발행). 실패해도 조치 결과는 바꾸지 않는다.
 */
export async function publishAdminRoomChange(input: {
  roomId: string;
  adminUserId: string;
  remove?: boolean;
}): Promise<void> {
  try {
    await publishMessengerRoomBumpAfterMutation({
      rawRouteRoomId: input.roomId,
      canonicalRoomId: input.roomId,
      fromUserId: input.adminUserId,
      invalidateParticipantLists: true,
      ...(input.remove
        ? { listAction: "remove" as const, reason: "group_deleted" as const, skipBadgeTargetBump: true }
        : {}),
    });
  } catch (err) {
    console.warn("[admin-room-manage] room bump failed", err instanceof Error ? err.message : err);
  }
}

/** 방 삭제·복구 DB 함수 오류 → 화면 오류 */
function manageRpcError(raw: string | undefined): ManageResult {
  const e = String(raw ?? "save_failed");
  if (e === MOIM_ROOM_MANAGED_BY_MOIM) return { ok: false, error: e, status: MOIM_ROOM_MANAGED_BY_MOIM_STATUS };
  if (e === "stale_state") return { ok: false, error: e, status: 409 };
  if (e === "room_not_found") return { ok: false, error: e, status: 404 };
  if (e === "room_delete_not_allowed" || e === "room_has_open_reports") return { ok: false, error: e, status: 400 };
  return { ok: false, error: "save_failed", status: 500 };
}

export async function runAdminRoomDeleteToggle(
  sb: SupabaseClient,
  req: Request,
  input: { roomId: string; adminUserId: string; reason: string; restore: boolean }
): Promise<ManageResult> {
  const before = await readRoom(sb, input.roomId);
  if (!before) return { ok: false, error: "room_not_found", status: 404 };
  if (isMoimOwnedRoomRow(before)) return { ok: false, error: MOIM_ROOM_MANAGED_BY_MOIM, status: MOIM_ROOM_MANAGED_BY_MOIM_STATUS };
  if (!adminRoomDeletable({ roomType: before.room_type, chatDomain: before.chat_domain })) {
    return { ok: false, error: "room_delete_not_allowed", status: 400 };
  }
  let deletedAtSaved: string | null = null;
  let reopened: { links: number; requests: number } | null = null;
  if (!input.restore) {
    if (before.deleted_at) return { ok: false, error: "stale_state", status: 409 };
    /**
     * 최종 감사 A10: 앱 방장 삭제와 같은 처리 — 미처리 신고 확인 + 삭제 표시 + 초대 링크 닫기 + 대기 참여 요청 거절을
     * DB 한 트랜잭션으로 (`admin_cm_delete_private_group`). 예전: 앱에서 신고 확인 뒤 deleted_at 만.
     */
    const { data: delRaw, error } = await sb.rpc("admin_cm_delete_private_group", {
      p_room_id: input.roomId,
      p_admin_id: input.adminUserId,
    });
    if (error) {
      console.error("[admin-room-manage] room delete failed", error.message);
      return { ok: false, error: "save_failed", status: 500 };
    }
    const del = (delRaw ?? {}) as { ok?: boolean; error?: string; deleted_at?: string };
    if (del.ok !== true) return manageRpcError(del.error);
    deletedAtSaved = del.deleted_at ?? null;
  } else {
    if (!before.deleted_at) return { ok: false, error: "stale_state", status: 409 };
    /** 삭제 복구 — 삭제 때 닫은 초대 링크·거절한 대기 요청도 되돌린다 (`admin_cm_restore_private_group`) */
    const { data: resRaw, error } = await sb.rpc("admin_cm_restore_private_group", {
      p_room_id: input.roomId,
      p_expected_deleted_at: before.deleted_at,
    });
    if (error) {
      console.error("[admin-room-manage] room restore failed", error.message);
      return { ok: false, error: "save_failed", status: 500 };
    }
    const res = (resRaw ?? {}) as { ok?: boolean; error?: string; links_reopened?: number; requests_reopened?: number };
    if (res.ok !== true) return manageRpcError(res.error);
    reopened = { links: Number(res.links_reopened ?? 0), requests: Number(res.requests_reopened ?? 0) };
  }
  await appendAdminRouteAudit(sb, req, {
    actorId: input.adminUserId,
    targetType: "community_messenger_room",
    targetId: input.roomId,
    action: input.restore ? "community_messenger_room.restore_room" : "community_messenger_room.delete_room",
    before: { deleted_at: before.deleted_at ?? null, deleted_by: before.deleted_by ?? null },
    after: input.restore
      ? { deleted_at: null, deleted_by: null, reason: input.reason, reopened }
      : { deleted_at: deletedAtSaved, deleted_by: input.adminUserId, reason: input.reason },
  });
  await publishAdminRoomChange({ roomId: input.roomId, adminUserId: input.adminUserId, remove: !input.restore });
  return { ok: true };
}

export async function runAdminGroupEdit(
  sb: SupabaseClient,
  req: Request,
  input: {
    roomId: string;
    adminUserId: string;
    reason: string;
    title: string;
    notice: string;
    summary: string;
    /** 화면을 연 시점 값 — 셋 중 하나라도 지금 DB 와 다르면 409 (다른 관리자·방장이 먼저 바꿈 · 최종 감사 A6) */
    before: { title: string; notice: string; summary: string } | null;
  }
): Promise<ManageResult> {
  const before = await readRoom(sb, input.roomId);
  if (!before) return { ok: false, error: "room_not_found", status: 404 };
  if (isMoimOwnedRoomRow(before)) return { ok: false, error: MOIM_ROOM_MANAGED_BY_MOIM, status: MOIM_ROOM_MANAGED_BY_MOIM_STATUS };
  if (!adminGroupEditable({ roomType: before.room_type })) return { ok: false, error: "not_group_room", status: 400 };
  if (before.deleted_at) return { ok: false, error: "room_deleted", status: 409 };
  if (!input.before || !adminGroupEditBeforeMatches(input.before, before)) return { ok: false, error: "stale_state", status: 409 };
  const title = input.title.trim().slice(0, ADMIN_GROUP_TITLE_MAX);
  if (!title) return { ok: false, error: "title_required", status: 400 };
  const notice = input.notice.trim().slice(0, ADMIN_GROUP_NOTICE_MAX);
  const summary = input.summary.trim().slice(0, ADMIN_GROUP_SUMMARY_MAX);
  const patch: Record<string, unknown> = {};
  if (title !== (before.title ?? "")) patch.title = title;
  if (summary !== (before.summary ?? "")) patch.summary = summary;
  const now = new Date().toISOString();
  if (notice !== (before.notice_text ?? "")) {
    patch.notice_text = notice || null;
    patch.notice_updated_at = now;
    // 관리자 계정이 앱에 드러나지 않게 — 수정자는 비운다 (누가 바꿨는지는 감사 기록)
    patch.notice_updated_by = null;
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: "content_required", status: 400 };
  patch.updated_at = now;
  let q = sb.from("community_messenger_rooms").update(patch).eq("id", input.roomId);
  /** 읽은 뒤 쓰기 사이에 바뀌었으면 0행 → 409 (이름·공지·소개 모두) */
  q = before.title == null ? q.is("title", null) : q.eq("title", before.title);
  q = before.notice_text == null ? q.is("notice_text", null) : q.eq("notice_text", before.notice_text);
  q = before.summary == null ? q.is("summary", null) : q.eq("summary", before.summary);
  const { data, error } = await q.select("id");
  if (error) {
    console.error("[admin-room-manage] room update failed", error.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  if (!data?.length) return { ok: false, error: "stale_state", status: 409 };
  await appendAdminRouteAudit(sb, req, {
    actorId: input.adminUserId,
    targetType: "community_messenger_room",
    targetId: input.roomId,
    action: "community_messenger_room.edit_group",
    before: { title: before.title ?? null, summary: before.summary ?? null, notice_text: before.notice_text ?? null },
    after: { ...patch, reason: input.reason },
  });
  await publishAdminRoomChange({ roomId: input.roomId, adminUserId: input.adminUserId });
  return { ok: true };
}

export async function runAdminGroupKick(
  sb: SupabaseClient,
  req: Request,
  input: { roomId: string; adminUserId: string; reason: string; targetUserId: string }
): Promise<ManageResult> {
  const before = await readRoom(sb, input.roomId);
  if (!before) return { ok: false, error: "room_not_found", status: 404 };
  if (isMoimOwnedRoomRow(before)) return { ok: false, error: MOIM_ROOM_MANAGED_BY_MOIM, status: MOIM_ROOM_MANAGED_BY_MOIM_STATUS };
  if (!adminGroupKickable({ roomType: before.room_type })) return { ok: false, error: "not_group_room", status: 400 };
  const r = await adminKickGroupMember({
    adminUserId: input.adminUserId,
    roomId: input.roomId,
    targetUserId: input.targetUserId,
  });
  if (!r.ok) {
    const status = r.error === "cannot_kick_owner" || r.error === "bad_target" ? 400 : r.error === "target_not_found" ? 409 : 400;
    return { ok: false, error: r.error, status };
  }
  await appendAdminRouteAudit(sb, req, {
    actorId: input.adminUserId,
    targetType: "community_messenger_room",
    targetId: input.roomId,
    action: "community_messenger_room.kick_member",
    before: { member_user_id: input.targetUserId },
    after: { member_user_id: input.targetUserId, left: true, reason: input.reason },
  });
  return { ok: true };
}

/** 운영 메모 저장 — `admin_note` 는 메모 전용 (조치 사유는 `audit_logs` 에만 남는다). 사유 입력 없음. */
export async function runAdminRoomMemoSave(
  sb: SupabaseClient,
  req: Request,
  input: { roomId: string; adminUserId: string; memo: string; memoBefore: string | null }
): Promise<ManageResult> {
  const before = await readRoom(sb, input.roomId);
  if (!before) return { ok: false, error: "room_not_found", status: 404 };
  const memo = input.memo.trim().slice(0, ADMIN_ROOM_MEMO_MAX);
  if (memo === (before.admin_note ?? "")) return { ok: true };
  /** 최종 감사 A11: 화면을 연 뒤 다른 관리자가 메모를 바꿨으면 409 (말없이 덮어쓰지 않음) */
  if (input.memoBefore == null || input.memoBefore.trim() !== (before.admin_note ?? "").trim()) {
    return { ok: false, error: "stale_state", status: 409 };
  }
  let q = sb.from("community_messenger_rooms").update({ admin_note: memo }).eq("id", input.roomId);
  q = before.admin_note == null ? q.is("admin_note", null) : q.eq("admin_note", before.admin_note);
  const { data, error } = await q.select("id");
  if (error) {
    console.error("[admin-room-manage] memo save failed", error.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  if (!data?.length) return { ok: false, error: "stale_state", status: 409 };
  await appendAdminRouteAudit(sb, req, {
    actorId: input.adminUserId,
    targetType: "community_messenger_room",
    targetId: input.roomId,
    action: "community_messenger_room.memo_save",
    before: { admin_note: before.admin_note ?? null },
    after: { admin_note: memo },
  });
  return { ok: true };
}
