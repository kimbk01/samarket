/**
 * telRING 어드민 방 관리 버튼·서버 판정 공용 규칙 (Owner 2026-12-02 · 설계 §6-3). Client-safe.
 * 근거는 `admin-room-manage.ts` 머리말: 1:1 은 고유 키 때문에 지우면 영구히 막히고, 거래·주문 방은 거래·주문 기록과 연결.
 */

/** 방 삭제·복구 — 비공개 그룹방만 (모임 방 제외). */
export function adminRoomDeletable(room: { roomType?: string | null; chatDomain?: string | null; isMoimRoom?: boolean }): boolean {
  if (room.isMoimRoom) return false;
  return room.roomType === "private_group" && (room.chatDomain || "group") === "group";
}

/** 그룹 정보 수정 — 그룹방(비공개·공개), 모임 방 제외. */
export function adminGroupEditable(room: { roomType?: string | null; isMoimRoom?: boolean }): boolean {
  if (room.isMoimRoom) return false;
  return room.roomType === "private_group" || room.roomType === "open_group";
}

/**
 * 그룹에서 내보내기 — 비공개 그룹만, 모임 방 제외. 앱 내보내기 함수(`kickGroupMember`·`adminKickGroupMember`)가
 * 비공개 그룹 방만 읽는다(`fetchPrivateGroupRoom`) — 공개 그룹은 버튼을 보이지 않는다.
 */
export function adminGroupKickable(room: { roomType?: string | null; isMoimRoom?: boolean }): boolean {
  if (room.isMoimRoom) return false;
  return room.roomType === "private_group";
}

/**
 * 삭제 안 되는 방의 이유 — 화면 안내 문구 선택용 (12-02 운영 결함: 1:1 방에 거래·배달 문구가 나옴).
 * trade_order = 거래·배달 주문 방(기록 연결) · open_group = 공개 그룹 · direct = 1:1(고유 키라 지우면 다시 대화 불가).
 */
export function adminRoomNoDeleteReason(room: {
  roomType?: string | null;
  chatDomain?: string | null;
}): "trade_order" | "open_group" | "direct" {
  if (room.chatDomain === "trade" || room.chatDomain === "store_order") return "trade_order";
  if (room.roomType === "open_group") return "open_group";
  return "direct";
}
