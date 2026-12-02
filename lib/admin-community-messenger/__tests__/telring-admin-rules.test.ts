/**
 * telRING 어드민 SSOT (Owner 2026-12-02) — 순수 규칙: 채팅 이용 제한 기간·상태, 대화 가능 여부, 방 삭제·그룹 수정 대상, 통화 시간 표시.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it } from "vitest";
import {
  chatBanAppliesToRoom,
  chatBanEndAt,
  chatBanRowState,
  isChatBanPeriod,
} from "@/lib/community-messenger/chat-ban/chat-ban-period";
import { resolveAdminRoomSendState } from "@/lib/admin-community-messenger/admin-room-send-state";
import {
  adminGroupEditable,
  adminGroupKickable,
  adminRoomDeletable,
  adminRoomNoDeleteReason,
} from "@/lib/admin-community-messenger/admin-room-manage-rules";
import { formatAdminCallDuration } from "@/lib/admin/chat-admin/format-call-duration";

describe("채팅 이용 제한 규칙", () => {
  it("기간 = 1·3·7·30일·영구만", () => {
    for (const p of [1, 3, 7, 30, "forever"]) expect(isChatBanPeriod(p)).toBe(true);
    for (const p of [0, 2, 14, "7", null, undefined]) expect(isChatBanPeriod(p)).toBe(false);
  });
  it("끝 시각 — 영구 = null, 7일 = +7일", () => {
    const now = new Date("2026-12-02T00:00:00Z");
    expect(chatBanEndAt("forever", now)).toBeNull();
    expect(chatBanEndAt(7, now)).toBe("2026-12-09T00:00:00.000Z");
  });
  it("행 상태 — 해제됨 > 끝남 > 제한 중", () => {
    const now = new Date("2026-12-02T00:00:00Z");
    expect(chatBanRowState({ end_at: null, revoked_at: "2026-12-01T00:00:00Z" }, now)).toBe("revoked");
    expect(chatBanRowState({ end_at: "2026-12-01T00:00:00Z", revoked_at: null }, now)).toBe("ended");
    expect(chatBanRowState({ end_at: "2026-12-09T00:00:00Z", revoked_at: null }, now)).toBe("active");
    expect(chatBanRowState({ end_at: null, revoked_at: null }, now)).toBe("active");
  });
  it("적용 방 — 배달 주문만 제외", () => {
    expect(chatBanAppliesToRoom({ chatDomain: "general_direct", hasStoreOrderLink: false })).toBe(true);
    expect(chatBanAppliesToRoom({ chatDomain: "group", hasStoreOrderLink: false })).toBe(true);
    expect(chatBanAppliesToRoom({ chatDomain: "trade", hasStoreOrderLink: false })).toBe(true);
    expect(chatBanAppliesToRoom({ chatDomain: "store_order", hasStoreOrderLink: false })).toBe(false);
    expect(chatBanAppliesToRoom({ chatDomain: null, hasStoreOrderLink: true })).toBe(false);
  });
});

describe("대화 가능 여부 — 앱 전송 검사와 같은 순서", () => {
  const base = { deletedAt: null, deletedBy: null, roomStatus: "active", isReadonly: false, trade: null, orderStatus: null } as const;
  it("정상 = 대화 가능", () => expect(resolveAdminRoomSendState({ ...base })).toEqual({ ok: true }));
  it("삭제(방장) — 운영 그룹방 dccc805f 의 상황", () => {
    expect(resolveAdminRoomSendState({ ...base, deletedAt: "2026-11-13T05:14:27Z", deletedBy: "owner" })).toMatchObject({
      ok: false,
      reason: "room_deleted",
      deletedBy: "owner",
    });
  });
  it("삭제가 정지보다 먼저", () => {
    expect(resolveAdminRoomSendState({ ...base, deletedAt: "x", deletedBy: "admin", roomStatus: "blocked" })).toMatchObject({ reason: "room_deleted" });
  });
  it("정지 → 보관 → 읽기 전용", () => {
    expect(resolveAdminRoomSendState({ ...base, roomStatus: "blocked", isReadonly: true })).toMatchObject({ reason: "room_blocked" });
    expect(resolveAdminRoomSendState({ ...base, roomStatus: "archived" })).toMatchObject({ reason: "room_archived" });
    expect(resolveAdminRoomSendState({ ...base, isReadonly: true })).toMatchObject({ reason: "room_readonly" });
  });
  it("주문 거절(취소) = 대화 닫힘 — 운영 주문방 86e94be1 의 상황", () => {
    expect(resolveAdminRoomSendState({ ...base, orderStatus: "cancelled" })).toMatchObject({ reason: "store_order_chat_closed", status: "cancelled" });
    expect(resolveAdminRoomSendState({ ...base, orderStatus: "accepted" })).toEqual({ ok: true });
    expect(resolveAdminRoomSendState({ ...base, orderStatus: "COMPLETED" })).toMatchObject({ reason: "store_order_chat_closed", status: "completed" });
  });
  it("거래 — 대화 모드 잠김 · 진행 상태 · 나감", () => {
    const trade = { flow: "chatting", mode: "open", sellerLeft: false, buyerLeft: false };
    expect(resolveAdminRoomSendState({ ...base, trade })).toEqual({ ok: true });
    expect(resolveAdminRoomSendState({ ...base, trade: { ...trade, mode: "readonly" } })).toMatchObject({ reason: "trade_chat_mode_locked" });
    expect(resolveAdminRoomSendState({ ...base, trade: { ...trade, flow: "review_pending" } })).toMatchObject({ reason: "trade_flow_not_chatting" });
    // 앱과 같이 사람별: 판매자가 나가면 막힘, 구매자만 나가면 판매자는 보냄(가능 + 안내)
    expect(resolveAdminRoomSendState({ ...base, trade: { ...trade, sellerLeft: true } })).toMatchObject({ ok: false, reason: "trade_seller_left" });
    expect(resolveAdminRoomSendState({ ...base, trade: { ...trade, buyerLeft: true } })).toEqual({ ok: true, note: "trade_buyer_left" });
  });
});

describe("방 삭제·그룹 수정 대상", () => {
  it("방 삭제 = 비공개 그룹만 (1:1·공개 그룹·거래·주문·모임 제외)", () => {
    expect(adminRoomDeletable({ roomType: "private_group", chatDomain: "group" })).toBe(true);
    expect(adminRoomDeletable({ roomType: "direct", chatDomain: "general_direct" })).toBe(false);
    expect(adminRoomDeletable({ roomType: "open_group", chatDomain: "group" })).toBe(false);
    expect(adminRoomDeletable({ roomType: "direct", chatDomain: "trade" })).toBe(false);
    expect(adminRoomDeletable({ roomType: "direct", chatDomain: "store_order" })).toBe(false);
    expect(adminRoomDeletable({ roomType: "private_group", chatDomain: "group", isMoimRoom: true })).toBe(false);
  });
  it("내보내기 = 비공개 그룹만 (공개 그룹은 앱 내보내기 함수가 읽지 않음 — 재감사 지적)", () => {
    expect(adminGroupKickable({ roomType: "private_group" })).toBe(true);
    expect(adminGroupKickable({ roomType: "open_group" })).toBe(false);
    expect(adminGroupKickable({ roomType: "private_group", isMoimRoom: true })).toBe(false);
  });
  it("그룹 정보 수정 = 그룹(비공개·공개), 모임 제외", () => {
    expect(adminGroupEditable({ roomType: "private_group" })).toBe(true);
    expect(adminGroupEditable({ roomType: "open_group" })).toBe(true);
    expect(adminGroupEditable({ roomType: "direct" })).toBe(false);
    expect(adminGroupEditable({ roomType: "private_group", isMoimRoom: true })).toBe(false);
  });
});

describe("통화 시간 표시 — 운영 화면의 「533초」「67초」 대신", () => {
  it("분·초 / 초 / 시간·분", () => {
    expect(formatAdminCallDuration(533, true)).toBe("8분 53초");
    expect(formatAdminCallDuration(69, true)).toBe("1분 9초");
    expect(formatAdminCallDuration(9, true)).toBe("9초");
    expect(formatAdminCallDuration(3720, true)).toBe("1시간 2분");
    expect(formatAdminCallDuration(533, false)).toBe("8m 53s");
    expect(formatAdminCallDuration(null, true)).toBe("—");
  });
});

describe("삭제 안 되는 방 안내 이유 (12-02 운영 결함: 1:1 방에 거래·배달 문구)", () => {
  it("1:1 일반 방 = direct (거래·배달 문구 아님)", () => {
    expect(adminRoomNoDeleteReason({ roomType: "direct", chatDomain: "general_direct" })).toBe("direct");
    expect(adminRoomNoDeleteReason({ roomType: "direct", chatDomain: null })).toBe("direct");
  });
  it("공개 그룹 = open_group", () => {
    expect(adminRoomNoDeleteReason({ roomType: "open_group", chatDomain: "group" })).toBe("open_group");
  });
  it("거래·배달 주문 방 = trade_order", () => {
    expect(adminRoomNoDeleteReason({ roomType: "direct", chatDomain: "trade" })).toBe("trade_order");
    expect(adminRoomNoDeleteReason({ roomType: "direct", chatDomain: "store_order" })).toBe("trade_order");
  });
});
