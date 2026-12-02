import { resolveRoomLastMessageForViewer } from "@/lib/community-messenger/call-stub-room-tip";
import { adminServerLanguage } from "@/lib/i18n/admin-server-language";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { updateCommunityMessengerCallSession } from "@/lib/community-messenger/service";
import { syncRoomAfterAdminMessageVisibility } from "@/lib/admin-community-messenger/sync-room-after-admin-hide";
import { MOIM_ROOM_MANAGED_BY_MOIM, rejectsMoimRoomAdminAction } from "@/lib/admin-community-messenger/moim-room-admin-guard";
import { resolveMoimRooms } from "@/lib/admin/moim/moim-room-ref.server";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";
import { resolveAdminRoomSendState, type AdminRoomSendState } from "@/lib/admin-community-messenger/admin-room-send-state";
import { isActiveSocialBlockRow } from "@/lib/social/block-ssot-types";
import {
  ADMIN_FORCE_END_REASON_PREFIX,
} from "@/lib/community-messenger/call-authority/call-terminal-reason-authority";
import {
  COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS,
  getCommunityMessengerCallForceEndReasonLabel,
  isCommunityMessengerCallForceEndReasonCode,
  type CommunityMessengerCallForceEndReasonCode,
} from "@/lib/admin-community-messenger/call-force-end-reasons";
import {
  buildAdminCmMessageDisplay,
  type AdminCmMessageDisplay,
} from "@/lib/admin-community-messenger/admin-message-display";
import { queryAdminCmMessagePage } from "@/lib/admin-community-messenger/admin-message-page";
import {
  deriveAdminCmRoomDomainRef,
  type AdminCmRoomDomainRef,
} from "@/lib/admin-community-messenger/room-domain-links";
import type {
  CommunityMessengerCallKind,
  CommunityMessengerCallStatus,
  CommunityMessengerFriendRequestStatus,
  CommunityMessengerCallParticipantStatus,
  CommunityMessengerCallSessionMode,
  CommunityMessengerCallSessionStatus,
  CommunityMessengerRoomStatus,
  CommunityMessengerRoomType,
} from "@/lib/community-messenger/types";

type SupabaseLike = ReturnType<typeof getSupabaseServer>;

type ProfileRow = {
  id: string;
  nickname?: string | null;
  username?: string | null;
  avatar_url?: string | null;
};

type RoomRow = {
  id: string;
  room_type: CommunityMessengerRoomType;
  room_status: CommunityMessengerRoomStatus | null;
  visibility?: "private" | "public" | null;
  join_policy?: "invite_only" | "password" | null;
  is_readonly: boolean | null;
  title: string | null;
  summary?: string | null;
  avatar_url: string | null;
  created_by: string | null;
  owner_user_id?: string | null;
  member_limit?: number | null;
  is_discoverable?: boolean | null;
  password_hash?: string | null;
  last_message: string | null;
  last_message_at: string | null;
  last_message_type: string | null;
  created_at: string | null;
  updated_at: string | null;
  admin_note?: string | null;
  moderated_by?: string | null;
  moderated_at?: string | null;
  chat_domain?: string | null;
  domain_identity_key?: string | null;
  direct_key?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
  notice_text?: string | null;
  owner_domain?: string | null;
};

type ParticipantRow = {
  id: string;
  room_id: string;
  user_id: string;
  role: "owner" | "admin" | "member";
  unread_count: number | null;
  joined_at: string | null;
  last_read_at?: string | null;
  store_order_role?: string | null;
  left_at?: string | null;
};

type RequestRow = {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: CommunityMessengerFriendRequestStatus;
  note?: string | null;
  admin_note?: string | null;
  created_at: string;
  responded_at?: string | null;
  handled_by_admin_id?: string | null;
  handled_at?: string | null;
};

type MessageRow = {
  id: string;
  room_id: string;
  sender_id: string | null;
  message_type: "text" | "image" | "system" | "call_stub" | "voice";
  content: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | null;
  is_hidden_by_admin?: boolean | null;
};

type CallRow = {
  id: string;
  session_id?: string | null;
  room_id: string | null;
  caller_user_id: string;
  peer_user_id: string | null;
  call_kind: CommunityMessengerCallKind;
  status: CommunityMessengerCallStatus;
  duration_seconds: number | null;
  started_at: string | null;
  ended_at?: string | null;
  created_at?: string | null;
};

type CallSessionRow = {
  id: string;
  room_id: string;
  initiator_user_id: string;
  recipient_user_id: string | null;
  session_mode: CommunityMessengerCallSessionMode | null;
  call_kind: CommunityMessengerCallKind;
  status: CommunityMessengerCallSessionStatus;
  started_at: string | null;
  answered_at: string | null;
  ended_at: string | null;
  created_at: string | null;
};

type CallSessionParticipantRow = {
  id: string;
  session_id: string;
  room_id: string;
  user_id: string;
  participation_status: CommunityMessengerCallParticipantStatus;
  joined_at: string | null;
  left_at: string | null;
  created_at: string | null;
};

type ReportRow = {
  id: string;
  report_type: "room" | "message" | "user";
  room_id: string | null;
  message_id: string | null;
  reported_user_id: string | null;
  reporter_user_id: string;
  reason_type: string;
  reason_detail: string | null;
  status: "received" | "reviewing" | "resolved" | "rejected" | "sanctioned";
  admin_note?: string | null;
  assigned_admin_id?: string | null;
  handled_at?: string | null;
  created_at: string;
  updated_at?: string | null;
};

type AuditRow = {
  id: string;
  actor_type: string;
  actor_id: string | null;
  target_type: string;
  target_id: string;
  action: string;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
};

export type AdminCommunityMessengerRoomSummary = {
  id: string;
  roomType: CommunityMessengerRoomType;
  roomStatus: CommunityMessengerRoomStatus;
  visibility: "private" | "public";
  joinPolicy: "invite_only" | "password";
  isReadonly: boolean;
  title: string;
  /** DB title 원문 (빈 값이면 ""), 화면 title 은 비면 대체 이름 — 그룹 정보 수정 동시 수정 검사용 */
  titleRaw: string;
  summary: string;
  createdByLabel: string;
  ownerLabel: string;
  memberCount: number;
  memberLabels: string[];
  memberLimit: number | null;
  isDiscoverable: boolean;
  requiresPassword: boolean;
  lastMessage: string;
  lastMessageAt: string;
  lastMessageType: string;
  createdAt: string;
  unreadTotal: number;
  adminNote: string;
};

/** Admin domain list — CM chat_domain filter only (no fake community/business). */
export const ADMIN_CM_DOMAIN_LIST_DOMAINS = ["general_direct", "group", "store_order"] as const;
export type AdminCmDomainListDomain = (typeof ADMIN_CM_DOMAIN_LIST_DOMAINS)[number];

export type AdminCommunityMessengerDomainRoomRow = AdminCommunityMessengerRoomSummary & {
  chatDomain: AdminCmDomainListDomain;
  domainIdentityKey: string;
  memberUserIds: string[];
  openReportCount: number;
};

export function isAdminCmDomainListDomain(value: unknown): value is AdminCmDomainListDomain {
  return typeof value === "string" && (ADMIN_CM_DOMAIN_LIST_DOMAINS as readonly string[]).includes(value);
}

export type AdminCommunityMessengerFriendRequest = {
  id: string;
  requesterId: string;
  requesterLabel: string;
  addresseeId: string;
  addresseeLabel: string;
  status: CommunityMessengerFriendRequestStatus;
  note: string;
  adminNote: string;
  createdAt: string;
  respondedAt: string | null;
  handledByAdminId: string | null;
  handledByAdminLabel: string;
  handledAt: string | null;
};

export type AdminCommunityMessengerCallLog = {
  id: string;
  sessionId: string | null;
  roomId: string | null;
  roomTitle: string;
  sessionMode: CommunityMessengerCallSessionMode;
  callerLabel: string;
  peerLabel: string;
  participantCount: number;
  callKind: CommunityMessengerCallKind;
  status: CommunityMessengerCallStatus;
  durationSeconds: number;
  startedAt: string;
};

export type AdminCommunityMessengerActiveCallSession = {
  id: string;
  roomId: string;
  roomTitle: string;
  sessionMode: CommunityMessengerCallSessionMode;
  callKind: CommunityMessengerCallKind;
  status: CommunityMessengerCallSessionStatus;
  initiatorLabel: string;
  startedAt: string;
  answeredAt: string | null;
  participantCount: number;
  joinedCount: number;
  invitedCount: number;
  participants: Array<{
    userId: string;
    label: string;
    status: CommunityMessengerCallParticipantStatus;
    joinedAt: string | null;
    leftAt: string | null;
  }>;
};

export type AdminCommunityMessengerReport = {
  id: string;
  reportType: "room" | "message" | "user";
  roomId: string | null;
  roomTitle: string;
  messageId: string | null;
  reportedUserId: string | null;
  reportedUserLabel: string;
  reporterUserId: string;
  reporterLabel: string;
  reasonType: string;
  reasonDetail: string;
  status: "received" | "reviewing" | "resolved" | "rejected" | "sanctioned";
  adminNote: string;
  assignedAdminId: string | null;
  assignedAdminLabel: string;
  handledAt: string | null;
  createdAt: string;
};

export type AdminCommunityMessengerCallAuditLog = {
  id: string;
  sessionId: string;
  roomId: string;
  roomTitle: string;
  actorLabel: string;
  action: string;
  reasonCode: string;
  reasonLabel: string;
  note: string;
  createdAt: string;
  beforeStatus: string;
  afterStatus: string;
};

export type AdminCommunityMessengerMessageItem = {
  id: string;
  senderId: string | null;
  senderLabel: string;
  messageType: string;
  content: string;
  createdAt: string;
  isHiddenByAdmin: boolean;
  reportCount: number;
  /** R1-B: metadata 기반 표시 (이미지·파일·음성·시스템·주문 요약) */
  display: AdminCmMessageDisplay;
};

export type AdminCommunityMessengerRoomDetail = {
  room: AdminCommunityMessengerRoomSummary & {
    moderatedByLabel: string;
    moderatedAt: string | null;
    chatDomain: string;
    domainIdentityKey: string;
    directKey: string;
    /** telRING SSOT: 삭제 시각·주체 (방장 = 앱에서 삭제 / 관리자 = 어드민 삭제) */
    deletedAt: string | null;
    deletedBy: "admin" | "owner" | null;
    noticeText: string;
    isMoimRoom: boolean;
  };
  /** telRING SSOT: 대화 가능 여부 (앱 전송 검사와 같은 판정) */
  sendState: AdminRoomSendState;
  /** telRING SSOT: 거래·주문 정보 (방 소개 JSON 대신 실제 데이터) */
  domainInfo:
    | {
        kind: "trade";
        postId: string | null;
        title: string;
        price: number | null;
        postStatus: string;
        flow: string;
        sellerUserId: string | null;
        buyerUserId: string | null;
      }
    | {
        kind: "store_order";
        orderId: string;
        orderNo: string;
        storeId: string | null;
        storeName: string;
        orderStatus: string;
        amount: number | null;
        fulfillmentType: string;
      }
    /** 배달 주문 방인데 주문 조회가 성공했고 연결된 주문이 없음 (조회 오류면 null — 「없음」으로 단정하지 않음) */
    | { kind: "store_order_missing" }
    | null;
  /** R1-B: 주문·거래 도메인 역링크 (없으면 null 필드) */
  domainRef: AdminCmRoomDomainRef;
  /** R5 D23·D5: 모임 방·일정 방이면 그 모임 (아니면 null) — 화면은 방 차단·보관·읽기 전용 버튼 대신 「모임 어드민에서」 안내 */
  moimRef?: { moimId: string; scheduleId: string | null } | null;
  participants: Array<{
    id: string;
    userId: string;
    label: string;
    role: "owner" | "admin" | "member";
    /** telRING SSOT: 화면 역할 — 그룹 owner·admin·member / 거래 seller·buyer / 배달 주문 customer·store_owner */
    displayRole: string;
    leftAt: string | null;
    /** 유효한 채팅 이용 제한 (없으면 null) */
    chatBan: { id: string; endAt: string | null } | null;
    /** 거래 방에서 유효한 거래 채팅 제한 (없으면 null) — 앱 전송 검사와 같은 조건 */
    tradeChatRestriction: { endAt: string | null } | null;
    /** 그룹 방 강퇴 (unbanned_at 없음) */
    groupBanned: boolean;
    /** 일반 1:1 방에서 이 회원이 상대를 차단함 — 둘 다 보낼 수 없음 */
    blockedPeer: boolean;
    /** 일반 1:1 방에서 이 회원의 친구 요청을 상대가 거절함 — 이 회원만 보낼 수 없음 (앱 `rejected_by_peer`) */
    rejectedByPeer: boolean;
    unreadCount: number;
    joinedAt: string | null;
    lastReadAt: string | null;
  }>;
  /** R1-B C-6: 최신 페이지 (오래된 → 최신). 이전 메시지는 `listAdminCommunityMessengerRoomMessages({ before })`. */
  messages: AdminCommunityMessengerMessageItem[];
  messagesHasMore: boolean;
  calls: AdminCommunityMessengerCallLog[];
  activeCalls: AdminCommunityMessengerActiveCallSession[];
  callAudits: AdminCommunityMessengerCallAuditLog[];
  /** 운영 열람·조치 기록 — 열람 + 방 조치 + 신고 처리 + 메시지 숨김 + 참여자 채팅 이용 제한 (최종 감사 A1) */
  actionAudits?: import("@/lib/admin-community-messenger/admin-room-audit-kinds").AdminRoomAuditRow[];
  reports: AdminCommunityMessengerReport[];
};

export type AdminCommunityMessengerDashboard = {
  stats: {
    totalRooms: number;
    activeRooms: number;
    blockedRooms: number;
    archivedRooms: number;
    readonlyRooms: number;
    directRooms: number;
    groupRooms: number;
    privateGroupRooms: number;
    openGroupRooms: number;
    pendingRequests: number;
    totalCalls: number;
    activeCallSessions: number;
    activeGroupCallSessions: number;
    openReports: number;
    forceEndTotal: number;
  };
  forceEndReasonStats: Array<{
    code: string;
    label: string;
    count: number;
    share: number;
  }>;
  forceEndTrendStats: Array<{
    key: "24h" | "7d" | "30d";
    label: string;
    currentCount: number;
    previousCount: number;
    delta: number;
    direction: "up" | "down" | "flat";
  }>;
  forceEndAdminStats: Array<{
    adminLabel: string;
    count: number;
    share: number;
  }>;
  rooms: AdminCommunityMessengerRoomSummary[];
  requests: AdminCommunityMessengerFriendRequest[];
  calls: AdminCommunityMessengerCallLog[];
  activeCalls: AdminCommunityMessengerActiveCallSession[];
  callAudits: AdminCommunityMessengerCallAuditLog[];
  reports: AdminCommunityMessengerReport[];
};

function sb(): SupabaseLike {
  return getSupabaseServer();
}

function t(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function roomStatus(value: unknown): CommunityMessengerRoomStatus {
  return value === "blocked" || value === "archived" ? value : "active";
}

function labelForProfile(profile: ProfileRow | undefined, fallback: string): string {
  return t(profile?.nickname) || t(profile?.username) || `회원 ${fallback.replace(/-/g, "").slice(0, 8)}`;
}

async function getProfileMap(userIds: string[]): Promise<Map<string, ProfileRow>> {
  const ids = [...new Set(userIds.map((id) => t(id)).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data } = await (sb() as any).from("profiles").select("id, nickname, username, avatar_url").in("id", ids);
  return new Map(((data ?? []) as ProfileRow[]).map((row) => [row.id, row]));
}

async function getRoomsAndParticipants(limit = 200): Promise<{
  rooms: RoomRow[];
  participants: ParticipantRow[];
}> {
  const { data: rooms } = await (sb() as any)
    .from("community_messenger_rooms")
    .select(
      "id, room_type, room_status, visibility, join_policy, is_readonly, title, summary, avatar_url, created_by, owner_user_id, member_limit, is_discoverable, password_hash, last_message, last_message_at, last_message_type, created_at, updated_at, admin_note, moderated_by, moderated_at"
    )
    .order("last_message_at", { ascending: false })
    .limit(limit);
  const roomIds = ((rooms ?? []) as RoomRow[]).map((row) => row.id);
  let participants: ParticipantRow[] = [];
  if (roomIds.length) {
    const { data } = await (sb() as any)
      .from("community_messenger_participants")
      .select("id, room_id, user_id, role, unread_count, joined_at, last_read_at")
      .in("room_id", roomIds);
    participants = (data ?? []) as ParticipantRow[];
  }
  return { rooms: (rooms ?? []) as RoomRow[], participants };
}

function mapRoomSummary(
  room: RoomRow,
  participants: ParticipantRow[],
  profileMap: Map<string, ProfileRow>,
  /** 통화 기록 미리보기 언어 = 관리자 화면 언어 (언어 SSOT 6번) */
  adminLang: AppLanguageCode
): AdminCommunityMessengerRoomSummary {
  const memberLabels = participants.map((participant) =>
    labelForProfile(profileMap.get(participant.user_id), participant.user_id)
  );
  const directTitle = room.room_type === "direct" ? memberLabels.slice(0, 2).join(", ") || "1:1 채팅" : "";
  const ownerUserId = t(room.owner_user_id) || t(room.created_by) || "";
  return {
    id: room.id,
    roomType: room.room_type,
    roomStatus: roomStatus(room.room_status),
    visibility: room.visibility === "public" ? "public" : "private",
    joinPolicy: room.join_policy === "password" ? "password" : "invite_only",
    isReadonly: room.is_readonly === true,
    title:
      t(room.title) ||
      directTitle ||
      (room.room_type === "open_group" ? "공개 그룹" : room.room_type === "private_group" ? `비공개 그룹 ${participants.length}명` : "1:1 채팅"),
    titleRaw: t(room.title),
    summary: t(room.summary),
    createdByLabel: room.created_by ? labelForProfile(profileMap.get(room.created_by), room.created_by) : "-",
    ownerLabel: ownerUserId ? labelForProfile(profileMap.get(ownerUserId), ownerUserId) : "-",
    memberCount: participants.length,
    memberLabels,
    memberLimit: room.member_limit ?? null,
    isDiscoverable: room.is_discoverable === true,
    requiresPassword: t(room.password_hash).length > 0,
    lastMessage: t(resolveRoomLastMessageForViewer(room.last_message, null, adminLang)) || "-",
    lastMessageAt: t(room.last_message_at) || t(room.created_at),
    lastMessageType: t(room.last_message_type) || "system",
    createdAt: t(room.created_at),
    unreadTotal: participants.reduce((sum, participant) => sum + Number(participant.unread_count ?? 0), 0),
    adminNote: t(room.admin_note),
  };
}

function mapCallLog(
  row: CallRow,
  roomMap: Map<string, AdminCommunityMessengerRoomSummary>,
  profileMap: Map<string, ProfileRow>,
  sessionMap: Map<string, CallSessionRow>,
  participantsBySession: Map<string, CallSessionParticipantRow[]>
): AdminCommunityMessengerCallLog {
  const session = row.session_id ? sessionMap.get(row.session_id) : undefined;
  const sessionMode = (session?.session_mode ?? "direct") as CommunityMessengerCallSessionMode;
  const participantRows = row.session_id ? participantsBySession.get(row.session_id) ?? [] : [];
  return {
    id: row.id,
    sessionId: row.session_id ?? null,
    roomId: row.room_id,
    roomTitle: row.room_id ? roomMap.get(row.room_id)?.title ?? "메신저 방" : "메신저 방",
    sessionMode,
    callerLabel: labelForProfile(profileMap.get(row.caller_user_id), row.caller_user_id),
    peerLabel: row.peer_user_id ? labelForProfile(profileMap.get(row.peer_user_id), row.peer_user_id) : "-",
    participantCount: sessionMode === "group" ? Math.max(participantRows.length, 2) : 2,
    callKind: row.call_kind,
    status: row.status,
    durationSeconds: Number(row.duration_seconds ?? 0),
    startedAt: t(row.started_at),
  };
}

function mapActiveCallSession(
  row: CallSessionRow,
  roomMap: Map<string, AdminCommunityMessengerRoomSummary>,
  profileMap: Map<string, ProfileRow>,
  participants: CallSessionParticipantRow[]
): AdminCommunityMessengerActiveCallSession {
  const roomTitle = roomMap.get(row.room_id)?.title ?? "메신저 방";
  const mappedParticipants = participants.map((participant) => ({
    userId: participant.user_id,
    label: labelForProfile(profileMap.get(participant.user_id), participant.user_id),
    status: participant.participation_status,
    joinedAt: participant.joined_at ?? null,
    leftAt: participant.left_at ?? null,
  }));
  return {
    id: row.id,
    roomId: row.room_id,
    roomTitle,
    sessionMode: (row.session_mode ?? "direct") as CommunityMessengerCallSessionMode,
    callKind: row.call_kind,
    status: row.status,
    initiatorLabel: labelForProfile(profileMap.get(row.initiator_user_id), row.initiator_user_id),
    startedAt: t(row.started_at),
    answeredAt: row.answered_at ?? null,
    participantCount: mappedParticipants.length,
    joinedCount: mappedParticipants.filter((participant) => participant.status === "joined").length,
    invitedCount: mappedParticipants.filter((participant) => participant.status === "invited").length,
    participants: mappedParticipants,
  };
}

function mapCallAuditLog(
  row: AuditRow,
  roomMap: Map<string, AdminCommunityMessengerRoomSummary>,
  profileMap: Map<string, ProfileRow>
): AdminCommunityMessengerCallAuditLog {
  const beforeJson = row.before_json ?? {};
  const afterJson = row.after_json ?? {};
  const roomId = t(afterJson.roomId) || t(beforeJson.roomId) || t(row.target_id);
  const sessionId = t(afterJson.sessionId) || t(beforeJson.sessionId) || t(row.target_id);
  const actorId = t(row.actor_id);
  const reasonCode = t(afterJson.reasonCode) || t(beforeJson.reasonCode);
  return {
    id: row.id,
    sessionId,
    roomId,
    roomTitle: roomId ? roomMap.get(roomId)?.title ?? "메신저 방" : "메신저 방",
    actorLabel: actorId ? labelForProfile(profileMap.get(actorId), actorId) : row.actor_type,
    action: row.action,
    reasonCode,
    reasonLabel: getCommunityMessengerCallForceEndReasonLabel(reasonCode),
    note: t(afterJson.adminNote) || t(beforeJson.adminNote),
    createdAt: row.created_at,
    beforeStatus: t(beforeJson.status) || "-",
    afterStatus: t(afterJson.status) || "-",
  };
}

function mapReport(
  row: ReportRow,
  roomMap: Map<string, AdminCommunityMessengerRoomSummary>,
  profileMap: Map<string, ProfileRow>
): AdminCommunityMessengerReport {
  return {
    id: row.id,
    reportType: row.report_type,
    roomId: row.room_id,
    roomTitle: row.room_id ? roomMap.get(row.room_id)?.title ?? "메신저 방" : "메신저 방",
    messageId: row.message_id,
    reportedUserId: row.reported_user_id,
    reportedUserLabel: row.reported_user_id
      ? labelForProfile(profileMap.get(row.reported_user_id), row.reported_user_id)
      : "-",
    reporterUserId: row.reporter_user_id,
    reporterLabel: labelForProfile(profileMap.get(row.reporter_user_id), row.reporter_user_id),
    reasonType: row.reason_type,
    reasonDetail: t(row.reason_detail),
    status: row.status,
    adminNote: t(row.admin_note),
    assignedAdminId: row.assigned_admin_id ?? null,
    assignedAdminLabel: row.assigned_admin_id
      ? labelForProfile(profileMap.get(row.assigned_admin_id), row.assigned_admin_id)
      : "-",
    handledAt: row.handled_at ?? null,
    createdAt: row.created_at,
  };
}

function buildForceEndTrendStats(callAudits: AdminCommunityMessengerCallAuditLog[]) {
  const now = Date.now();
  const windows = [
    { key: "24h" as const, label: "최근 24시간", sizeMs: 24 * 60 * 60 * 1000 },
    { key: "7d" as const, label: "최근 7일", sizeMs: 7 * 24 * 60 * 60 * 1000 },
    { key: "30d" as const, label: "최근 30일", sizeMs: 30 * 24 * 60 * 60 * 1000 },
  ];

  return windows.map((window) => {
    let currentCount = 0;
    let previousCount = 0;

    for (const audit of callAudits) {
      const timestamp = new Date(audit.createdAt).getTime();
      if (!Number.isFinite(timestamp) || timestamp > now) continue;
      const age = now - timestamp;
      if (age <= window.sizeMs) {
        currentCount += 1;
      } else if (age <= window.sizeMs * 2) {
        previousCount += 1;
      }
    }

    const delta = currentCount - previousCount;
    return {
      key: window.key,
      label: window.label,
      currentCount,
      previousCount,
      delta,
      direction: delta > 0 ? ("up" as const) : delta < 0 ? ("down" as const) : ("flat" as const),
    };
  });
}

export async function getAdminCommunityMessengerDashboard(): Promise<AdminCommunityMessengerDashboard> {
  const [{ rooms, participants }, requestData, callData, reportData, sessionData, sessionParticipantData, auditData] = await Promise.all([
    getRoomsAndParticipants(),
    (sb() as any)
      .from("community_friend_requests")
      .select("id, requester_id, addressee_id, status, note, admin_note, created_at, responded_at, handled_by_admin_id, handled_at")
      .order("created_at", { ascending: false })
      .limit(100),
    (sb() as any)
      .from("community_messenger_call_logs")
      .select("id, session_id, room_id, caller_user_id, peer_user_id, call_kind, status, duration_seconds, started_at, ended_at, created_at")
      .order("started_at", { ascending: false })
      .limit(100),
    (sb() as any)
      .from("community_messenger_reports")
      .select("id, report_type, room_id, message_id, reported_user_id, reporter_user_id, reason_type, reason_detail, status, admin_note, assigned_admin_id, handled_at, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(100),
    (sb() as any)
      .from("community_messenger_call_sessions")
      .select("id, room_id, initiator_user_id, recipient_user_id, session_mode, call_kind, status, started_at, answered_at, ended_at, created_at")
      .in("status", ["ringing", "active"])
      .order("created_at", { ascending: false })
      .limit(40),
    (sb() as any)
      .from("community_messenger_call_session_participants")
      .select("id, session_id, room_id, user_id, participation_status, joined_at, left_at, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
    (sb() as any)
      .from("audit_logs")
      .select("id, actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, created_at")
      .eq("target_type", "community_messenger_call_session")
      .eq("action", "admin.force_end_call_session")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const roomIds = rooms.map((room) => room.id);
  const participantsByRoom = new Map<string, ParticipantRow[]>();
  for (const participant of participants) {
    const list = participantsByRoom.get(participant.room_id) ?? [];
    list.push(participant);
    participantsByRoom.set(participant.room_id, list);
  }

  const requestRows = (requestData.data ?? []) as RequestRow[];
  const callRows = (callData.data ?? []) as CallRow[];
  const reportRows = (reportData.data ?? []) as ReportRow[];
  const sessionRows = (sessionData.data ?? []) as CallSessionRow[];
  const sessionParticipantRows = (sessionParticipantData.data ?? []) as CallSessionParticipantRow[];
  const auditRows = (auditData.data ?? []) as AuditRow[];
  const userIds = [
    ...rooms.flatMap((room) => [room.created_by ?? ""]),
    ...participants.map((participant) => participant.user_id),
    ...requestRows.flatMap((row) => [row.requester_id, row.addressee_id, row.handled_by_admin_id ?? ""]),
    ...callRows.flatMap((row) => [row.caller_user_id, row.peer_user_id ?? ""]),
    ...sessionRows.flatMap((row) => [row.initiator_user_id, row.recipient_user_id ?? ""]),
    ...sessionParticipantRows.map((row) => row.user_id),
    ...reportRows.flatMap((row) => [row.reported_user_id ?? "", row.reporter_user_id, row.assigned_admin_id ?? ""]),
    ...auditRows.map((row) => row.actor_id ?? ""),
  ];
  const profileMap = await getProfileMap(userIds);

  const adminLang = await adminServerLanguage();
  const roomSummaries = rooms.map((room) =>
    mapRoomSummary(room, participantsByRoom.get(room.id) ?? [], profileMap, adminLang)
  );
  const roomMap = new Map(roomSummaries.map((room) => [room.id, room]));
  const sessionMap = new Map(sessionRows.map((session) => [session.id, session]));
  const participantsBySession = new Map<string, CallSessionParticipantRow[]>();
  for (const participant of sessionParticipantRows) {
    const list = participantsBySession.get(participant.session_id) ?? [];
    list.push(participant);
    participantsBySession.set(participant.session_id, list);
  }

  const requests = requestRows.map((row) => ({
    id: row.id,
    requesterId: row.requester_id,
    requesterLabel: labelForProfile(profileMap.get(row.requester_id), row.requester_id),
    addresseeId: row.addressee_id,
    addresseeLabel: labelForProfile(profileMap.get(row.addressee_id), row.addressee_id),
    status: row.status,
    note: t(row.note),
    adminNote: t(row.admin_note),
    createdAt: row.created_at,
    respondedAt: row.responded_at ?? null,
    handledByAdminId: row.handled_by_admin_id ?? null,
    handledByAdminLabel: row.handled_by_admin_id
      ? labelForProfile(profileMap.get(row.handled_by_admin_id), row.handled_by_admin_id)
      : "-",
    handledAt: row.handled_at ?? null,
  }));

  const calls = callRows.map((row) => mapCallLog(row, roomMap, profileMap, sessionMap, participantsBySession));
  const activeCalls = sessionRows.map((row) =>
    mapActiveCallSession(row, roomMap, profileMap, participantsBySession.get(row.id) ?? [])
  );
  const callAudits = auditRows.map((row) => mapCallAuditLog(row, roomMap, profileMap));
  const reports = reportRows.map((row) => mapReport(row, roomMap, profileMap));
  const forceEndTotal = callAudits.length;
  const forceEndReasonCounts = new Map<string, number>();
  for (const audit of callAudits) {
    const reasonCode = t(audit.reasonCode) || "other";
    forceEndReasonCounts.set(reasonCode, (forceEndReasonCounts.get(reasonCode) ?? 0) + 1);
  }
  const forceEndReasonStats = COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS.map((reason) => {
    const count = forceEndReasonCounts.get(reason.code) ?? 0;
    return {
      code: reason.code,
      label: reason.label,
      count,
      share: forceEndTotal > 0 ? count / forceEndTotal : 0,
    };
  }).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "ko-KR"));
  const forceEndTrendStats = buildForceEndTrendStats(callAudits);
  const forceEndAdminCounts = new Map<string, number>();
  for (const audit of callAudits) {
    const adminLabel = t(audit.actorLabel) || "관리자 미상";
    forceEndAdminCounts.set(adminLabel, (forceEndAdminCounts.get(adminLabel) ?? 0) + 1);
  }
  const forceEndAdminStats = [...forceEndAdminCounts.entries()]
    .map(([adminLabel, count]) => ({
      adminLabel,
      count,
      share: forceEndTotal > 0 ? count / forceEndTotal : 0,
    }))
    .sort((left, right) => right.count - left.count || left.adminLabel.localeCompare(right.adminLabel, "ko-KR"))
    .slice(0, 8);

  return {
    stats: {
      totalRooms: roomSummaries.length,
      activeRooms: roomSummaries.filter((room) => room.roomStatus === "active").length,
      blockedRooms: roomSummaries.filter((room) => room.roomStatus === "blocked").length,
      archivedRooms: roomSummaries.filter((room) => room.roomStatus === "archived").length,
      readonlyRooms: roomSummaries.filter((room) => room.isReadonly).length,
      directRooms: roomSummaries.filter((room) => room.roomType === "direct").length,
      groupRooms: roomSummaries.filter((room) => room.roomType !== "direct").length,
      privateGroupRooms: roomSummaries.filter((room) => room.roomType === "private_group").length,
      openGroupRooms: roomSummaries.filter((room) => room.roomType === "open_group").length,
      pendingRequests: requests.filter((request) => request.status === "pending").length,
      totalCalls: calls.length,
      activeCallSessions: activeCalls.length,
      activeGroupCallSessions: activeCalls.filter((call) => call.sessionMode === "group").length,
      openReports: reports.filter((report) => report.status === "received" || report.status === "reviewing").length,
      forceEndTotal,
    },
    forceEndReasonStats,
    forceEndTrendStats,
    forceEndAdminStats,
    rooms: roomSummaries,
    requests,
    calls,
    activeCalls,
    callAudits,
    reports,
  };
}

const ADMIN_CM_MESSAGE_SELECT =
  "id, room_id, sender_id, message_type, content, metadata, created_at, is_hidden_by_admin";

function mapAdminMessageItem(
  message: MessageRow,
  profileMap: Map<string, ProfileRow>,
  reportCount: number
): AdminCommunityMessengerMessageItem {
  return {
    id: message.id,
    senderId: message.sender_id,
    senderLabel: message.sender_id
      ? labelForProfile(profileMap.get(message.sender_id), message.sender_id)
      : "시스템",
    messageType: message.message_type,
    content: t(message.content),
    createdAt: t(message.created_at),
    isHiddenByAdmin: message.is_hidden_by_admin === true,
    reportCount,
    display: buildAdminCmMessageDisplay({
      messageType: message.message_type,
      content: message.content,
      metadata: message.metadata,
      roomId: message.room_id,
      messageId: message.id,
    }),
  };
}

/**
 * R1-B C-6 — 관리자 메시지 페이지 (사용자와 같은 id 커서: 앵커 없음 = 최신, `before` = 앵커 이전).
 * 읽기 전용: 읽음·unread·참가자 행을 건드리지 않는다.
 */
export async function listAdminCommunityMessengerRoomMessages(input: {
  roomId: string;
  before?: string | null;
  limit?: unknown;
}): Promise<
  | { ok: true; messages: AdminCommunityMessengerMessageItem[]; hasMore: boolean }
  | { ok: false; error: string }
> {
  const roomId = t(input.roomId);
  if (!roomId) return { ok: false, error: "bad_request" };
  const page = await queryAdminCmMessagePage<MessageRow>(sb() as any, {
    roomId,
    select: ADMIN_CM_MESSAGE_SELECT,
    before: input.before ?? null,
    limit: input.limit,
  });
  if (!page.ok) return { ok: false, error: page.error };
  const messageIds = page.rows.map((row) => row.id);
  const reportCountByMessageId = new Map<string, number>();
  if (messageIds.length) {
    const { data: reportRows } = await (sb() as any)
      .from("community_messenger_reports")
      .select("message_id")
      .eq("room_id", roomId)
      .in("message_id", messageIds);
    for (const row of (reportRows ?? []) as Array<{ message_id?: string | null }>) {
      const mid = t(row.message_id);
      if (mid) reportCountByMessageId.set(mid, (reportCountByMessageId.get(mid) ?? 0) + 1);
    }
  }
  const profileMap = await getProfileMap(page.rows.map((row) => row.sender_id ?? ""));
  return {
    ok: true,
    hasMore: page.hasMore,
    messages: page.rows.map((row) => mapAdminMessageItem(row, profileMap, reportCountByMessageId.get(row.id) ?? 0)),
  };
}

/** R1-B — CM 방 → 주문 / 거래 도메인 역참조 (키 우선, 없으면 FK 역조회). 읽기 전용. */
async function resolveAdminCmRoomDomainRef(room: RoomRow): Promise<AdminCmRoomDomainRef> {
  const ref = deriveAdminCmRoomDomainRef({
    chatDomain: room.chat_domain,
    domainIdentityKey: room.domain_identity_key,
    directKey: room.direct_key,
    roomType: room.room_type,
  });
  try {
    if (ref.domain === "store_order" && !ref.storeOrderId) {
      const { data } = await (sb() as any)
        .from("store_orders")
        .select("id")
        .eq("community_messenger_room_id", room.id)
        .limit(1)
        .maybeSingle();
      return { ...ref, storeOrderId: t((data as { id?: string } | null)?.id) || null };
    }
    if (ref.domain === "trade" && (!ref.tradeLegacyRoomId || !ref.tradePostId)) {
      const { data } = await (sb() as any)
        .from("product_chats")
        .select("id, post_id")
        .eq("community_messenger_room_id", room.id)
        .limit(1)
        .maybeSingle();
      const pc = data as { id?: string; post_id?: string } | null;
      return {
        ...ref,
        tradeLegacyRoomId: ref.tradeLegacyRoomId ?? (t(pc?.id) || null),
        tradePostId: ref.tradePostId ?? (t(pc?.post_id) || null),
      };
    }
  } catch {
    /* 역링크는 보조 정보 — 실패해도 상세는 연다 */
  }
  return ref;
}

/**
 * telRING SSOT — 방 상세의 거래·주문 정보 · 참여자 화면 역할 · 채팅 이용 제한 (방 단위 1회씩 조회).
 * 실패해도 상세는 연다 (보조 정보).
 */
async function loadAdminRoomDomainContext(
  room: RoomRow,
  domainRef: AdminCmRoomDomainRef,
  participants: ParticipantRow[]
): Promise<{
  domainInfo: AdminCommunityMessengerRoomDetail["domainInfo"];
  trade: { flow: string; mode: string; sellerLeft: boolean; buyerLeft: boolean } | null;
  displayRole: (p: ParticipantRow) => string;
  chatBans: Map<string, { id: string; endAt: string | null }>;
  tradeChatRestrictions: Map<string, { endAt: string | null }>;
  groupBanned: Set<string>;
  blockedPeer: Set<string>;
  rejectedByPeer: Set<string>;
}> {
  const client = sb() as any;
  let domainInfo: AdminCommunityMessengerRoomDetail["domainInfo"] = null;
  type OrderLookupRow = {
    id?: string;
    order_no?: string | null;
    store_id?: string | null;
    order_status?: string | null;
    payment_amount?: number | null;
    total_amount?: number | null;
    fulfillment_type?: string | null;
  };
  let trade: { flow: string; mode: string; sellerLeft: boolean; buyerLeft: boolean } | null = null;
  let sellerId: string | null = null;
  let buyerId: string | null = null;
  const chatBans = new Map<string, { id: string; endAt: string | null }>();
  const tradeChatRestrictions = new Map<string, { endAt: string | null }>();
  const groupBanned = new Set<string>();
  const blockedPeer = new Set<string>();
  const rejectedByPeer = new Set<string>();
  const userIds = participants.map((p) => p.user_id).filter(Boolean);
  const isGroupRoom = room.room_type === "private_group" || room.room_type === "open_group";
  const isGeneralDirect = room.room_type === "direct" && domainRef.domain === "general_direct";
  const directPair = isGeneralDirect && userIds.length === 2 ? userIds : null;
  try {
    const nowIso = new Date().toISOString();
    const [pcRes, orderRes, banRes, groupBanRes, blockRes, rejectRes] = await Promise.all([
      domainRef.domain === "trade"
        ? client
            .from("product_chats")
            .select("post_id, seller_id, buyer_id, trade_flow_status, chat_mode, seller_left_at, buyer_left_at")
            .eq("community_messenger_room_id", room.id)
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      domainRef.domain === "store_order"
        ? domainRef.storeOrderId
          ? client
              .from("store_orders")
              .select("id, order_no, store_id, order_status, payment_amount, total_amount, fulfillment_type")
              .eq("id", domainRef.storeOrderId)
              .maybeSingle()
          : client
              .from("store_orders")
              .select("id, order_no, store_id, order_status, payment_amount, total_amount, fulfillment_type")
              .eq("community_messenger_room_id", room.id)
              .limit(1)
              .maybeSingle()
        : Promise.resolve({ data: null }),
      /** 채팅 이용 제한 + 거래 채팅 제한을 한 번에 (같은 sanctions 조회, 호출 수 그대로) */
      userIds.length
        ? client
            .from("sanctions")
            .select("id, user_id, end_at, sanction_type, scope, restriction")
            .in("user_id", userIds)
            .is("revoked_at", null)
            /** 앱과 같이 가장 긴 제한(영구 먼저)을 기준으로 — 첫 행이 이긴다 */
            .order("end_at", { ascending: false, nullsFirst: true })
            /** `.or()` 하나로 — 갈래마다 기간 조건을 넣는다 (`.or()` 두 번 겹침 의존 없음) */
            .or(
              `and(sanction_type.eq.chat_ban,scope.eq.platform,or(end_at.is.null,end_at.gt.${nowIso})),` +
                `and(sanction_type.eq.trade_restriction,scope.eq.trade,restriction.in.(chat,all),or(end_at.is.null,end_at.gt.${nowIso}))`
            )
        : Promise.resolve({ data: [] }),
      /** 그룹 방만: 강퇴 회원 */
      isGroupRoom
        ? client.from("community_messenger_group_bans").select("user_id").eq("room_id", room.id).is("unbanned_at", null)
        : Promise.resolve({ data: [] }),
      /** 일반 1:1 방만: 두 참여자 사이 차단 (앱 전송 검사 `fetchBlockedPairFromSb` 와 같은 표·조건) */
      directPair
        ? client
            .from("user_social_relations")
            .select("owner_user_id, is_active, relation_type")
            .eq("relation_type", "blocked")
            .or(
              `and(owner_user_id.eq.${directPair[0]},target_user_id.eq.${directPair[1]}),and(owner_user_id.eq.${directPair[1]},target_user_id.eq.${directPair[0]})`
            )
        : Promise.resolve({ data: [] }),
      /** 일반 1:1 방만: 거절된 친구 요청 (앱 `fetchFriendRequestRejectedByPeer` 와 같은 표·조건, 두 방향 한 번에) */
      directPair
        ? client
            .from("community_friend_requests")
            .select("requester_id, addressee_id")
            .eq("status", "rejected")
            .or(
              `and(requester_id.eq.${directPair[0]},addressee_id.eq.${directPair[1]}),and(requester_id.eq.${directPair[1]},addressee_id.eq.${directPair[0]})`
            )
        : Promise.resolve({ data: [] }),
    ]);
    for (const r of (rejectRes.data ?? []) as Array<{ requester_id?: string | null }>) {
      if (r.requester_id) rejectedByPeer.add(String(r.requester_id));
    }
    for (const b of (banRes.data ?? []) as Array<{
      id: string;
      user_id: string;
      end_at: string | null;
      sanction_type?: string | null;
    }>) {
      if (b.sanction_type === "chat_ban") {
        if (!chatBans.has(b.user_id)) chatBans.set(b.user_id, { id: b.id, endAt: b.end_at ?? null });
      } else if (domainRef.domain === "trade" && !tradeChatRestrictions.has(b.user_id)) {
        tradeChatRestrictions.set(b.user_id, { endAt: b.end_at ?? null });
      }
    }
    for (const g of (groupBanRes.data ?? []) as Array<{ user_id?: string | null }>) {
      if (g.user_id) groupBanned.add(String(g.user_id));
    }
    for (const r of (blockRes.data ?? []) as Array<{ owner_user_id?: string | null; is_active?: boolean | null; relation_type?: string }>) {
      if (isActiveSocialBlockRow({ relation_type: r.relation_type ?? "", is_active: r.is_active ?? null }) && r.owner_user_id) {
        blockedPeer.add(String(r.owner_user_id));
      }
    }
    const pc = pcRes.data as {
      post_id?: string | null;
      seller_id?: string | null;
      buyer_id?: string | null;
      trade_flow_status?: string | null;
      chat_mode?: string | null;
      seller_left_at?: string | null;
      buyer_left_at?: string | null;
    } | null;
    if (domainRef.domain === "trade") {
      const postId = t(pc?.post_id) || domainRef.tradePostId || null;
      sellerId = t(pc?.seller_id) || null;
      buyerId = t(pc?.buyer_id) || null;
      type PostRow = { title?: string | null; price?: number | string | null; status?: string | null };
      let post: PostRow | null = null;
      if (postId) {
        const { data } = await client.from(POSTS_TABLE_READ).select("title, price, status").eq("id", postId).maybeSingle();
        post = (data as PostRow | null) ?? null;
      }
      if (pc) {
        trade = {
          flow: t(pc.trade_flow_status) || "chatting",
          mode: t(pc.chat_mode) || "open",
          sellerLeft: Boolean(t(pc.seller_left_at)),
          buyerLeft: Boolean(t(pc.buyer_left_at)),
        };
      }
      domainInfo = {
        kind: "trade",
        postId,
        title: t(post?.title),
        price: post?.price == null ? null : Number(post.price),
        postStatus: t(post?.status),
        flow: trade?.flow ?? "",
        sellerUserId: sellerId,
        buyerUserId: buyerId,
      };
    }
    let orderLookupFailed = Boolean((orderRes as { error?: unknown }).error);
    let order = orderRes.data as OrderLookupRow | null;
    /** 키의 주문 id 로 못 찾으면 방 연결 칸으로 한 번 더 — 목록(`list-admin-rooms-paged`)과 같은 찾는 순서 */
    if (domainRef.domain === "store_order" && !order?.id && !orderLookupFailed && domainRef.storeOrderId) {
      const byFk = await client
        .from("store_orders")
        .select("id, order_no, store_id, order_status, payment_amount, total_amount, fulfillment_type")
        .eq("community_messenger_room_id", room.id)
        .limit(1)
        .maybeSingle();
      if (byFk.error) orderLookupFailed = true;
      else order = (byFk.data as OrderLookupRow | null) ?? null;
    }
    if (domainRef.domain === "store_order" && !order?.id && !orderLookupFailed) {
      domainInfo = { kind: "store_order_missing" };
    }
    if (domainRef.domain === "store_order" && order?.id) {
      let storeName = "";
      if (order.store_id) {
        const { data } = await client.from("stores").select("store_name").eq("id", order.store_id).maybeSingle();
        storeName = t((data as { store_name?: string | null } | null)?.store_name);
      }
      const amountRaw = order.payment_amount ?? order.total_amount;
      domainInfo = {
        kind: "store_order",
        orderId: order.id,
        orderNo: t(order.order_no),
        storeId: t(order.store_id) || null,
        storeName,
        orderStatus: t(order.order_status),
        amount: amountRaw == null ? null : Number(amountRaw),
        fulfillmentType: t(order.fulfillment_type),
      };
    }
  } catch {
    /* 보조 정보 — 실패해도 상세는 연다 */
  }
  const displayRole = (p: ParticipantRow): string => {
    if (domainRef.domain === "store_order") {
      const r = t(p.store_order_role);
      return r === "owner" ? "store_owner" : r === "customer" ? "customer" : p.role;
    }
    if (domainRef.domain === "trade") {
      if (sellerId && p.user_id === sellerId) return "seller";
      if (buyerId && p.user_id === buyerId) return "buyer";
      return "member";
    }
    if (room.room_type === "direct") return "member";
    return p.role;
  };
  return { domainInfo, trade, displayRole, chatBans, tradeChatRestrictions, groupBanned, blockedPeer, rejectedByPeer };
}

export async function getAdminCommunityMessengerRoomDetail(
  roomId: string
): Promise<AdminCommunityMessengerRoomDetail | null> {
  const { data: roomData } = await (sb() as any)
    .from("community_messenger_rooms")
    .select(
      "id, room_type, room_status, visibility, join_policy, is_readonly, title, summary, avatar_url, created_by, owner_user_id, member_limit, is_discoverable, password_hash, last_message, last_message_at, last_message_type, created_at, updated_at, admin_note, moderated_by, moderated_at, chat_domain, domain_identity_key, direct_key, owner_domain, deleted_at, deleted_by, notice_text"
    )
    .eq("id", roomId)
    .maybeSingle();
  const room = roomData as RoomRow | null;
  if (!room) return null;
  /** R5 D23·D5: 모임 방·일정 방이면 모임 연결 (모임 방이 아니면 조회 없음) */
  let moimRef: { moimId: string; scheduleId: string | null } | null = null;
  if ((roomData as { owner_domain?: unknown }).owner_domain === "moim") {
    try {
      const ref = (await resolveMoimRooms(sb() as never, [roomId])).get(roomId);
      moimRef = ref ? { moimId: ref.moimId, scheduleId: ref.scheduleId } : null;
    } catch {
      moimRef = null;
    }
  }

  /** 최종 감사 B3: 역링크(방 행만 필요)는 아래 묶음과 동시에 시작 */
  const domainRefPromise = resolveAdminCmRoomDomainRef(room);
  const [{ data: participantData }, messagePage, { data: callData }, { data: reportData }, { data: sessionData }, { data: sessionParticipantData }] = await Promise.all([
    (sb() as any)
      .from("community_messenger_participants")
      .select("id, room_id, user_id, role, unread_count, joined_at, last_read_at, store_order_role, left_at")
      .eq("room_id", roomId),
    queryAdminCmMessagePage<MessageRow>(sb() as any, { roomId, select: ADMIN_CM_MESSAGE_SELECT }),
    // telRING SSOT: 통화 기록 = 통화 세션 (통화 기록·강제 종료 화면과 같은 시간 기준)
    (sb() as any)
      .from("community_messenger_call_sessions")
      .select("id, room_id, initiator_user_id, recipient_user_id, session_mode, call_kind, status, ended_reason, started_at, created_at, answered_at, ended_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(80),
    (sb() as any)
      .from("community_messenger_reports")
      .select("id, report_type, room_id, message_id, reported_user_id, reporter_user_id, reason_type, reason_detail, status, admin_note, assigned_admin_id, handled_at, created_at, updated_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(120),
    /** 진행 중 통화는 따로 — 오래전에 끝나지 않고 남은 통화(강제 종료 대상)가 최근 80건 밖에 있어도 보이게 */
    (sb() as any)
      .from("community_messenger_call_sessions")
      .select("id, room_id, initiator_user_id, recipient_user_id, session_mode, call_kind, status, started_at, answered_at, ended_at, created_at")
      .eq("room_id", roomId)
      .in("status", ["ringing", "active"])
      .order("created_at", { ascending: false })
      .limit(20),
    (sb() as any)
      .from("community_messenger_call_session_participants")
      .select("id, session_id, room_id, user_id, participation_status, joined_at, left_at, created_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(80),
  ]);

  const participants = (participantData ?? []) as ParticipantRow[];
  const messages = messagePage.ok ? messagePage.rows : [];
  const callSessionRows = (callData ?? []) as Array<CallSessionRow & { ended_reason?: string | null }>;
  const reports = (reportData ?? []) as ReportRow[];
  const sessions = (sessionData ?? []) as CallSessionRow[];
  const sessionParticipants = (sessionParticipantData ?? []) as CallSessionParticipantRow[];
  /** 강제 종료 감사 = 이 방 통화 세션 id 로 바로 (예전: 플랫폼 전체 80건을 읽고 거름 — 이 방의 오래된 기록이 빠짐) */
  const sessionIds = [...new Set([...callSessionRows.map((row) => row.id), ...sessions.map((row) => row.id)].filter(Boolean))];
  const auditRows: AuditRow[] = sessionIds.length
    ? (((
        await (sb() as any)
          .from("audit_logs")
          .select("id, actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, created_at")
          .eq("target_type", "community_messenger_call_session")
          .in("target_id", sessionIds)
          .eq("action", "admin.force_end_call_session")
          .order("created_at", { ascending: false })
          .limit(80)
      ).data ?? []) as AuditRow[])
    : [];
  const profileIds = [
    room.created_by ?? "",
    room.moderated_by ?? "",
    ...participants.map((participant) => participant.user_id),
    ...messages.map((message) => message.sender_id ?? ""),
    ...callSessionRows.flatMap((call) => [call.initiator_user_id, call.recipient_user_id ?? ""]),
    room.deleted_by ?? "",
    ...sessions.flatMap((session) => [session.initiator_user_id, session.recipient_user_id ?? ""]),
    ...sessionParticipants.map((participant) => participant.user_id),
    ...reports.flatMap((report) => [report.reported_user_id ?? "", report.reporter_user_id, report.assigned_admin_id ?? ""]),
    ...auditRows.map((row) => row.actor_id ?? ""),
  ];
  /** 프로필·언어·도메인 문맥은 서로 무관 — 동시에 (최종 감사 B3) */
  const domainRef = await domainRefPromise;
  const [profileMap, lang, ctx, actionAudits] = await Promise.all([
    getProfileMap(profileIds),
    adminServerLanguage(),
    loadAdminRoomDomainContext(room, domainRef, participants),
    /** 운영 열람·조치 기록 (최종 감사 A1) — 주소 길이 상한: 신고 50 · 메시지 60(신고된 메시지 먼저) · 현재 참여자 50 */
    import("@/lib/admin-community-messenger/admin-room-action-audits")
      .then(({ listAdminRoomActionAudits }) =>
        listAdminRoomActionAudits(sb() as never, {
          roomId,
          reportIds: reports.slice(0, 50).map((r) => r.id),
          messageIds: [
            ...new Set([...reports.map((r) => t(r.message_id)).filter(Boolean), ...messages.map((m) => m.id)]),
          ].slice(0, 60),
          memberIds: participants
            .filter((p) => !p.left_at)
            .slice(0, 50)
            .map((p) => p.user_id),
          limit: 40,
        })
      )
      .catch(() => []),
  ]);
  const summary = mapRoomSummary(room, participants, profileMap, lang);
  const roomMap = new Map([[room.id, summary]]);
  const participantsBySession = new Map<string, CallSessionParticipantRow[]>();
  for (const participant of sessionParticipants) {
    const list = participantsBySession.get(participant.session_id) ?? [];
    list.push(participant);
    participantsBySession.set(participant.session_id, list);
  }
  const reportCountByMessageId = new Map<string, number>();
  for (const report of reports) {
    if (!report.message_id) continue;
    reportCountByMessageId.set(report.message_id, (reportCountByMessageId.get(report.message_id) ?? 0) + 1);
  }

  const deletedBy: "admin" | "owner" | null = room.deleted_at
    ? room.deleted_by && (room.deleted_by === room.owner_user_id || room.deleted_by === room.created_by)
      ? "owner"
      : "admin"
    : null;
  const detail: AdminCommunityMessengerRoomDetail = {
    room: {
      ...summary,
      moderatedByLabel: room.moderated_by
        ? labelForProfile(profileMap.get(room.moderated_by), room.moderated_by)
        : "-",
      moderatedAt: room.moderated_at ?? null,
      chatDomain: t(room.chat_domain) || domainRef.domain,
      domainIdentityKey: t(room.domain_identity_key),
      directKey: t(room.direct_key),
      deletedAt: room.deleted_at ?? null,
      deletedBy,
      noticeText: t(room.notice_text),
      isMoimRoom: t(room.owner_domain) === "moim" || moimRef != null,
    },
    sendState: resolveAdminRoomSendState({
      deletedAt: room.deleted_at ?? null,
      deletedBy,
      roomStatus: t(room.room_status) || "active",
      isReadonly: room.is_readonly === true,
      trade: ctx.trade,
      orderStatus: ctx.domainInfo?.kind === "store_order" ? ctx.domainInfo.orderStatus : null,
    }),
    domainInfo: ctx.domainInfo,
    domainRef,
    moimRef,
    participants: participants.map((participant) => ({
      id: participant.id,
      userId: participant.user_id,
      label: labelForProfile(profileMap.get(participant.user_id), participant.user_id),
      role: participant.role,
      displayRole: ctx.displayRole(participant),
      leftAt: participant.left_at ?? null,
      chatBan: ctx.chatBans.get(participant.user_id) ?? null,
      tradeChatRestriction: ctx.tradeChatRestrictions.get(participant.user_id) ?? null,
      groupBanned: ctx.groupBanned.has(participant.user_id),
      blockedPeer: ctx.blockedPeer.has(participant.user_id),
      rejectedByPeer: ctx.rejectedByPeer.has(participant.user_id),
      unreadCount: Number(participant.unread_count ?? 0),
      joinedAt: participant.joined_at ?? null,
      lastReadAt: participant.last_read_at ?? null,
    })),
    messages: messages.map((message) =>
      mapAdminMessageItem(message, profileMap, reportCountByMessageId.get(message.id) ?? 0)
    ),
    messagesHasMore: messagePage.ok ? messagePage.hasMore : false,
    calls: callSessionRows.map((call): AdminCommunityMessengerCallLog => {
      const answered = t(call.answered_at) || null;
      const ended = t(call.ended_at) || null;
      const dur = answered && ended ? Math.max(0, Math.round((Date.parse(ended) - Date.parse(answered)) / 1000)) : 0;
      return {
        id: call.id,
        sessionId: call.id,
        roomId: call.room_id,
        roomTitle: summary.title,
        sessionMode: (call.session_mode ?? "direct") as CommunityMessengerCallSessionMode,
        callerLabel: labelForProfile(profileMap.get(call.initiator_user_id), call.initiator_user_id),
        peerLabel: call.recipient_user_id
          ? labelForProfile(profileMap.get(call.recipient_user_id), call.recipient_user_id)
          : "-",
        participantCount: (participantsBySession.get(call.id) ?? []).length,
        callKind: call.call_kind,
        status: call.status as unknown as CommunityMessengerCallStatus,
        durationSeconds: Number.isFinite(dur) ? dur : 0,
        startedAt: t(call.created_at),
      };
    }),
    activeCalls: sessions.map((session) =>
      mapActiveCallSession(session, roomMap, profileMap, participantsBySession.get(session.id) ?? [])
    ),
    callAudits: auditRows.map((row) => mapCallAuditLog(row, roomMap, profileMap)),
    reports: reports.map((report) => mapReport(report, roomMap, profileMap)),
  };

  detail.actionAudits = actionAudits;
  return detail;
}

export async function runAdminCommunityMessengerRoomAction(input: {
  roomId: string;
  adminUserId: string;
  action: "block_room" | "unblock_room" | "archive_room" | "unarchive_room" | "readonly_on" | "readonly_off";
  note?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString();
  const note = t(input.note);
  const client = sb() as any;
  const patch: Record<string, unknown> = {
    moderated_by: input.adminUserId,
    moderated_at: now,
    // telRING SSOT (2026-12-02): admin_note = 운영 메모 전용 — 조치 사유는 감사 기록(after_json.note)에만
    updated_at: now,
  };
  if (input.action === "block_room") patch.room_status = "blocked";
  if (input.action === "unblock_room") patch.room_status = "active";
  if (input.action === "archive_room") patch.room_status = "archived";
  if (input.action === "unarchive_room") patch.room_status = "active";
  if (input.action === "readonly_on") patch.is_readonly = true;
  if (input.action === "readonly_off") patch.is_readonly = false;

  const { data: beforeData } = await client
    .from("community_messenger_rooms")
    .select("id, owner_domain, room_status, is_readonly, admin_note, moderated_by, moderated_at")
    .eq("id", input.roomId)
    .maybeSingle();
  /** 모임 방의 차단·보관·읽기 전용은 모임 어드민에서만 (모임 R4 §5(c) · R5 D5 · DB 트리거도 막는다) */
  if (rejectsMoimRoomAdminAction(beforeData as { owner_domain?: unknown } | null, input.action)) {
    return { ok: false, error: MOIM_ROOM_MANAGED_BY_MOIM };
  }

  const { error } = await client
    .from("community_messenger_rooms")
    .update(patch)
    .eq("id", input.roomId);
  if (error) return { ok: false, error: error.message };
  const before = beforeData as Record<string, unknown> | null;
  await appendAuditLog(client, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "community_messenger_room",
    target_id: input.roomId,
    action: `community_messenger_room.${input.action}`,
    before_json: before
      ? {
          room_status: before.room_status ?? null,
          is_readonly: before.is_readonly ?? null,
          admin_note: before.admin_note ?? null,
          moderated_by: before.moderated_by ?? null,
          moderated_at: before.moderated_at ?? null,
        }
      : null,
    after_json: {
      action: input.action,
      note,
      ...patch,
    },
  });
  return { ok: true };
}

export async function runAdminCommunityMessengerCallSessionAction(input: {
  sessionId: string;
  adminUserId: string;
  action: "force_end";
  reasonCode?: CommunityMessengerCallForceEndReasonCode;
  adminNote?: string;
}): Promise<{ ok: boolean; error?: string; endedReason?: string }> {
  const now = new Date().toISOString();
  const note = t(input.adminNote);
  const reasonCode = t(input.reasonCode);
  if (!note) {
    return { ok: false, error: "admin_note_required" };
  }
  if (!isCommunityMessengerCallForceEndReasonCode(reasonCode)) {
    return { ok: false, error: "reason_code_required" };
  }
  const endedReason = `${ADMIN_FORCE_END_REASON_PREFIX}${reasonCode}`;
  const { data: sessionData, error: sessionError } = await (sb() as any)
    .from("community_messenger_call_sessions")
    .select("id, room_id, initiator_user_id, recipient_user_id, session_mode, call_kind, status, started_at, answered_at, ended_at, created_at")
    .eq("id", input.sessionId)
    .maybeSingle();
  if (sessionError) return { ok: false, error: sessionError.message };
  if (!sessionData) return { ok: false, error: "session_not_found" };
  const session = sessionData as CallSessionRow;
  const { data: participantData } = await (sb() as any)
    .from("community_messenger_call_session_participants")
    .select("id, session_id, room_id, user_id, participation_status, joined_at, left_at, created_at")
    .eq("session_id", input.sessionId);
  const participants = (participantData ?? []) as CallSessionParticipantRow[];
  if (session.status === "ended" || session.status === "rejected" || session.status === "missed" || session.status === "cancelled") {
    return { ok: false, error: "already_finished" };
  }

  const initiatorUserId = t(session.initiator_user_id);
  if (!initiatorUserId) {
    return { ok: false, error: "session_initiator_missing" };
  }

  /**
   * CD-1 — Admin authorizes; canonical writer owns terminal persistence + stub/history.
   * Actor userId = session initiator (participant) so writer CAS/auth is unchanged.
   * Do NOT direct-update community_messenger_call_sessions.status here.
   */
  const writer = await updateCommunityMessengerCallSession({
    userId: initiatorUserId,
    sessionId: session.id,
    action: "end",
    clientEndedReason: endedReason,
  });
  if (!writer.ok) {
    return { ok: false, error: writer.error || "writer_failed" };
  }
  const writerEndedReason = t(writer.session?.endedReason) || endedReason;

  const { error: participantError } = await (sb() as any)
    .from("community_messenger_call_session_participants")
    .update({
      participation_status: "left",
      left_at: now,
    })
    .eq("session_id", input.sessionId)
    .in("participation_status", ["invited", "joined"]);
  if (participantError) return { ok: false, error: participantError.message };

  if (note) {
    await (sb() as any)
      .from("community_messenger_rooms")
      .update({
        admin_note: note,
        moderated_by: input.adminUserId,
        moderated_at: now,
        updated_at: now,
      })
      .eq("id", session.room_id);
  }
  await appendAuditLog(sb() as any, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "community_messenger_call_session",
    target_id: session.id,
    action: "admin.force_end_call_session",
    before_json: {
      sessionId: session.id,
      roomId: session.room_id,
      status: session.status,
      callKind: session.call_kind,
      sessionMode: session.session_mode ?? "direct",
      participantCount: participants.length,
      participantStatuses: participants.map((item) => ({
        userId: item.user_id,
        status: item.participation_status,
      })),
      reasonCode,
      adminNote: note || null,
    },
    after_json: {
      sessionId: session.id,
      roomId: session.room_id,
      status: writer.session?.status ?? "ended",
      callKind: session.call_kind,
      sessionMode: session.session_mode ?? "direct",
      participantCount: participants.length,
      participantStatuses: participants.map((item) => ({
        userId: item.user_id,
        status: item.participation_status === "rejected" ? "rejected" : "left",
      })),
      reasonCode,
      reasonLabel: getCommunityMessengerCallForceEndReasonLabel(reasonCode),
      adminNote: note || null,
      endedReason: writerEndedReason,
      writerOk: true,
      forcedEndedAt: now,
    },
  });
  return { ok: true, endedReason: writerEndedReason };
}

export async function runAdminCommunityMessengerFriendRequestAction(input: {
  requestId: string;
  adminUserId: string;
  status: CommunityMessengerFriendRequestStatus;
  adminNote?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString();
  const { error } = await (sb() as any)
    .from("community_friend_requests")
    .update({
      status: input.status,
      admin_note: t(input.adminNote),
      handled_by_admin_id: input.adminUserId,
      handled_at: now,
      responded_at: input.status === "pending" ? null : now,
    })
    .eq("id", input.requestId);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function runAdminCommunityMessengerMessageAction(input: {
  roomId: string;
  messageId: string;
  hidden: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const { error } = await (sb() as any)
    .from("community_messenger_messages")
    .update({ is_hidden_by_admin: input.hidden })
    .eq("room_id", input.roomId)
    .eq("id", input.messageId);
  if (error) return { ok: false, error: error.message };
  await syncRoomAfterAdminMessageVisibility(input.roomId);
  return { ok: true };
}

export async function runAdminCommunityMessengerReportAction(input: {
  reportId: string;
  adminUserId: string;
  action: "reviewing" | "resolved" | "rejected" | "sanction_message_hide" | "sanction_room_block";
  adminNote?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString();
  const { data: reportData, error: reportError } = await (sb() as any)
    .from("community_messenger_reports")
    .select("id, report_type, room_id, message_id")
    .eq("id", input.reportId)
    .maybeSingle();
  if (reportError) return { ok: false, error: reportError.message };
  if (!reportData) return { ok: false, error: "report_not_found" };

  if (input.action === "sanction_message_hide" && reportData.message_id) {
    const msgResult = await runAdminCommunityMessengerMessageAction({
      roomId: reportData.room_id,
      messageId: reportData.message_id,
      hidden: true,
    });
    if (!msgResult.ok) return msgResult;
  }

  if (input.action === "sanction_room_block" && reportData.room_id) {
    const roomResult = await runAdminCommunityMessengerRoomAction({
      roomId: reportData.room_id,
      adminUserId: input.adminUserId,
      action: "block_room",
      note: input.adminNote,
    });
    if (!roomResult.ok) return roomResult;
  }

  const nextStatus =
    input.action === "reviewing"
      ? "reviewing"
      : input.action === "rejected"
        ? "rejected"
        : input.action === "resolved"
          ? "resolved"
          : "sanctioned";

  const { error } = await (sb() as any)
    .from("community_messenger_reports")
    .update({
      status: nextStatus,
      admin_note: t(input.adminNote),
      assigned_admin_id: input.adminUserId,
      handled_at: now,
      updated_at: now,
    })
    .eq("id", input.reportId);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

const DOMAIN_ROOM_SELECT =
  "id, room_type, room_status, visibility, join_policy, is_readonly, title, summary, avatar_url, created_by, owner_user_id, member_limit, is_discoverable, password_hash, last_message, last_message_at, last_message_type, created_at, updated_at, admin_note, moderated_by, moderated_at, chat_domain, domain_identity_key";

/**
 * Thin Admin list by `chat_domain`. No message preload. Cap ~200, order by last_message_at.
 * Detail SSOT remains `/admin/chats/messenger/[id]`.
 */
export async function listAdminCommunityMessengerRoomsByDomain(
  domain: AdminCmDomainListDomain,
  limit = 200
): Promise<AdminCommunityMessengerDomainRoomRow[]> {
  const capped = Math.min(Math.max(1, Math.floor(limit) || 200), 200);
  const { data: rooms, error } = await (sb() as any)
    .from("community_messenger_rooms")
    .select(DOMAIN_ROOM_SELECT)
    .eq("chat_domain", domain)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(capped);
  if (error) throw new Error(error.message);

  const roomRows = (rooms ?? []) as RoomRow[];
  if (!roomRows.length) return [];

  const roomIds = roomRows.map((row) => row.id);
  const { data: participantData } = await (sb() as any)
    .from("community_messenger_participants")
    .select("id, room_id, user_id, role, unread_count, joined_at, last_read_at")
    .in("room_id", roomIds);
  const participants = (participantData ?? []) as ParticipantRow[];

  const reportCountByRoom = new Map<string, number>();
  const { data: reportRows } = await (sb() as any)
    .from("community_messenger_reports")
    .select("room_id, status")
    .in("room_id", roomIds)
    .in("status", ["received", "reviewing"]);
  for (const row of (reportRows ?? []) as Array<{ room_id?: string | null }>) {
    const rid = t(row.room_id);
    if (!rid) continue;
    reportCountByRoom.set(rid, (reportCountByRoom.get(rid) ?? 0) + 1);
  }

  const profileMap = await getProfileMap([
    ...participants.map((p) => p.user_id),
    ...roomRows.map((r) => t(r.created_by)),
    ...roomRows.map((r) => t(r.owner_user_id)),
  ]);

  const byRoom = new Map<string, ParticipantRow[]>();
  for (const p of participants) {
    const list = byRoom.get(p.room_id) ?? [];
    list.push(p);
    byRoom.set(p.room_id, list);
  }

  const adminLang = await adminServerLanguage();
  return roomRows.map((room) => {
    const roomParticipants = byRoom.get(room.id) ?? [];
    const summary = mapRoomSummary(room, roomParticipants, profileMap, adminLang);
    return {
      ...summary,
      chatDomain: domain,
      domainIdentityKey: t(room.domain_identity_key),
      memberUserIds: roomParticipants.map((p) => p.user_id),
      openReportCount: reportCountByRoom.get(room.id) ?? 0,
    };
  });
}
