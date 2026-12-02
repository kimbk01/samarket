/**
 * telRING 최종 감사 1단계 (Owner 「진행」 2026-12-02) — `docs/audit/telring-final-audit-2026-12-02.md` §2 1단계.
 * 순수 함수는 실제 동작, 화면 연결은 구조 확인.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import "@/lib/i18n/admin-catalog";
import { translate } from "@/lib/i18n/messages";

vi.mock("server-only", () => ({}));

import { adminRoomAuditKind } from "@/lib/admin-community-messenger/admin-room-audit-kinds";
import { adminRoomAuditOrFilter } from "@/lib/admin-community-messenger/admin-room-action-audits";
import { adminOrIlikeTerm } from "@/lib/admin/pagination/parse-admin-list-page";
import { TELRING_ADMIN_ERROR_MESSAGE_KEYS } from "@/lib/admin/chat-admin/telring-admin-error-keys";
import { actorMeetsAdminRouteRequirement } from "@/lib/admin/access/admin-route-access";
import { chatBanAppliesToRoom } from "@/lib/community-messenger/chat-ban/chat-ban-period";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const ROOM = "1de13b3e-ba94-49bf-b611-582ef3f39ab9";
const U1 = "0c4b0a80-9755-4ebe-9a10-f8e1ced4c0cc";

describe("A1 운영 열람·조치 기록", () => {
  it("방 조치·신고 처리·메시지 숨김·채팅 이용 제한이 모두 화면 종류로 분류된다 (예전엔 열람 3종만)", () => {
    expect(adminRoomAuditKind("community_messenger_room.block_room")).toBe("block_room");
    expect(adminRoomAuditKind("community_messenger_room.delete_room")).toBe("delete_room");
    expect(adminRoomAuditKind("community_messenger_room.memo_save")).toBe("memo_save");
    expect(adminRoomAuditKind("chat_report.action")).toBe("report_action");
    expect(adminRoomAuditKind("chat_message.hide")).toBe("message_hide");
    expect(adminRoomAuditKind("chat_member.chat_ban")).toBe("chat_ban");
    expect(adminRoomAuditKind("chat_member.chat_ban_lift")).toBe("chat_ban_lift");
    expect(adminRoomAuditKind("chat_room.content_view")).toBe("content_view");
    expect(adminRoomAuditKind("community_messenger.ghost_enter")).toBe("ghost_enter");
    expect(adminRoomAuditKind("community_messenger_room.unknown_x")).toBe("other");
    // 재감사: 옛 거래 채팅 한꺼번에 숨김·방장 그룹 삭제도 분류
    expect(adminRoomAuditKind("chat_message.hide.bulk")).toBe("message_hide");
    expect(adminRoomAuditKind("chat_message.unhide.bulk")).toBe("message_unhide");
    expect(adminRoomAuditKind("community_messenger.group_deleted")).toBe("delete_room");
  });
  it("조회 조건 = 방 대상 + 신고 + 메시지 + 참여자 제한 4갈래, 잘못된 id 는 뺀다", () => {
    const f = adminRoomAuditOrFilter({ roomId: ROOM, reportIds: ["bad-id", U1], messageIds: [], memberIds: [U1] })!;
    expect(f).toContain(`and(target_type.eq.community_messenger_room,target_id.eq.${ROOM})`);
    expect(f).toContain(`and(target_type.eq.community_messenger_report,target_id.in.(${U1}))`);
    expect(f).not.toContain("bad-id");
    expect(f).not.toContain("community_messenger_message");
    expect(f).toContain(`and(target_type.eq.member,target_id.in.(${U1}),action.in.(chat_member.chat_ban,chat_member.chat_ban_lift))`);
    expect(adminRoomAuditOrFilter({ roomId: "x", reportIds: [], messageIds: [], memberIds: [] })).toBeNull();
  });
  it("상세 화면은 새 기록(actionAudits)을 그리고, 옛 열람 전용 조회는 없다", () => {
    const page = read("components/admin/community-messenger/AdminCommunityMessengerDetailPage.tsx");
    expect(page).toContain("detail.actionAudits");
    expect(page).not.toContain("ghostAudits");
    expect(read("lib/community-messenger/group/group-room-ghost-service.ts")).not.toContain("listGhostAuditsForRoom");
  });
});

describe("A4·A5 채팅 이용 제한 선택지", () => {
  it("chats 권한 규칙 = 서버 requireChatAdmin 과 같음 (권한 없음·정지 운영자 숨김, 최고관리자 통과)", () => {
    const req = { kind: "permission", key: "chats" } as const;
    expect(actorMeetsAdminRouteRequirement(req, { role: "admin", permissions: ["chats"] })).toBe(true);
    expect(actorMeetsAdminRouteRequirement(req, { role: "admin", permissions: ["products"] })).toBe(false);
    expect(actorMeetsAdminRouteRequirement(req, { role: "admin", permissions: ["chats"], accountSuspended: true })).toBe(false);
    expect(actorMeetsAdminRouteRequirement(req, { role: "super_admin", permissions: [] })).toBe(true);
  });
  it("배달 주문 방 신고는 제한 선택지 없음 — 신고 시트가 방 종류를 본다", () => {
    expect(chatBanAppliesToRoom({ chatDomain: "store_order", hasStoreOrderLink: false })).toBe(false);
    const sheet = read("components/admin/chats/AdminChatSheets.tsx");
    expect(sheet).toMatch(/const canBan =\s*canChatBan &&\s*report\.source === "messenger" &&/);
    expect(sheet).toContain("chatBanAppliesToRoom({ chatDomain: report.cmRoomDomain ?? null, hasStoreOrderLink: false })");
    expect(read("lib/admin-chat-reports/list-chat-report-queue.ts")).toContain("row.roomDomain = d");
  });
  it("방 상세 제한 버튼도 권한 + 제한 적용 규칙 단일 원본", () => {
    const page = read("components/admin/community-messenger/AdminCommunityMessengerDetailPage.tsx");
    expect(page).toContain("const banAllowed = canChatBan && chatBanAppliesToRoom({ chatDomain, hasStoreOrderLink: false });");
    expect(page).not.toContain('const banAllowed = chatDomain !== "store_order"');
  });
});

describe("재감사 반영", () => {
  it("기록 조회 주소 길이 상한 — 신고 50·메시지 60(신고된 메시지 포함)·현재 참여자 50", () => {
    const svc = read("lib/admin-community-messenger/service.ts");
    expect(svc).toContain("reportIds: reports.slice(0, 50).map((r) => r.id)");
    expect(svc).toContain("...reports.map((r) => t(r.message_id)).filter(Boolean)");
    expect(svc).toMatch(/memberIds: participants\s*\.filter\(\(p\) => !p\.left_at\)\s*\.slice\(0, 50\)/);
  });
  it("제한 표시는 가장 긴 제한(영구 먼저) 기준, 친구 요청 거절도 참여자 줄에", () => {
    const svc = read("lib/admin-community-messenger/service.ts");
    expect(svc).toContain('.order("end_at", { ascending: false, nullsFirst: true })');
    expect(svc).toContain('.from("community_friend_requests")');
    expect(read("components/admin/community-messenger/AdminCommunityMessengerDetailPage.tsx")).toContain("p.rejectedByPeer");
  });
  it("삭제된 방 신고 처리의 방 정지 실패는 처리 전체 실패(409 room_deleted)로 — 4단계 DB 함수가 전부 되돌림", () => {
    const src = read("lib/admin-community-messenger/admin-chat-moderation-cas.ts");
    expect(src).toContain('sb.rpc("admin_cm_report_settle"');
    expect(src).toContain('err === "stale_state" || err === "room_deleted"');
  });
});

describe("A7 검색어", () => {
  it(".or() 문법을 깨는 글자는 한 글자 와일드카드로", () => {
    expect(adminOrIlikeTerm("a,b(c)")).toBe("a_b_c_");
    expect(adminOrIlikeTerm('x"y\\z:w%v*u')).toBe("x_y_z_w_v_u");
    expect(adminOrIlikeTerm("김봉기")).toBe("김봉기");
  });
  it("방·통화·제한 목록 검색이 모두 정리된 검색어를 쓴다", () => {
    expect(read("lib/admin-community-messenger/list-admin-rooms-paged.ts")).toContain("title.ilike.*${qTerm}*");
    expect(read("lib/admin-community-messenger/list-admin-call-sessions.ts")).toContain("adminOrIlikeTerm(q)");
    expect(read("app/api/admin/chat/restrictions/route.ts")).toContain("adminOrIlikeTerm(q)");
  });
});

describe("A13 오류 문구", () => {
  it("서버 오류 코드마다 ko·en 문구가 있다", () => {
    const codes = [
      "not_group_room",
      "room_deleted",
      "report_has_no_message",
      "report_has_no_room",
      "sanctions_not_allowed",
      "invalid_sanctions",
      "invalid_period",
      "invalid_source_report",
      "bad_target",
      "kick_failed",
      "messenger_migration_required",
      "save_failed",
      "restriction_not_found",
    ];
    for (const c of codes) {
      const key = TELRING_ADMIN_ERROR_MESSAGE_KEYS[c];
      expect(key, c).toBeTruthy();
      expect(translate("ko", key)).not.toBe(key);
      expect(translate("en", key)).not.toBe(key);
    }
  });
  it("DB 오류 원문을 화면에 내보내지 않는다", () => {
    for (const p of [
      "lib/admin-community-messenger/admin-room-manage.ts",
      "lib/admin-community-messenger/admin-chat-ban.ts",
      "lib/admin-community-messenger/admin-chat-moderation-cas.ts",
    ]) {
      expect(read(p), p).not.toMatch(/error: (error|readErr)\??\.message/);
    }
  });
});

describe("A2·A14·A17·A18 기타", () => {
  it("A2 주문 종료 상태 단일 원본", () => {
    expect(read("lib/admin-community-messenger/admin-room-send-state.ts")).toContain("STORE_ORDER_CHAT_CLOSED_STATUSES");
    expect(read("lib/community-messenger/server/assert-messenger-room-send-allowed.ts")).toContain(
      'from "@/lib/community-messenger/store-order-chat-closed-statuses"'
    );
  });
  it("A14 원 신고 보기 = 그 신고가 있는 방 상세", () => {
    expect(read("components/admin/chats/AdminChatRestrictionsPage.tsx")).toContain("adminChatRoomDetailHref(row.sourceReportRoomId, null)");
  });
  it("A17 제한 시트 기간 줄은 확인 단계에서만", () => {
    expect(read("components/admin/chats/AdminChatBanSheets.tsx")).toContain("confirmOnly: true");
    expect(read("components/admin/chats/AdminChatActionSheet.tsx")).toContain("rows.filter((row) => step === 2 || !row.confirmOnly)");
  });
  it("A18 신고 결과 라디오는 id·htmlFor 로 이름 연결", () => {
    const sheet = read("components/admin/chats/AdminChatSheets.tsx");
    expect(sheet).toContain("htmlFor={`${radioIdBase}-${a}`}");
    expect(sheet).toContain("id={`${radioIdBase}-${a}`}");
  });
  it("A16·C9 문구 — 계정 정지만 회원 상세, 모임 방 「정지」", () => {
    expect(translate("ko", "admin_chat_s5_member_sanction_link")).toBe("계정 정지는 회원 상세에서 →");
    expect(translate("ko", "admin_cm_moim_room_managed_by_moim")).not.toContain("차단");
  });
});
