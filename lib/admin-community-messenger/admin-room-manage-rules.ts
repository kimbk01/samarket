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
