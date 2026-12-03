/**
 * 메신저 방 「채팅을 할 수 없습니다」 — 막힘 사유 판정 단일 정의 (Owner 2026-11-02 · S-1 §4 UI·UX·CTA SSOT).
 *
 * - 사유 어휘 = 서버 발송 거부 코드(`MessengerSendGuardError`). 판정 순서도 서버 게이트
 *   (`assert-messenger-room-send-allowed.ts`)와 같다: 방 삭제 → 관리자 차단 → 보관 → 읽기 전용 → 차단·거절 → 채팅 이용 제한 → 거래 → 주문 종료.
 * - 문구 = 서버 오류 문구표(`getMessengerRoomActionErrorMessage`) 하나 — 안내 줄 2행과 발송 실패 스낵바가 같은 문장.
 * - 예외(Owner 결정): 상대가 나를 차단한 경우 사유 줄 없음(`hideReason`).
 * - `roomUnavailable` 권위(composer-surface / -early / phase2 presentation)가 true 일 때만 쓴다.
 */

import { isTerminalStoreOrderStatus } from "@/lib/community-messenger/store-order-terminal-status";
import type { CommunityMessengerRoomSnapshot } from "@/lib/community-messenger/types";

export type MessengerRoomChatUnavailable = {
  /** 서버 발송 거부 코드 (거래는 `tradeMessaging.denyCode`) · 알 수 없으면 null */
  code: string | null;
  /** 거래 서버가 준 사유 문구(코드 문구가 없을 때만 사용) */
  fallbackMessage?: string | null;
  hideReason: boolean;
  /** 거래 막힘 — 「상품 보기」 행동 버튼 대상 */
  isTrade: boolean;
  /** `chat_restricted` 일 때 제한 끝 시각(ISO) · null/없음 = 영구 또는 기간 모름 */
  restrictedUntil?: string | null;
};

type SnapshotInput = Pick<
  CommunityMessengerRoomSnapshot,
  "room" | "members" | "directMessageDenied" | "tradeMessaging" | "viewerChatRestriction"
> & {
  clientShellPlaceholder?: boolean;
};

/**
 * telRING 5단계: 채팅 이용 제한이 지금 유효한가 — 끝 시각이 지났으면 없음(서버 갱신 전 기기 저장본의 옛 값 대비).
 * until null = 영구 또는 보내기 거절로 알게 돼 기간 모름 → 유효.
 */
export function isViewerChatRestrictionActive(
  r: { until: string | null } | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!r) return false;
  if (!r.until) return true;
  const end = new Date(r.until).getTime();
  return Number.isNaN(end) || end > nowMs;
}

export function resolveMessengerRoomChatUnavailable(input: {
  snapshot: SnapshotInput;
  roomUnavailable: boolean;
}): MessengerRoomChatUnavailable | null {
  const { snapshot } = input;
  if (!input.roomUnavailable) return null;
  /** 목록 캐시로 그린 임시 셸 — 실제 스냅샷 도착 전 잘못된 안내를 띄우지 않는다 */
  if (snapshot.clientShellPlaceholder) return null;
  const room = snapshot.room;
  const plain = (code: string | null): MessengerRoomChatUnavailable => ({ code, hideReason: false, isTrade: false });

  if (room.deletedAt) return plain("room_deleted");
  if (room.roomStatus === "blocked") return plain("room_blocked");
  if (room.roomStatus !== "active") return plain("room_archived");
  if (room.isReadonly) return plain("room_readonly");
  if (snapshot.directMessageDenied === "blocked") {
    const peerUserId = (room.peerUserId ?? "").trim();
    const blockedByMe = Boolean(
      peerUserId && snapshot.members?.find((m) => m.id.trim() === peerUserId)?.blocked
    );
    return { code: "blocked_target", hideReason: !blockedByMe, isTrade: false };
  }
  if (snapshot.directMessageDenied === "rejected_by_peer") return plain("rejected_by_peer");
  /** telRING 5단계 — 서버 발송 검사 3-b(차단 뒤·거래 앞)와 같은 자리 */
  if (snapshot.viewerChatRestriction && isViewerChatRestrictionActive(snapshot.viewerChatRestriction)) {
    return { code: "chat_restricted", hideReason: false, isTrade: false, restrictedUntil: snapshot.viewerChatRestriction.until ?? null };
  }
  const tm = snapshot.tradeMessaging;
  if (tm && tm.canSendMessage === false) {
    return {
      code: tm.denyCode ?? null,
      fallbackMessage: tm.denyMessage ?? null,
      hideReason: false,
      isTrade: true,
    };
  }
  if (isTerminalStoreOrderStatus(room.contextMeta?.orderStatus)) return plain("store_order_chat_closed");
  return plain(null);
}

/**
 * telRING 5단계(설계 §3-2): 보내기가 `chat_restricted` 로 거절되면 그 방 스냅샷에 제한을 표시 → 입력창이 즉시 안내 줄로.
 * 추가 서버 호출 없음. 이미 제한 값이 있으면(날짜 포함) 그대로 둔다 — 기간은 다음 방 정보 응답이 채운다.
 */
export function applyChatRestrictedSendDenial<T extends { viewerChatRestriction?: { until: string | null } | null }>(
  prev: T | null
): T | null {
  if (!prev || isViewerChatRestrictionActive(prev.viewerChatRestriction)) return prev;
  return { ...prev, viewerChatRestriction: { until: null } };
}

/**
 * telRING 5단계(재감사 2차): 대화 수가 같아 이전 스냅샷을 유지할 때도 시드(서버 응답)의 채팅 이용 제한 값은 반영.
 * 메모리 캐시로 다시 연 방에서 해제·제한이 버려지지 않게. 시드에 칸이 없으면(옛 응답) 그대로.
 */
export function withSeedViewerChatRestriction<
  T extends { viewerChatRestriction?: { until: string | null } | null },
>(prev: T, seed: { viewerChatRestriction?: { until: string | null } | null }): T {
  if (!Object.prototype.hasOwnProperty.call(seed, "viewerChatRestriction")) return prev;
  const next = seed.viewerChatRestriction ?? null;
  const cur = prev.viewerChatRestriction ?? null;
  if ((cur?.until ?? "∅") === (next?.until ?? "∅") && Boolean(cur) === Boolean(next)) return prev;
  return { ...prev, viewerChatRestriction: next };
}
