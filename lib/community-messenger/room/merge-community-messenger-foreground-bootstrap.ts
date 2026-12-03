import type {
  CommunityMessengerMessage,
  CommunityMessengerRoomSnapshot,
} from "@/lib/community-messenger/types";
import { mergeCommunityMessengerSilentDeltaIntoSnapshot } from "@/lib/community-messenger/room/merge-community-messenger-silent-delta";
import {
  finalizeDeletedForEveryoneMessage,
  retainDeletedForEveryoneAt,
} from "@/lib/community-messenger/room/messenger-message-merge-authority";

/** ID 기준 합집합 — stale bootstrap 창이 더 최신 행을 지우지 않는다. */
export function mergeCommunityMessengerMessageLists(
  prev: CommunityMessengerMessage[],
  next: CommunityMessengerMessage[]
): CommunityMessengerMessage[] {
  const byId = new Map<string, CommunityMessengerMessage>();
  for (const m of prev) byId.set(m.id, m);
  for (const m of next) {
    const existing = byId.get(m.id);
    byId.set(
      m.id,
      /** D-13: 묘비가 있으면 본문·인용을 삭제 상태로 확정 */
      finalizeDeletedForEveryoneMessage(
        existing
          ? {
              ...existing,
              ...m,
              deletedForEveryoneAt: retainDeletedForEveryoneAt(
                existing.deletedForEveryoneAt,
                m.deletedForEveryoneAt
              ),
            }
          : m
      )
    );
  }
  const merged = Array.from(byId.values());
  merged.sort((a, b) => {
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    if (ta !== tb) return ta - tb;
    return String(a.id).localeCompare(String(b.id));
  });
  return merged;
}

function mergeMembers(
  prev: CommunityMessengerRoomSnapshot["members"],
  next: CommunityMessengerRoomSnapshot["members"]
): CommunityMessengerRoomSnapshot["members"] {
  if (!next?.length) return prev ?? [];
  if (!prev?.length) return next;
  const byId = new Map(prev.map((m) => [m.id, m]));
  for (const m of next) {
    const existing = byId.get(m.id);
    byId.set(m.id, existing ? { ...existing, ...m } : m);
  }
  return Array.from(byId.values());
}

function activeCallFingerprint(snap: CommunityMessengerRoomSnapshot): string {
  const ac = snap.activeCall;
  if (!ac) return "none";
  const participantSig =
    ac.participants?.map((p) => `${p.userId}:${p.status}`).join("|") ?? "";
  return `${ac.id}|${ac.status}|${participantSig}`;
}

/** 동일 타임라인·unread·통화 이면 setState no-op — FMV 직후 merge 비용·flash 방지 */
export function roomBootstrapTimelineFingerprint(snap: CommunityMessengerRoomSnapshot): string {
  const msgs = snap.messages ?? [];
  const tailId = msgs.length > 0 ? String(msgs[msgs.length - 1]?.id ?? "") : "";
  /** D-12: 상대 읽음 위치가 바뀐 부트스트랩을 「같음」으로 버리지 않는다(재진입 후에도 「안 읽음」이 남던 원인) */
  const peerRead = snap.readReceipt?.lastReadMessageId ?? "";
  /** telRING 5단계: 채팅 이용 제한·해제가 바뀐 응답을 「같음」으로 버리지 않는다(재감사 3번) */
  const chatRestriction = snap.viewerChatRestriction ? `cr:${snap.viewerChatRestriction.until ?? "forever"}` : "";
  return `${msgs.length}|${tailId}|${snap.room.unreadCount ?? 0}|${(snap.room.lastMessage ?? "").slice(0, 48)}|${activeCallFingerprint(snap)}|${peerRead}|${chatRestriction}`;
}

function mergePendingFriendshipRequestId(
  prev: CommunityMessengerRoomSnapshot,
  next: CommunityMessengerRoomSnapshot
): string | undefined {
  if (
    next.friendshipDirection === "mutual_accepted" ||
    next.peerFriendshipState === "accepted" ||
    next.peerFriendshipState === "none" ||
    next.peerFriendshipState === "blocked"
  ) {
    return undefined;
  }
  return next.pendingFriendshipRequestId ?? prev.pendingFriendshipRequestId;
}

/**
 * 첫 진입 seed 스냅샷 위에 foreground bootstrap 을 single-pass 로 합친다.
 * 전체 교체·remount 유발 setState(snap) 대신 필드 단위 patch.
 */
export function mergeCommunityMessengerForegroundBootstrapIntoSnapshot(
  prev: CommunityMessengerRoomSnapshot,
  next: CommunityMessengerRoomSnapshot
): CommunityMessengerRoomSnapshot {
  const roomDeltaMerged = mergeCommunityMessengerSilentDeltaIntoSnapshot(prev, next);
  /** 서버 부트스트랩이 합쳐졌으므로 셸·목록 요약 시드 표시는 지운다 */
  const { clientShellPlaceholder: _dropPlaceholder, listSeedPending: _dropListSeed, ...roomCore } = roomDeltaMerged;
  void _dropPlaceholder;
  void _dropListSeed;
  const prevMessages = prev.messages ?? [];
  const nextMessages = next.messages ?? [];
  const messages =
    nextMessages.length > 0
      ? mergeCommunityMessengerMessageLists(prevMessages, nextMessages)
      : prevMessages;
  const members = mergeMembers(prev.members, next.members);
  const prevCount = prevMessages.length;
  const nextCount = nextMessages.length;
  return {
    ...roomCore,
    viewerUserId: next.viewerUserId || prev.viewerUserId,
    myRole: next.myRole ?? prev.myRole,
    members,
    messages,
    readReceipt: next.readReceipt ?? prev.readReceipt,
    viewerLastReadMessageId:
      next.viewerLastReadMessageId !== undefined
        ? next.viewerLastReadMessageId
        : prev.viewerLastReadMessageId,
    peerPresence: next.peerPresence ?? prev.peerPresence,
    activeCall: Object.prototype.hasOwnProperty.call(next, "activeCall") ? next.activeCall : prev.activeCall,
    hasMoreOlderMessages:
      prevCount > nextCount && prevCount > 0
        ? prev.hasMoreOlderMessages
        : (next.hasMoreOlderMessages ?? prev.hasMoreOlderMessages),
    membersDeferred: next.membersDeferred ?? prev.membersDeferred,
    bootstrapEnrichmentPending:
      next.bootstrapEnrichmentPending ?? prev.bootstrapEnrichmentPending,
    peerFriendshipState: next.peerFriendshipState ?? prev.peerFriendshipState,
    friendshipDirection: next.friendshipDirection ?? prev.friendshipDirection,
    pendingFriendshipRequestId: mergePendingFriendshipRequestId(prev, next),
    peerRelationLabel: next.peerRelationLabel ?? prev.peerRelationLabel,
    directCallGate: next.directCallGate ?? prev.directCallGate,
    /** null(보낼 수 있음)도 서버 확정값 — 차단·거절 해제가 이전 값에 가려지지 않게 키 존재로 판정 */
    directMessageDenied: Object.prototype.hasOwnProperty.call(next, "directMessageDenied")
      ? next.directMessageDenied
      : prev.directMessageDenied,
    /** telRING 5단계: 첫 화면 응답(칸 없음)이 전체 응답의 제한 값을 지우지 않게 키 존재로 판정 — null(제한 없음)도 확정값 */
    viewerChatRestriction: Object.prototype.hasOwnProperty.call(next, "viewerChatRestriction")
      ? next.viewerChatRestriction
      : prev.viewerChatRestriction,
    unknownPeerNoticeDismissed:
      next.unknownPeerNoticeDismissed ?? prev.unknownPeerNoticeDismissed,
  };
}
