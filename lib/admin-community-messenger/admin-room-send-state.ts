/**
 * telRING 방 상세 「대화 가능 여부」 (Owner 2026-12-02 · 설계 §5) — 앱 전송 서버 검사
 * (`assert-messenger-room-send-allowed.ts`)와 같은 순서·같은 조건을 읽기용으로 판정한다.
 * 순서: 삭제 → 정지 → 보관 → 읽기 전용 → 거래(대화 모드·진행 상태·나감) → 주문 종료.
 * 거래 나감은 앱과 같이 사람별: 판매자가 나가면 둘 다 못 보냄(막힘), 구매자만 나가면 판매자는 보냄(가능 + 안내).
 * 회원별 조건(차단·채팅 이용 제한·거래 채팅 제한·그룹 강퇴)은 방 단위가 아니라 참여자 줄에 따로 보인다.
 * Pure — 클라이언트·서버 공용.
 */
export type AdminRoomSendBlockReason =
  | "room_deleted"
  | "room_blocked"
  | "room_archived"
  | "room_readonly"
  | "trade_chat_mode_locked"
  | "trade_flow_not_chatting"
  | "trade_seller_left"
  | "store_order_chat_closed";

export type AdminRoomSendState =
  /** note: 방은 열려 있지만 일부만 보낼 수 있음 — 구매자만 나간 거래 방 */
  | { ok: true; note?: "trade_buyer_left" }
  | { ok: false; reason: AdminRoomSendBlockReason; deletedAt?: string; deletedBy?: "admin" | "owner"; status?: string };

import { STORE_ORDER_CHAT_CLOSED_STATUSES } from "@/lib/community-messenger/store-order-chat-closed-statuses";

export function resolveAdminRoomSendState(input: {
  deletedAt: string | null;
  deletedBy: "admin" | "owner" | null;
  roomStatus: string;
  isReadonly: boolean;
  trade: { flow: string; mode: string; sellerLeft: boolean; buyerLeft: boolean } | null;
  orderStatus: string | null;
}): AdminRoomSendState {
  if (input.deletedAt) {
    return { ok: false, reason: "room_deleted", deletedAt: input.deletedAt, deletedBy: input.deletedBy ?? "admin" };
  }
  const status = String(input.roomStatus ?? "").toLowerCase();
  if (status === "blocked") return { ok: false, reason: "room_blocked" };
  if (status === "archived") return { ok: false, reason: "room_archived" };
  if (input.isReadonly) return { ok: false, reason: "room_readonly" };
  if (input.trade) {
    const mode = (input.trade.mode || "open").toLowerCase();
    const flow = (input.trade.flow || "chatting").toLowerCase();
    if (mode === "limited" || mode === "readonly") return { ok: false, reason: "trade_chat_mode_locked" };
    if (flow !== "chatting") return { ok: false, reason: "trade_flow_not_chatting", status: flow };
    if (input.trade.sellerLeft) return { ok: false, reason: "trade_seller_left" };
  }
  const order = String(input.orderStatus ?? "").trim();
  if (order && STORE_ORDER_CHAT_CLOSED_STATUSES.has(order)) {
    return { ok: false, reason: "store_order_chat_closed", status: order.toLowerCase() };
  }
  if (input.trade?.buyerLeft) return { ok: true, note: "trade_buyer_left" };
  return { ok: true };
}
