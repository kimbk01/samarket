/**
 * 채팅 Admin R1-A (C-5) — 메신저 조치 상태 조건 갱신 + audit_logs (before/after).
 * 서버 전용. 호출 전 라우트에서 `requireChatAdmin` + 사유 검증을 끝낸다.
 *
 * - 방 조치: 읽은 값과 같은 상태일 때만 갱신 (`eq(room_status, before)`·`eq(is_readonly, before)`), 아니면 409.
 * - 메시지 숨김/해제: `eq(is_hidden_by_admin, !hidden)` 조건, 0행이면 409.
 * - 신고 조치: DB 함수 `admin_cm_report_settle` 한 트랜잭션 — 신고 상태(잠금·CAS) + 제재 묶음, 하나라도 실패하면 전부 취소 (최종 감사 A9).
 * - 발송·참가자 생성·읽음 처리 없음. 메시지 숨김/해제 후 방 목록 미리보기·부트스트랩 캐시만 정합.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  CHAT_ADMIN_AUDIT_MESSAGE_HIDE,
  CHAT_ADMIN_AUDIT_MESSAGE_UNHIDE,
  CHAT_ADMIN_AUDIT_REPORT_ACTION,
  cmReportNextStatus,
  cmReportTransitionAllowed,
  cmRoomActionAlreadyApplied,
  type CmReportAdminAction,
  type CmRoomAdminAction,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import { syncRoomAfterAdminMessageVisibility } from "@/lib/admin-community-messenger/sync-room-after-admin-hide";
import {
  MOIM_ROOM_MANAGED_BY_MOIM,
  MOIM_ROOM_MANAGED_BY_MOIM_STATUS,
  isMoimOwnedRoomRow,
  rejectsMoimRoomAdminAction,
} from "@/lib/admin-community-messenger/moim-room-admin-guard";
import { moimAdminLogRoomAction } from "@/lib/moim/server/moim-rpc.server";
import type { SupabaseServer } from "@/lib/chat/supabase-server";
import { publishAdminRoomChange } from "@/lib/admin-community-messenger/admin-room-manage";
import { chatBanEndAt, invalidateChatBanNoticeCache, type ChatBanPeriod } from "@/lib/community-messenger/chat-ban/chat-ban-core";
import { CHAT_ADMIN_AUDIT_CHAT_BAN } from "@/lib/admin-community-messenger/admin-chat-ban";

export type CasResult = { ok: true } | { ok: false; error: string; status: number };

type RoomRow = {
  id: string;
  owner_domain?: string | null;
  room_status?: string | null;
  is_readonly?: boolean | null;
  admin_note?: string | null;
  moderated_by?: string | null;
  moderated_at?: string | null;
};

function roomPatchFor(action: CmRoomAdminAction): Record<string, unknown> {
  switch (action) {
    case "block_room":
      return { room_status: "blocked" };
    case "unblock_room":
    case "unarchive_room":
      return { room_status: "active" };
    case "archive_room":
      return { room_status: "archived" };
    case "readonly_on":
      return { is_readonly: true };
    case "readonly_off":
      return { is_readonly: false };
    default:
      return {};
  }
}

export async function runCmRoomActionCas(
  sb: SupabaseClient,
  req: Request,
  input: { roomId: string; adminUserId: string; action: CmRoomAdminAction; reason: string; source?: string }
): Promise<CasResult> {
  const { data: beforeData, error: readErr } = await sb
    .from("community_messenger_rooms")
    .select("id, owner_domain, room_status, is_readonly, admin_note, moderated_by, moderated_at, deleted_at")
    .eq("id", input.roomId)
    .maybeSingle();
  if (readErr) {
    console.error("[admin-chat-moderation] room read failed", readErr.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  const before = beforeData as (RoomRow & { deleted_at?: string | null }) | null;
  if (!before) return { ok: false, error: "room_not_found", status: 404 };
  /** 최종 감사 A12: 삭제된 방은 「삭제 복구」만 — 정지·보관·읽기 전용은 서버도 거절 */
  if (before.deleted_at) return { ok: false, error: "room_deleted", status: 409 };
  /** 모임 방의 차단·보관·읽기 전용은 모임 어드민에서만 (모임 R4 §5(c) · R5 D5 · DB 트리거도 막는다) */
  if (rejectsMoimRoomAdminAction(before, input.action)) {
    return { ok: false, error: MOIM_ROOM_MANAGED_BY_MOIM, status: MOIM_ROOM_MANAGED_BY_MOIM_STATUS };
  }
  if (cmRoomActionAlreadyApplied(before, input.action)) {
    return { ok: false, error: "stale_state", status: 409 };
  }

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    ...roomPatchFor(input.action),
    moderated_by: input.adminUserId,
    moderated_at: now,
    // telRING SSOT (2026-12-02): admin_note = 운영 메모 전용 — 조치 사유는 아래 감사 기록(after.reason)에만 남긴다
    updated_at: now,
  };
  let q = sb.from("community_messenger_rooms").update(patch).eq("id", input.roomId);
  q = before.room_status == null ? q.is("room_status", null) : q.eq("room_status", before.room_status);
  q = before.is_readonly == null ? q.is("is_readonly", null) : q.eq("is_readonly", before.is_readonly);
  q = q.is("deleted_at", null);
  const { data: updated, error } = await q.select("id");
  if (error) {
    console.error("[admin-chat-moderation] room update failed", error.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  if (!updated || updated.length === 0) return { ok: false, error: "stale_state", status: 409 };

  await appendAdminRouteAudit(sb, req, {
    actorId: input.adminUserId,
    targetType: "community_messenger_room",
    targetId: input.roomId,
    action: `community_messenger_room.${input.action}`,
    before: {
      room_status: before.room_status ?? null,
      is_readonly: before.is_readonly ?? null,
      admin_note: before.admin_note ?? null,
      moderated_by: before.moderated_by ?? null,
      moderated_at: before.moderated_at ?? null,
    },
    after: { action: input.action, reason: input.reason, source: input.source ?? "admin_room_action", ...patch },
  });
  await publishAdminRoomChange({ roomId: input.roomId, adminUserId: input.adminUserId });
  return { ok: true };
}

export async function runCmMessageHiddenCas(
  sb: SupabaseClient,
  req: Request,
  input: { roomId: string; messageId: string; adminUserId: string; hidden: boolean; reason: string; source?: string }
): Promise<CasResult> {
  const { data: updated, error } = await sb
    .from("community_messenger_messages")
    .update({ is_hidden_by_admin: input.hidden })
    .eq("room_id", input.roomId)
    .eq("id", input.messageId)
    .eq("is_hidden_by_admin", !input.hidden)
    .select("id");
  if (error) {
    console.error("[admin-chat-moderation] message update failed", error.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  if (!updated || updated.length === 0) {
    const { data: exists } = await sb
      .from("community_messenger_messages")
      .select("id")
      .eq("room_id", input.roomId)
      .eq("id", input.messageId)
      .maybeSingle();
    return exists
      ? { ok: false, error: "stale_state", status: 409 }
      : { ok: false, error: "message_not_found", status: 404 };
  }
  await syncRoomAfterAdminMessageVisibility(input.roomId);
  // telRING SSOT: 방을 연 참여자 화면이 「운영 정책에 따라 가려진 메시지입니다」로 바로 바뀌도록 갱신 신호
  await publishAdminRoomChange({ roomId: input.roomId, adminUserId: input.adminUserId });
  await logMoimRoomMessageAction(sb, input);
  await appendAdminRouteAudit(sb, req, {
    actorId: input.adminUserId,
    targetType: "community_messenger_message",
    targetId: input.messageId,
    action: input.hidden ? CHAT_ADMIN_AUDIT_MESSAGE_HIDE : CHAT_ADMIN_AUDIT_MESSAGE_UNHIDE,
    before: { roomId: input.roomId, is_hidden_by_admin: !input.hidden },
    after: {
      roomId: input.roomId,
      is_hidden_by_admin: input.hidden,
      reason: input.reason,
      source: input.source ?? "admin_message_action",
    },
  });
  return { ok: true };
}

/**
 * R5 D23: 모임 방 메시지 숨김·숨김 해제 → 모임 운영기록에도 남긴다 (모임 방이 아니면 RPC 를 부르지 않는다).
 * 숨김은 이미 커밋됐으므로 기록 실패는 결과를 바꾸지 않는다(경고 로그만 — 한 트랜잭션이 아님, 남은 위험).
 */
async function logMoimRoomMessageAction(
  sb: SupabaseClient,
  input: { roomId: string; messageId: string; adminUserId: string; hidden: boolean; reason: string }
): Promise<void> {
  try {
    const { data } = await sb.from("community_messenger_rooms").select("owner_domain").eq("id", input.roomId).maybeSingle();
    if (!isMoimOwnedRoomRow(data as { owner_domain?: unknown } | null)) return;
    const r = await moimAdminLogRoomAction(
      input.adminUserId,
      input.roomId,
      input.hidden ? "admin_messenger_message_hidden" : "admin_messenger_message_unhidden",
      input.messageId,
      input.reason,
      sb as unknown as SupabaseServer
    );
    if (!r.ok) console.warn("[admin-chat-moderation-cas] moim room log failed", r.error);
  } catch (err) {
    console.warn("[admin-chat-moderation-cas] moim room log failed", err);
  }
}

/** telRING SSOT (Owner 2026-12-02 · 시트 S5 확장): 「처리 완료」와 함께 실행하는 제재 묶음 */
export type CmReportSanctions = {
  hideMessage?: boolean;
  blockRoom?: boolean;
  chatBan?: { period: ChatBanPeriod } | null;
};

export function cmReportSanctionCount(s: CmReportSanctions | null | undefined): number {
  if (!s) return 0;
  return (s.hideMessage ? 1 : 0) + (s.blockRoom ? 1 : 0) + (s.chatBan ? 1 : 0);
}

type ReportRow = {
  id: string;
  report_type: string;
  room_id: string | null;
  message_id: string | null;
  reported_user_id?: string | null;
  status: string;
  admin_note?: string | null;
  assigned_admin_id?: string | null;
  handled_at?: string | null;
};

export async function runCmReportActionCas(
  sb: SupabaseClient,
  req: Request,
  input: {
    reportId: string;
    adminUserId: string;
    action: CmReportAdminAction;
    reason: string;
    /** 「처리 완료」일 때만 — 제재가 하나라도 있으면 신고 상태 = 제재 완료(`sanctioned`) */
    sanctions?: CmReportSanctions | null;
  }
): Promise<CasResult & { sanctionError?: string }> {
  const sanctions = input.action === "resolved" ? input.sanctions ?? null : null;
  const hasSanctions = cmReportSanctionCount(sanctions) > 0;
  const { data: reportData, error: reportError } = await sb
    .from("community_messenger_reports")
    .select("id, report_type, room_id, message_id, reported_user_id, status, admin_note, assigned_admin_id, handled_at")
    .eq("id", input.reportId)
    .maybeSingle();
  if (reportError) {
    console.error("[admin-chat-moderation] report read failed", reportError.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  const before = reportData as ReportRow | null;
  if (!before) return { ok: false, error: "report_not_found", status: 404 };
  if (!cmReportTransitionAllowed(before.status, input.action)) {
    return { ok: false, error: "stale_state", status: 409 };
  }
  if (sanctions?.hideMessage && !before.message_id) {
    return { ok: false, error: "report_has_no_message", status: 400 };
  }
  if (sanctions?.blockRoom && !before.room_id) {
    return { ok: false, error: "report_has_no_room", status: 400 };
  }
  /** 채팅 이용 제한 대상 = 피신고 회원 (메시지 신고에 피신고 회원이 비어 있으면 보낸 사람) */
  let banTargetUserId: string | null = null;
  if (sanctions?.chatBan) {
    banTargetUserId = before.reported_user_id ?? null;
    if (!banTargetUserId && before.message_id) {
      const { data: msg } = await sb
        .from("community_messenger_messages")
        .select("sender_id")
        .eq("id", before.message_id)
        .maybeSingle();
      banTargetUserId = (msg as { sender_id?: string | null } | null)?.sender_id ?? null;
    }
    if (!banTargetUserId) return { ok: false, error: "report_has_no_member", status: 400 };
  }
  if (input.action === "sanction_message_hide" && !before.message_id) {
    return { ok: false, error: "report_has_no_message", status: 400 };
  }
  if (input.action === "sanction_room_block" && !before.room_id) {
    return { ok: false, error: "report_has_no_room", status: 400 };
  }
  /**
   * R5 D5: 모임 방 차단은 신고 상태를 바꾸기 전에 거부한다 — 그대로 두면 신고만 「제재」로 닫히고 방은 안 막히는 반쪽 처리가 된다.
   */
  if ((input.action === "sanction_room_block" || sanctions?.blockRoom) && before.room_id) {
    const { data: room } = await sb.from("community_messenger_rooms").select("owner_domain").eq("id", before.room_id).maybeSingle();
    if (rejectsMoimRoomAdminAction(room as { owner_domain?: unknown } | null, "block_room")) {
      return { ok: false, error: MOIM_ROOM_MANAGED_BY_MOIM, status: MOIM_ROOM_MANAGED_BY_MOIM_STATUS };
    }
  }

  const nextStatus = hasSanctions ? "sanctioned" : cmReportNextStatus(input.action);
  const doHide = Boolean((input.action === "sanction_message_hide" || sanctions?.hideMessage) && before.room_id && before.message_id);
  const doBlock = Boolean((input.action === "sanction_room_block" || sanctions?.blockRoom) && before.room_id);
  const banEndAt = sanctions?.chatBan && banTargetUserId ? chatBanEndAt(sanctions.chatBan.period) : null;

  /**
   * 최종 감사 A9: 신고 상태 + 메시지 숨김 + 방 정지 + 채팅 이용 제한을 DB 한 트랜잭션으로 (전부 성공 또는 전부 취소).
   * 예전: 신고를 먼저 잡고 제재를 하나씩 실행 → 중간 실패 시 숨김·정지만 남는 반쪽 처리.
   * 감사 기록·방 갱신 신호·모임 기록은 커밋 뒤 아래에서 (기존과 같은 내용).
   */
  const { data: settleRaw, error: settleErr } = await sb.rpc("admin_cm_report_settle", {
    p_report_id: input.reportId,
    p_expected_status: before.status,
    p_next_status: nextStatus,
    p_admin_id: input.adminUserId,
    p_reason: input.reason,
    p_hide_message: doHide,
    p_block_room: doBlock,
    p_ban_user_id: sanctions?.chatBan && banTargetUserId ? banTargetUserId : null,
    p_ban_end_at: banEndAt,
  });
  if (settleErr) {
    console.error("[admin-chat-moderation] report settle failed", settleErr.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  const settled = (settleRaw ?? {}) as {
    ok?: boolean;
    error?: string;
    handled_at?: string;
    message_hidden?: boolean;
    room_blocked?: boolean;
    room_before?: Record<string, unknown> | null;
    chat_ban_id?: string | null;
    chat_ban_already?: boolean;
  };
  if (settled.ok !== true) {
    const err = String(settled.error ?? "save_failed");
    if (err === MOIM_ROOM_MANAGED_BY_MOIM) return { ok: false, error: err, status: MOIM_ROOM_MANAGED_BY_MOIM_STATUS };
    const status =
      err === "stale_state" || err === "room_deleted"
        ? 409
        : err === "report_not_found" || err === "message_not_found" || err === "room_not_found" || err === "member_not_found"
          ? 404
          : err.startsWith("report_has_no_")
            ? 400
            : 500;
    return { ok: false, error: status === 500 ? "save_failed" : err, status, sanctionError: hasSanctions ? err : undefined };
  }
  const now = settled.handled_at ?? new Date().toISOString();
  const source = `report:${input.reportId}`;
  if (settled.chat_ban_id && banTargetUserId) invalidateChatBanNoticeCache(banTargetUserId);

  if (settled.message_hidden && before.room_id && before.message_id) {
    await syncRoomAfterAdminMessageVisibility(before.room_id);
    await logMoimRoomMessageAction(sb, {
      roomId: before.room_id,
      messageId: before.message_id,
      adminUserId: input.adminUserId,
      hidden: true,
      reason: input.reason,
    });
    await appendAdminRouteAudit(sb, req, {
      actorId: input.adminUserId,
      targetType: "community_messenger_message",
      targetId: before.message_id,
      action: CHAT_ADMIN_AUDIT_MESSAGE_HIDE,
      before: { roomId: before.room_id, is_hidden_by_admin: false },
      after: { roomId: before.room_id, is_hidden_by_admin: true, reason: input.reason, source },
    });
  }
  if (settled.room_blocked && before.room_id) {
    await appendAdminRouteAudit(sb, req, {
      actorId: input.adminUserId,
      targetType: "community_messenger_room",
      targetId: before.room_id,
      action: "community_messenger_room.block_room",
      before: settled.room_before ?? null,
      after: { action: "block_room", reason: input.reason, source, room_status: "blocked", moderated_by: input.adminUserId, moderated_at: now },
    });
  }
  if (settled.chat_ban_id && banTargetUserId && sanctions?.chatBan) {
    await appendAdminRouteAudit(sb, req, {
      actorId: input.adminUserId,
      targetType: "member",
      targetId: banTargetUserId,
      action: CHAT_ADMIN_AUDIT_CHAT_BAN,
      before: null,
      after: {
        sanction_id: settled.chat_ban_id,
        period: sanctions.chatBan.period,
        end_at: banEndAt,
        reason: input.reason,
        source_report_id: input.reportId,
        source_report_kind: "messenger",
      },
    });
  }
  /** 방을 연 참여자 화면 갱신 — 숨김·정지가 실제로 바뀌었을 때 1번 (예전엔 제재마다 따로 2번) */
  if ((settled.message_hidden || settled.room_blocked) && before.room_id) {
    await publishAdminRoomChange({ roomId: before.room_id, adminUserId: input.adminUserId });
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: input.adminUserId,
    targetType: "community_messenger_report",
    targetId: input.reportId,
    action: CHAT_ADMIN_AUDIT_REPORT_ACTION,
    before: {
      status: before.status,
      admin_note: before.admin_note ?? null,
      assigned_admin_id: before.assigned_admin_id ?? null,
      handled_at: before.handled_at ?? null,
      roomId: before.room_id,
      messageId: before.message_id,
    },
    after: {
      action: input.action,
      status: nextStatus,
      reason: input.reason,
      assigned_admin_id: input.adminUserId,
      handled_at: now,
      sanctions: sanctions ?? null,
      chatBanId: settled.chat_ban_id ?? null,
      chatBanAlready: settled.chat_ban_already === true,
    },
  });
  return { ok: true };
}
