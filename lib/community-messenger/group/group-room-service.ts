import { resolveRoomLastMessageForViewer } from "@/lib/community-messenger/call-stub-room-tip";
import { resolveRequestAppLanguageOr } from "@/lib/i18n/request-app-language";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cmMgmtMemberInviteMessage,
  cmMgmtMemberKickMessage,
  cmMgmtNoticeMessage,
  cmMgmtPermissionsMessage,
} from "@/lib/community-messenger/cm-home-list-copy";
import { cmServiceT } from "@/lib/community-messenger/cm-service-copy";
import type { MessageKey } from "@/lib/i18n/messages";
import { isAcceptedFriendPair } from "@/lib/community-messenger/friendship-resolver";
import { GROUP_ROOM_ERROR } from "@/lib/community-messenger/group/group-room-errors";
import {
  canEditGroupRoomMeta,
  canInviteToGroup,
  canKickGroupMember,
  type GroupRoomPermissionContext,
} from "@/lib/community-messenger/group/group-room-permissions";
import { publishGroupRoomListBump } from "@/lib/community-messenger/group/group-room-realtime";
import { publishHomeListRoomInsertForInviteesBestEffort } from "@/lib/community-messenger/realtime/home-list-room-insert-broadcast-server";
import {
  countActiveParticipants,
  dedupeGroupMemberIds,
  deletePrivateGroupRoom,
  fetchActiveParticipant,
  fetchPrivateGroupRoom,
  fetchProfileLabels,
  insertGroupParticipants,
  insertGroupSystemMessage,
  insertPrivateGroupRoom,
  listMyPrivateGroupRooms,
  markParticipantLeft,
  patchGroupRoomSettings,
  profileIdsExist,
  resolveGroupRoomSupabase,
  upsertGroupMemberParticipants,
  type GroupRoomSupabase,
} from "@/lib/community-messenger/group/group-room-repository";
import type {
  CreateGroupRoomInput,
  CreateGroupRoomResult,
  GroupParticipantRow,
  GroupRoomListItem,
  GroupRoomRole,
  GroupRoomRow,
  GroupRoomSettingsPatch,
} from "@/lib/community-messenger/group/group-room.types";
import { isUserBannedFromGroup } from "@/lib/community-messenger/group/group-room-ban-service";
import { isBlockedEitherWayActive } from "@/lib/community-messenger/social-relations";
import { notifyCommunityMessengerGroupInviteReceived } from "@/lib/notifications/community-messenger-group-inapp-notify";

function trimText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeRole(value: unknown): GroupRoomRole {
  const role = trimText(value);
  if (role === "owner" || role === "admin") return role;
  return "member";
}

function roomUnavailable(room: GroupRoomRow): boolean {
  if (room.deleted_at) return true;
  return (room.room_status ?? "active") !== "active" || room.is_readonly === true;
}

function roomDeletedError(room: GroupRoomRow): string | null {
  return room.deleted_at ? GROUP_ROOM_ERROR.ROOM_DELETED : null;
}

async function appendGroupMgmtSystemMessage(
  sb: GroupRoomSupabase,
  input: { actorUserId: string; roomId: string; content: string; metadata?: Record<string, unknown> }
): Promise<void> {
  const inserted = await insertGroupSystemMessage(sb, {
    roomId: input.roomId,
    content: input.content,
    metadata: input.metadata,
  });
  if (inserted.ok) {
    await publishGroupRoomListBump({
      roomId: input.roomId,
      fromUserId: input.actorUserId,
      messageCreatedAt: inserted.createdAt,
    });
  }
}

async function notifyGroupInvitesBestEffort(
  sb: GroupRoomSupabase,
  input: {
    inviterUserId: string;
    inviterLabel: string;
    roomId: string;
    roomTitle: string;
    memberIds: string[];
  }
): Promise<void> {
  await Promise.all(
    input.memberIds.map((memberId) =>
      notifyCommunityMessengerGroupInviteReceived(sb, {
        userId: memberId,
        roomId: input.roomId,
        roomTitle: input.roomTitle,
        inviterUserId: input.inviterUserId,
        inviterLabel: input.inviterLabel,
      })
    )
  );
}

async function resolveGroupTitle(userId: string, memberIds: string[], title: string): Promise<string> {
  const explicit = trimText(title);
  if (explicit) return explicit;
  const sb = resolveGroupRoomSupabase();
  if (!sb) return cmServiceT("cm_svc_group_members", { count: memberIds.length + 1 });
  const labels = await fetchProfileLabels(sb, memberIds.filter((id) => id !== userId));
  const names = [...labels.values()].filter(Boolean).slice(0, 3);
  if (!names.length) return cmServiceT("cm_svc_group_members", { count: memberIds.length + 1 });
  return names.join(", ");
}

export async function validateGroupInviteTargets(
  userId: string,
  memberIds: string[],
  supabase?: SupabaseClient<any> | null,
  options?: { roomId?: string | null }
): Promise<{ ok: true; memberIds: string[] } | { ok: false; error: string }> {
  const viewer = trimText(userId);
  const peerIds = dedupeGroupMemberIds(memberIds.filter((id) => id && id !== viewer));
  if (!peerIds.length) return { ok: false, error: GROUP_ROOM_ERROR.MEMBERS_REQUIRED };

  const sb = supabase ?? resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.INVALID_TARGET };

  const roomId = trimText(options?.roomId);
  for (const peerId of peerIds) {
    if (roomId && (await isUserBannedFromGroup(sb, roomId, peerId))) {
      return { ok: false, error: GROUP_ROOM_ERROR.USER_BANNED };
    }
    if (await isBlockedEitherWayActive(viewer, peerId, sb)) {
      return { ok: false, error: GROUP_ROOM_ERROR.BLOCKED_TARGET };
    }
    if (!(await isAcceptedFriendPair(sb, viewer, peerId))) {
      return { ok: false, error: GROUP_ROOM_ERROR.FRIEND_REQUIRED };
    }
  }

  if (!(await profileIdsExist(sb, peerIds))) {
    return { ok: false, error: GROUP_ROOM_ERROR.INVALID_TARGET };
  }

  return { ok: true, memberIds: peerIds };
}

export async function createGroupRoom(input: CreateGroupRoomInput): Promise<CreateGroupRoomResult> {
  const userId = trimText(input.userId);
  if (!userId) return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };
  const memberIds = dedupeGroupMemberIds([userId, ...input.memberIds]);
  if (memberIds.length < 2) return { ok: false, error: GROUP_ROOM_ERROR.MEMBERS_REQUIRED };

  const memberValidation = await validateGroupInviteTargets(userId, memberIds);
  if (!memberValidation.ok) return memberValidation;

  const title = await resolveGroupTitle(userId, memberIds, input.title);
  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };

  const roomInsert = await insertPrivateGroupRoom(sb, { userId, title });
  if (!roomInsert.ok) {
    return {
      ok: false,
      error: roomInsert.missingTable
        ? GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED
        : roomInsert.error,
    };
  }

  const participantsInsert = await insertGroupParticipants(sb, {
    roomId: roomInsert.roomId,
    ownerUserId: userId,
    memberIds,
  });
  if (!participantsInsert.ok) {
    await deletePrivateGroupRoom(sb, roomInsert.roomId);
    return { ok: false, error: GROUP_ROOM_ERROR.GROUP_PARTICIPANT_CREATE_FAILED };
  }

  const createdContent = cmServiceT("cm_svc_group_room_created" as MessageKey, { name: title });
  await appendGroupMgmtSystemMessage(sb, {
    actorUserId: userId,
    roomId: roomInsert.roomId,
    content: createdContent,
    /** 언어 SSOT B3-a — 보는 사람 언어로 다시 그릴 종류 코드 */
    metadata: { domain: "group_mgmt", message_key: "cm_svc_group_room_created", message_vars: { name: title } },
  });

  void (async () => {
    try {
      const labelMap = await fetchProfileLabels(sb, [userId]);
      const inviterLabel = labelMap.get(userId) ?? userId.slice(0, 6);
      await notifyGroupInvitesBestEffort(sb, {
        inviterUserId: userId,
        inviterLabel,
        roomId: roomInsert.roomId,
        roomTitle: title,
        memberIds: memberIds.filter((id) => id !== userId),
      });
    } catch (err) {
      console.warn("[group-room] create invite notify failed", err);
    }
  })();

  await publishGroupRoomListBump({ roomId: roomInsert.roomId, fromUserId: userId });

  let roomSummary: import("@/lib/community-messenger/types").CommunityMessengerRoomSummary | null = null;
  try {
    const { getCommunityMessengerSingleRoomSummaryForViewer } = await import(
      "@/lib/community-messenger/service"
    );
    roomSummary = await getCommunityMessengerSingleRoomSummaryForViewer(userId, roomInsert.roomId);
    if (!roomSummary) {
      roomSummary = await getCommunityMessengerSingleRoomSummaryForViewer(userId, roomInsert.roomId);
    }
  } catch {
    roomSummary = null;
  }
  /** 초대받은 사람 목록 INSERT — 이 함수가 받는 사람별 요약을 스스로 조회하므로 만든 사람 요약 성공 여부와 무관하게 발행 */
  void publishHomeListRoomInsertForInviteesBestEffort({
    fromUserId: userId,
    roomId: roomInsert.roomId,
    inviteeUserIds: memberIds.filter((id) => id !== userId),
  });

  /**
   * 일부 성공(방·참여자·생성 메시지·초대 알림 저장 완료, 만든 사람 요약 조회만 실패)도 성공으로 돌려준다 — `room: null`.
   * 실패로 돌려주면 화면이 오류를 띄우고 다시 눌러 같은 방이 또 생긴다(D15 2026-11-13).
   * 화면은 `room: null` 이면 서버 목록을 다시 받은 뒤 그 방으로 이동한다.
   */
  return { ok: true, roomId: roomInsert.roomId, room: roomSummary };
}

export async function inviteGroupMembers(input: {
  userId: string;
  roomId: string;
  memberIds: string[];
}): Promise<{ ok: boolean; error?: string; room?: import("@/lib/community-messenger/types").CommunityMessengerRoomSummary }> {
  const userId = trimText(input.userId);
  const roomId = trimText(input.roomId);
  const memberIds = dedupeGroupMemberIds(input.memberIds);
  if (!roomId || !memberIds.length) return { ok: false, error: GROUP_ROOM_ERROR.MEMBERS_REQUIRED };

  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };

  const room = await fetchPrivateGroupRoom(sb, roomId);
  if (!room) return { ok: false, error: GROUP_ROOM_ERROR.NOT_GROUP_ROOM };
  if (roomDeletedError(room)) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_DELETED };
  if (roomUnavailable(room)) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_UNAVAILABLE };

  const me = await fetchActiveParticipant(sb, roomId, userId);
  if (!me) return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };

  const myRole = normalizeRole(me.role);
  const permCtx: GroupRoomPermissionContext = { viewerUserId: userId, viewerRole: myRole, room };
  if (!canInviteToGroup(permCtx)) return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };

  const memberValidation = await validateGroupInviteTargets(userId, memberIds, sb, { roomId });
  if (!memberValidation.ok) return memberValidation;

  const upsert = await upsertGroupMemberParticipants(sb, roomId, memberValidation.memberIds);
  if (!upsert.ok) return { ok: false, error: upsert.error };

  const { closePendingJoinRequestsOnDirectAdd } = await import(
    "@/lib/community-messenger/group/group-room-join-request-service"
  );
  await closePendingJoinRequestsOnDirectAdd({
    sb,
    roomId,
    memberIds: memberValidation.memberIds,
    actorUserId: userId,
  });

  const labelMap = await fetchProfileLabels(sb, memberValidation.memberIds);
  const labels = memberValidation.memberIds
    .map((id) => labelMap.get(id))
    .filter(Boolean)
    .join(", ");
  await appendGroupMgmtSystemMessage(sb, {
    actorUserId: userId,
    roomId,
    ...cmMgmtMemberInviteMessage(labels),
  });

  if (upsert.newlyInvitedMemberIds.length > 0) {
    void (async () => {
      try {
        const inviterMap = await fetchProfileLabels(sb, [userId]);
        const inviterLabel = inviterMap.get(userId) ?? userId.slice(0, 6);
        await notifyGroupInvitesBestEffort(sb, {
          inviterUserId: userId,
          inviterLabel,
          roomId,
          roomTitle: trimText(room.title),
          memberIds: upsert.newlyInvitedMemberIds,
        });
      } catch (err) {
        console.warn("[group-room] invite notify failed", err);
      }
    })();
  }

  await publishGroupRoomListBump({ roomId, fromUserId: userId });

  void publishHomeListRoomInsertForInviteesBestEffort({
    fromUserId: userId,
    roomId,
    inviteeUserIds: upsert.newlyInvitedMemberIds,
  });

  try {
    const { getCommunityMessengerSingleRoomSummaryForViewer } = await import(
      "@/lib/community-messenger/service"
    );
    const roomSummary = await getCommunityMessengerSingleRoomSummaryForViewer(userId, roomId);
    if (roomSummary) {
      return { ok: true, room: roomSummary };
    }
  } catch {
    /* inviter tip optional — invitee uses user-channel INSERT */
  }
  return { ok: true };
}

export async function kickGroupMember(input: {
  userId: string;
  roomId: string;
  targetUserId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const userId = trimText(input.userId);
  const roomId = trimText(input.roomId);
  const targetUserId = trimText(input.targetUserId);
  if (!roomId || !targetUserId) return { ok: false, error: GROUP_ROOM_ERROR.BAD_TARGET };

  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };

  const room = await fetchPrivateGroupRoom(sb, roomId);
  if (!room) return { ok: false, error: GROUP_ROOM_ERROR.NOT_GROUP_ROOM };
  if (roomDeletedError(room)) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_DELETED };

  const me = await fetchActiveParticipant(sb, roomId, userId);
  const target = await fetchActiveParticipant(sb, roomId, targetUserId);
  if (!me || !target) return { ok: false, error: GROUP_ROOM_ERROR.TARGET_NOT_FOUND };

  const permCtx: GroupRoomPermissionContext = {
    viewerUserId: userId,
    viewerRole: normalizeRole(me.role),
    room,
    targetUserId,
    targetRole: normalizeRole(target.role),
  };
  if (!canKickGroupMember(permCtx)) return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };

  // P0: RPC `community_messenger_kick_group_member` is service_role-only — use gated participant update.
  const left = await markParticipantLeft(sb, roomId, targetUserId);
  if (!left.ok) return { ok: false, error: left.error ?? GROUP_ROOM_ERROR.KICK_FAILED };
  try {
    const { forgetMessengerRoomMembershipCache } = await import(
      "@/lib/community-messenger/server/messenger-room-membership-cache"
    );
    forgetMessengerRoomMembershipCache(targetUserId, roomId);
  } catch {
    /* cache best-effort */
  }

  const targetMap = await fetchProfileLabels(sb, [targetUserId]);
  await appendGroupMgmtSystemMessage(sb, {
    actorUserId: userId,
    roomId,
    ...cmMgmtMemberKickMessage(targetMap.get(targetUserId)),
  });
  return { ok: true };
}

/**
 * telRING 어드민 「그룹에서 내보내기」 (Owner 2026-12-02 · 설계 §6-4 S8) — 앱 내보내기(`kickGroupMember`)와 같은 처리
 * (참여 종료 표시 · 멤버십 캐시 정리 · 방 안내 메시지 · 방 갱신 신호). 관리자는 참여자가 아니므로 역할 검사 대신:
 * 그룹방만 · 삭제된 방 아님 · 모임 방 아님(모임 어드민에서) · 방장은 대상 아님.
 */
export async function adminKickGroupMember(input: {
  adminUserId: string;
  roomId: string;
  targetUserId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const adminUserId = trimText(input.adminUserId);
  const roomId = trimText(input.roomId);
  const targetUserId = trimText(input.targetUserId);
  if (!roomId || !targetUserId || !adminUserId) return { ok: false, error: GROUP_ROOM_ERROR.BAD_TARGET };
  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };
  const room = await fetchPrivateGroupRoom(sb, roomId);
  if (!room) return { ok: false, error: GROUP_ROOM_ERROR.NOT_GROUP_ROOM };
  if (roomDeletedError(room)) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_DELETED };
  const target = await fetchActiveParticipant(sb, roomId, targetUserId);
  if (!target) return { ok: false, error: GROUP_ROOM_ERROR.TARGET_NOT_FOUND };
  if (normalizeRole(target.role) === "owner") return { ok: false, error: "cannot_kick_owner" };
  const left = await markParticipantLeft(sb, roomId, targetUserId);
  if (!left.ok) return { ok: false, error: left.error ?? GROUP_ROOM_ERROR.KICK_FAILED };
  try {
    const { forgetMessengerRoomMembershipCache } = await import(
      "@/lib/community-messenger/server/messenger-room-membership-cache"
    );
    forgetMessengerRoomMembershipCache(targetUserId, roomId);
  } catch {
    /* cache best-effort */
  }
  const targetMap = await fetchProfileLabels(sb, [targetUserId]);
  await appendGroupMgmtSystemMessage(sb, {
    actorUserId: adminUserId,
    roomId,
    ...cmMgmtMemberKickMessage(targetMap.get(targetUserId)),
  });
  return { ok: true };
}

export async function leaveGroupRoom(input: {
  userId: string;
  roomId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const userId = trimText(input.userId);
  const roomId = trimText(input.roomId);
  if (!roomId || !userId) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_NOT_FOUND };

  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };

  const room = await fetchPrivateGroupRoom(sb, roomId);
  if (!room) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_NOT_FOUND };
  if (roomDeletedError(room)) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_DELETED };

  const me = await fetchActiveParticipant(sb, roomId, userId);
  if (!me) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_NOT_FOUND };

  const { data, error } = await (sb as any).rpc("community_messenger_leave_private_group", {
    p_room_id: roomId,
    p_user_id: userId,
  });
  if (!error) {
    const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; error?: string } | null;
    if (row && row.ok === false) {
      return { ok: false, error: String(row.error ?? GROUP_ROOM_ERROR.LEAVE_FAILED) };
    }
    try {
      const { forgetMessengerRoomMembershipCache } = await import(
        "@/lib/community-messenger/server/messenger-room-membership-cache"
      );
      forgetMessengerRoomMembershipCache(userId, roomId);
    } catch {
      /* cache best-effort */
    }
    await publishGroupRoomListBump({ roomId, fromUserId: userId });
    return { ok: true };
  }

  const rpcMsg = String(error.message ?? "");
  const rpcMissing = /could not find the function|does not exist|PGRST202/i.test(rpcMsg);
  if (!rpcMissing) {
    return { ok: false, error: rpcMsg || GROUP_ROOM_ERROR.LEAVE_FAILED };
  }

  // Pre-migration fallback (non-atomic). Prefer applying 20261010120000_cm_group_membership_authority.
  const isOwner = trimText(room.owner_user_id) === userId || normalizeRole(me.role) === "owner";
  if (isOwner) {
    const { data: successors, error: succErr } = await (sb as any)
      .from("community_messenger_participants")
      .select("user_id")
      .eq("room_id", roomId)
      .neq("user_id", userId)
      .is("left_at", null)
      .is("blocked_hidden_at", null)
      .order("joined_at", { ascending: true, nullsFirst: false })
      .order("user_id", { ascending: true })
      .limit(1);
    if (succErr) return { ok: false, error: String(succErr.message ?? GROUP_ROOM_ERROR.LEAVE_FAILED) };
    const nextOwner = trimText((successors?.[0] as { user_id?: string } | undefined)?.user_id);
    if (nextOwner) {
      await (sb as any)
        .from("community_messenger_participants")
        .update({ left_at: new Date().toISOString(), role: "member" })
        .eq("room_id", roomId)
        .eq("user_id", userId)
        .is("left_at", null);
      await (sb as any)
        .from("community_messenger_participants")
        .update({ role: "owner" })
        .eq("room_id", roomId)
        .eq("user_id", nextOwner)
        .is("left_at", null);
      await (sb as any).from("community_messenger_rooms").update({ owner_user_id: nextOwner }).eq("id", roomId);
    } else {
      await (sb as any).from("community_messenger_rooms").update({ room_status: "archived" }).eq("id", roomId);
      const left = await markParticipantLeft(sb, roomId, userId);
      if (!left.ok) return { ok: false, error: left.error ?? GROUP_ROOM_ERROR.LEAVE_FAILED };
    }
  } else {
    const left = await markParticipantLeft(sb, roomId, userId);
    if (!left.ok) return { ok: false, error: left.error ?? GROUP_ROOM_ERROR.LEAVE_FAILED };
  }

  try {
    const { forgetMessengerRoomMembershipCache } = await import(
      "@/lib/community-messenger/server/messenger-room-membership-cache"
    );
    forgetMessengerRoomMembershipCache(userId, roomId);
  } catch {
    /* cache best-effort */
  }
  await publishGroupRoomListBump({ roomId, fromUserId: userId });
  return { ok: true };
}

export async function updateGroupRoomSettings(input: {
  userId: string;
  roomId: string;
  settings: GroupRoomSettingsPatch;
}): Promise<{ ok: boolean; error?: string }> {
  const userId = trimText(input.userId);
  const roomId = trimText(input.roomId);
  if (!roomId) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_NOT_FOUND };

  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };

  const room = await fetchPrivateGroupRoom(sb, roomId);
  if (!room) return { ok: false, error: GROUP_ROOM_ERROR.NOT_GROUP_ROOM };

  const me = await fetchActiveParticipant(sb, roomId, userId);
  if (!me) return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };

  const permCtx: GroupRoomPermissionContext = {
    viewerUserId: userId,
    viewerRole: normalizeRole(me.role),
    room,
  };

  const wantsNotice = typeof input.settings.noticeText === "string";
  const wantsPermissions =
    typeof input.settings.allowMemberInvite === "boolean" ||
    typeof input.settings.allowAdminInvite === "boolean" ||
    typeof input.settings.allowAdminKick === "boolean" ||
    typeof input.settings.allowAdminEditNotice === "boolean" ||
    typeof input.settings.allowMemberUpload === "boolean" ||
    typeof input.settings.allowMemberCall === "boolean";
  const wantsTitle = typeof input.settings.title === "string";

  if ((wantsNotice || wantsTitle) && !canEditGroupRoomMeta(permCtx)) {
    return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };
  }
  /** 모임 방 공지 = 모임 게시판 공지 하나 — 메신저 방 공지 저장 거부 (모임 4번 묶음 D1 · hard-lock §MOIM-owned GROUP rooms). DB 트리거도 막는다 */
  if (wantsNotice) {
    const { data: owner } = await sb.from("community_messenger_rooms").select("owner_domain").eq("id", roomId).maybeSingle();
    if (trimText((owner as { owner_domain?: string | null } | null)?.owner_domain) === "moim") {
      return { ok: false, error: "moim_room_settings_managed_by_moim" };
    }
  }
  if (wantsPermissions && normalizeRole(me.role) !== "owner") {
    return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };
  }

  const patched = await patchGroupRoomSettings(sb, roomId, input.settings);
  if (!patched.ok) return patched;

  if (wantsNotice) {
    await appendGroupMgmtSystemMessage(sb, {
      actorUserId: userId,
      roomId,
      ...cmMgmtNoticeMessage(trimText(input.settings.noticeText)),
    });
  } else if (wantsPermissions) {
    await appendGroupMgmtSystemMessage(sb, {
      actorUserId: userId,
      roomId,
      ...cmMgmtPermissionsMessage(),
    });
  }

  await publishGroupRoomListBump({ roomId, fromUserId: userId });
  return { ok: true };
}

export async function listMyGroupRooms(
  userId: string,
  limit = 200
): Promise<{ ok: true; rooms: GroupRoomListItem[] } | { ok: false; error: string }> {
  const uid = trimText(userId);
  if (!uid) return { ok: false, error: GROUP_ROOM_ERROR.FORBIDDEN };
  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };

  const rows = await listMyPrivateGroupRooms(sb, uid, limit);
  const rooms: GroupRoomListItem[] = [];
  const lang = await resolveRequestAppLanguageOr("ko");
  for (const row of rows) {
    const memberCount = await countActiveParticipants(sb, row.id);
    rooms.push({
      id: row.id,
      roomType: "private_group",
      title: trimText(row.title) || cmServiceT("cm_svc_group_members", { count: memberCount }),
      memberCount,
      lastMessage: trimText(resolveRoomLastMessageForViewer(row.last_message, uid, lang)),
      lastMessageAt: trimText(row.last_message_at) || new Date(0).toISOString(),
      lastMessageType: (trimText(row.last_message_type) || "text") as GroupRoomListItem["lastMessageType"],
      unreadCount: Math.max(0, Number(row.participant.unread_count ?? 0)),
      isMuted: row.participant.is_muted === true,
      isPinned: row.participant.is_pinned === true,
      ownerUserId: trimText(row.owner_user_id) || null,
    });
  }
  return { ok: true, rooms };
}

export async function assertActivePrivateGroupSender(input: {
  userId: string;
  roomId: string;
}): Promise<
  | { ok: true; room: GroupRoomRow; participant: GroupParticipantRow }
  | { ok: false; error: string }
> {
  const userId = trimText(input.userId);
  const roomId = trimText(input.roomId);
  if (!roomId) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_NOT_FOUND };

  const sb = resolveGroupRoomSupabase();
  if (!sb) return { ok: false, error: GROUP_ROOM_ERROR.MESSENGER_MIGRATION_REQUIRED };

  const room = await fetchPrivateGroupRoom(sb, roomId);
  if (!room) return { ok: false, error: GROUP_ROOM_ERROR.NOT_GROUP_ROOM };
  if (roomDeletedError(room)) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_DELETED };
  if (roomUnavailable(room)) return { ok: false, error: GROUP_ROOM_ERROR.ROOM_UNAVAILABLE };

  const { assertActiveGroupMembershipIfGroup } = await import(
    "@/lib/community-messenger/group/group-active-membership-gate"
  );
  const gate = await assertActiveGroupMembershipIfGroup({
    userId,
    roomId,
    supabase: sb,
    roomType: "private_group",
  });
  if (!gate.ok) return { ok: false, error: gate.error };
  if (gate.skipped) return { ok: false, error: GROUP_ROOM_ERROR.NOT_GROUP_ROOM };

  return { ok: true, room, participant: gate.participant };
}
