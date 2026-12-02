/**
 * telRING 어드민 서버 조치 (Owner 2026-12-02 · 설계 §5·§6-4) — 실패 재현:
 * - 방 삭제는 비공개 그룹만 (1:1·거래·주문·모임 거부), 미처리 신고가 있으면 거부, 삭제/복구는 deleted_at·deleted_by 만.
 * - 방 조치(정지 등)가 운영 메모(admin_note)를 덮어쓰지 않는다 (예전: 사유로 덮어씀).
 * - 신고 「처리 완료 + 제재」 한 번에: 상태 sanctioned + 메시지 숨김 + 채팅 이용 제한(원 신고 기록).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: vi.fn(async () => {}) }));
vi.mock("@/lib/community-messenger/server/publish-messenger-room-bump", () => ({
  publishMessengerRoomBumpAfterMutation: vi.fn(async () => {}),
}));
vi.mock("@/lib/community-messenger/group/group-room-service", () => ({
  adminKickGroupMember: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/admin-community-messenger/sync-room-after-admin-hide", () => ({
  syncRoomAfterAdminMessageVisibility: vi.fn(async () => {}),
}));
vi.mock("@/lib/moim/server/moim-rpc.server", () => ({ moimAdminLogRoomAction: vi.fn(async () => ({ ok: true })) }));

import { runAdminGroupEdit, runAdminRoomDeleteToggle, runAdminRoomMemoSave } from "@/lib/admin-community-messenger/admin-room-manage";
import { runCmReportActionCas, runCmRoomActionCas } from "@/lib/admin-community-messenger/admin-chat-moderation-cas";
import { publishMessengerRoomBumpAfterMutation } from "@/lib/community-messenger/server/publish-messenger-room-bump";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let updates: Array<{ table: string; patch: Row }>;
let inserts: Array<{ table: string; row: Row }>;
let openReportCount = 0;

function makeSb() {
  return {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let op: "select" | "update" | "insert" = "select";
      let patch: Row = {};
      let head = false;
      const b: Record<string, unknown> = {};
      const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      b.select = (_c?: string, opts?: { head?: boolean }) => {
        if (opts?.head) head = true;
        return b;
      };
      b.eq = (k: string, v: unknown) => (filters.push((r) => r[k] === v), b);
      b.is = (k: string, v: unknown) => (filters.push((r) => (v === null ? r[k] == null : r[k] === v)), b);
      b.in = (k: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[k])), b);
      b.or = () => b;
      b.order = () => b;
      b.limit = () => b;
      b.not = () => b;
      b.update = (p: Row) => ((op = "update"), (patch = p), b);
      b.insert = (row: Row) => {
        op = "insert";
        inserts.push({ table, row });
        (tables[table] ??= []).push({ id: `new-${inserts.length}`, ...row });
        return b;
      };
      b.single = async () => ({ data: { id: `new-${inserts.length}` }, error: null });
      // 실제 Supabase 처럼 복사본을 돌려준다 (읽은 값이 뒤 갱신에 같이 바뀌지 않게)
      b.maybeSingle = async () => ({ data: rows()[0] ? { ...rows()[0] } : null, error: null });
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        if (op === "update") {
          const hit = rows();
          hit.forEach((r) => Object.assign(r, patch));
          updates.push({ table, patch });
          return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null }).then(res, rej);
        }
        if (head) return Promise.resolve({ data: null, error: null, count: table === "community_messenger_reports" ? openReportCount : rows().length }).then(res, rej);
        return Promise.resolve({ data: rows(), error: null }).then(res, rej);
      };
      return b;
    },
  };
}
const req = new Request("http://localhost/x");

beforeEach(() => {
  updates = [];
  inserts = [];
  openReportCount = 0;
  vi.mocked(publishMessengerRoomBumpAfterMutation).mockClear();
  tables = {
    community_messenger_rooms: [
      { id: "g1", room_type: "private_group", chat_domain: "group", owner_domain: null, deleted_at: null, room_status: "active", is_readonly: false, admin_note: "메모 원본" },
      { id: "d1", room_type: "direct", chat_domain: "general_direct", owner_domain: null, deleted_at: null, room_status: "active", is_readonly: false, admin_note: "" },
      { id: "t1", room_type: "direct", chat_domain: "trade", owner_domain: null, deleted_at: null, room_status: "active", is_readonly: false, admin_note: "" },
      { id: "o1", room_type: "direct", chat_domain: "store_order", owner_domain: null, deleted_at: null, room_status: "active", is_readonly: false, admin_note: "" },
      { id: "m1", room_type: "private_group", chat_domain: "group", owner_domain: "moim", deleted_at: null, room_status: "active", is_readonly: false, admin_note: "" },
    ],
    community_messenger_reports: [
      { id: "rep1", report_type: "message", room_id: "g1", message_id: "msg1", reported_user_id: null, status: "received" },
    ],
    community_messenger_messages: [{ id: "msg1", room_id: "g1", sender_id: "bad-user", is_hidden_by_admin: false }],
    profiles: [{ id: "bad-user" }],
    sanctions: [],
  };
});

describe("방 삭제·복구", () => {
  it("비공개 그룹 = 삭제됨 표시(deleted_at·deleted_by=관리자) + 방 갱신 신호(목록에서 빼기)", async () => {
    const sb = makeSb();
    const r = await runAdminRoomDeleteToggle(sb as never, req, { roomId: "g1", adminUserId: "admin", reason: "스팸 방", restore: false });
    expect(r).toEqual({ ok: true });
    const g1 = tables.community_messenger_rooms[0];
    expect(g1.deleted_at).toBeTruthy();
    expect(g1.deleted_by).toBe("admin");
    expect(vi.mocked(publishMessengerRoomBumpAfterMutation).mock.calls[0][0]).toMatchObject({ listAction: "remove" });
    const back = await runAdminRoomDeleteToggle(sb as never, req, { roomId: "g1", adminUserId: "admin", reason: "복구", restore: true });
    expect(back).toEqual({ ok: true });
    expect(g1.deleted_at).toBeNull();
  });
  it.each(["d1", "t1", "o1"])("%s (1:1·거래·주문) 은 삭제 거부", async (roomId) => {
    const r = await runAdminRoomDeleteToggle(makeSb() as never, req, { roomId, adminUserId: "admin", reason: "xx", restore: false });
    expect(r).toMatchObject({ ok: false, error: "room_delete_not_allowed" });
    expect(updates).toHaveLength(0);
  });
  it("모임 방은 모임 어드민에서 (422)", async () => {
    const r = await runAdminRoomDeleteToggle(makeSb() as never, req, { roomId: "m1", adminUserId: "admin", reason: "xx", restore: false });
    expect(r).toMatchObject({ ok: false, status: 422 });
  });
  it("미처리 신고가 있으면 삭제 거부 (안내 문구 400)", async () => {
    openReportCount = 1;
    const r = await runAdminRoomDeleteToggle(makeSb() as never, req, { roomId: "g1", adminUserId: "admin", reason: "xx", restore: false });
    expect(r).toMatchObject({ ok: false, error: "room_has_open_reports", status: 400 });
    expect(updates).toHaveLength(0);
  });
});

describe("운영 메모", () => {
  it("방 정지가 운영 메모를 덮어쓰지 않는다 + 방 갱신 신호", async () => {
    const r = await runCmRoomActionCas(makeSb() as never, req, { roomId: "g1", adminUserId: "admin", action: "block_room", reason: "욕설 신고" });
    expect(r).toEqual({ ok: true });
    expect(tables.community_messenger_rooms[0].room_status).toBe("blocked");
    expect(tables.community_messenger_rooms[0].admin_note).toBe("메모 원본");
    expect(publishMessengerRoomBumpAfterMutation).toHaveBeenCalled();
  });
  it("메모 저장 = admin_note 만", async () => {
    const r = await runAdminRoomMemoSave(makeSb() as never, req, {
      roomId: "g1",
      adminUserId: "admin",
      memo: "새 메모",
      memoBefore: "메모 원본",
    });
    expect(r).toEqual({ ok: true });
    expect(tables.community_messenger_rooms[0].admin_note).toBe("새 메모");
  });
  it("최종 감사 A11: 화면을 연 뒤 다른 관리자가 메모를 바꿨으면 409, 덮어쓰지 않음", async () => {
    const r = await runAdminRoomMemoSave(makeSb() as never, req, {
      roomId: "g1",
      adminUserId: "admin",
      memo: "내 메모",
      memoBefore: "예전에 본 메모",
    });
    expect(r).toEqual({ ok: false, error: "stale_state", status: 409 });
    expect(tables.community_messenger_rooms[0].admin_note).toBe("메모 원본");
  });
});

describe("최종 감사 A6·A12 — 동시 수정·삭제된 방", () => {
  it("A12: 삭제된 방에 방 정지 = 409 room_deleted (서버도 거절)", async () => {
    tables.community_messenger_rooms[0].deleted_at = "2026-12-02T00:00:00Z";
    const r = await runCmRoomActionCas(makeSb() as never, req, { roomId: "g1", adminUserId: "admin", action: "block_room", reason: "욕설 신고" });
    expect(r).toEqual({ ok: false, error: "room_deleted", status: 409 });
    expect(tables.community_messenger_rooms[0].room_status).toBe("active");
  });
  it("A6: 화면을 연 뒤 공지가 바뀌었으면 그룹 정보 수정 409, 공지 덮어쓰지 않음", async () => {
    Object.assign(tables.community_messenger_rooms[0], { title: "방", notice_text: "방장이 새로 쓴 공지", summary: "" });
    const r = await runAdminGroupEdit(makeSb() as never, req, {
      roomId: "g1",
      adminUserId: "admin",
      reason: "이름 정리",
      title: "새 이름",
      notice: "옛 공지",
      summary: "",
      before: { title: "방", notice: "옛 공지", summary: "" },
    });
    expect(r).toEqual({ ok: false, error: "stale_state", status: 409 });
    expect(tables.community_messenger_rooms[0].notice_text).toBe("방장이 새로 쓴 공지");
    expect(tables.community_messenger_rooms[0].title).toBe("방");
  });
  it("A6: 화면 값이 지금과 같으면 그룹 정보 수정 성공", async () => {
    Object.assign(tables.community_messenger_rooms[0], { title: "방", notice_text: "공지", summary: "" });
    const r = await runAdminGroupEdit(makeSb() as never, req, {
      roomId: "g1",
      adminUserId: "admin",
      reason: "이름 정리",
      title: "새 이름",
      notice: "공지",
      summary: "",
      before: { title: "방", notice: "공지", summary: "" },
    });
    expect(r).toEqual({ ok: true });
    expect(tables.community_messenger_rooms[0].title).toBe("새 이름");
  });
});

describe("신고 처리 + 제재 한 번에", () => {
  it("처리 완료 + 메시지 숨김 + 채팅 이용 제한 7일 → 상태 sanctioned, 제재에 원 신고 기록", async () => {
    const r = await runCmReportActionCas(makeSb() as never, req, {
      reportId: "rep1",
      adminUserId: "admin",
      action: "resolved",
      reason: "욕설",
      sanctions: { hideMessage: true, chatBan: { period: 7 } },
    });
    expect(r).toEqual({ ok: true });
    expect(tables.community_messenger_reports[0].status).toBe("sanctioned");
    expect(tables.community_messenger_messages[0].is_hidden_by_admin).toBe(true);
    const ban = inserts.find((i) => i.table === "sanctions")?.row;
    expect(ban).toMatchObject({
      user_id: "bad-user",
      sanction_type: "chat_ban",
      scope: "platform",
      source_report_id: "rep1",
      source_report_kind: "messenger",
    });
    expect(ban?.end_at).toBeTruthy();
  });
  it("채팅 이용 제한 저장이 실패하면 신고를 처리 전 상태로 되돌린다 (반쪽 처리 방지)", async () => {
    tables.profiles = []; // 대상 회원 없음 → 제한 저장 실패(member_not_found)
    const r = await runCmReportActionCas(makeSb() as never, req, {
      reportId: "rep1",
      adminUserId: "admin",
      action: "resolved",
      reason: "욕설",
      sanctions: { chatBan: { period: 7 } },
    });
    expect(r.ok).toBe(false);
    expect(tables.community_messenger_reports[0].status).toBe("received");
  });
  it("제재 없이 처리 완료 = resolved", async () => {
    const r = await runCmReportActionCas(makeSb() as never, req, { reportId: "rep1", adminUserId: "admin", action: "resolved", reason: "확인" });
    expect(r).toEqual({ ok: true });
    expect(tables.community_messenger_reports[0].status).toBe("resolved");
    expect(inserts.filter((i) => i.table === "sanctions")).toHaveLength(0);
  });
});
