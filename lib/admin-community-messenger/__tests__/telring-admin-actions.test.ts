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

/** DB 함수 흉내 (최종 감사 4단계 — 마이그레이션 20271203010000 과 같은 규칙, 실패 시 전부 되돌림) */
function fakeRpc(name: string, a: Record<string, unknown>): { data: unknown; error: { message: string } | null } {
  const snapshot = JSON.parse(JSON.stringify(tables)) as typeof tables;
  const rollback = () => {
    tables = snapshot;
  };
  const applyBan = (userId: string, endAt: unknown, reason: unknown, actor: unknown, srcId: unknown, srcKind: unknown) => {
    if (!(tables.profiles ?? []).some((p) => p.id === userId)) return { ok: false, error: "member_not_found" };
    const active = (tables.sanctions ?? []).some(
      (x) =>
        x.user_id === userId &&
        x.sanction_type === "chat_ban" &&
        x.scope === "platform" &&
        x.revoked_at == null &&
        (x.end_at == null || Date.parse(String(x.end_at)) > Date.now())
    );
    if (active) return { ok: false, error: "already_restricted" };
    const row = {
      user_id: userId, sanction_type: "chat_ban", scope: "platform", end_at: endAt, reason, created_by: actor,
      source_report_id: srcId ?? null, source_report_kind: srcKind ?? null,
    };
    inserts.push({ table: "sanctions", row });
    const id = `ban-${inserts.length}`;
    (tables.sanctions ??= []).push({ id, ...row, revoked_at: null });
    return { ok: true, id };
  };
  try {
    if (name === "admin_apply_chat_ban") {
      return { data: applyBan(String(a.p_user_id), a.p_end_at, a.p_reason, a.p_actor_id, a.p_source_report_id, a.p_source_report_kind), error: null };
    }
    if (name === "admin_cm_report_settle") {
      const rep = tables.community_messenger_reports.find((r) => r.id === a.p_report_id);
      if (!rep) return { data: { ok: false, error: "report_not_found" }, error: null };
      if (rep.status !== a.p_expected_status) return { data: { ok: false, error: "stale_state" }, error: null };
      const before = { ...rep };
      Object.assign(rep, { status: a.p_next_status, admin_note: a.p_reason, assigned_admin_id: a.p_admin_id });
      let hidden = false;
      let blocked = false;
      let banId: string | null = null;
      const fail = (e: string) => {
        rollback();
        return { data: { ok: false, error: e }, error: null };
      };
      if (a.p_hide_message) {
        const m = tables.community_messenger_messages.find((x) => x.id === rep.message_id && x.room_id === rep.room_id);
        if (!m) return fail("message_not_found");
        if (m.is_hidden_by_admin === false) {
          m.is_hidden_by_admin = true;
          hidden = true;
        }
      }
      if (a.p_block_room) {
        const room = tables.community_messenger_rooms.find((x) => x.id === rep.room_id);
        if (!room) return fail("room_not_found");
        if (room.deleted_at) return fail("room_deleted");
        if (room.owner_domain === "moim") return fail("moim_room_managed_by_moim");
        if (room.room_status !== "blocked") {
          room.room_status = "blocked";
          blocked = true;
        }
      }
      if (a.p_ban_user_id) {
        const b = applyBan(String(a.p_ban_user_id), a.p_ban_end_at, a.p_reason, a.p_admin_id, a.p_report_id, "messenger");
        if (b.ok) banId = b.id as string;
        else if (b.error !== "already_restricted") return fail(String(b.error));
      }
      return {
        data: { ok: true, before, handled_at: "2026-12-03T00:00:00Z", message_hidden: hidden, room_blocked: blocked, room_before: null, chat_ban_id: banId },
        error: null,
      };
    }
    if (name === "admin_cm_delete_private_group") {
      const room = tables.community_messenger_rooms.find((x) => x.id === a.p_room_id);
      if (!room) return { data: { ok: false, error: "room_not_found" }, error: null };
      if (room.owner_domain === "moim") return { data: { ok: false, error: "moim_room_managed_by_moim" }, error: null };
      if (room.room_type !== "private_group") return { data: { ok: false, error: "room_delete_not_allowed" }, error: null };
      if (room.deleted_at) return { data: { ok: false, error: "stale_state" }, error: null };
      if (openReportCount > 0) return { data: { ok: false, error: "room_has_open_reports" }, error: null };
      const at = "2026-12-03T00:00:00Z";
      Object.assign(room, { deleted_at: at, deleted_by: a.p_admin_id });
      for (const l of tables.community_messenger_group_invite_links ?? []) if (l.room_id === room.id && l.revoked_at == null) l.revoked_at = at;
      return { data: { ok: true, deleted_at: at }, error: null };
    }
    if (name === "admin_cm_restore_private_group") {
      const room = tables.community_messenger_rooms.find((x) => x.id === a.p_room_id);
      if (!room) return { data: { ok: false, error: "room_not_found" }, error: null };
      if (!room.deleted_at || room.deleted_at !== a.p_expected_deleted_at) return { data: { ok: false, error: "stale_state" }, error: null };
      const at = room.deleted_at;
      Object.assign(room, { deleted_at: null, deleted_by: null });
      let links = 0;
      for (const l of tables.community_messenger_group_invite_links ?? []) {
        if (l.room_id === room.id && l.revoked_at === at) {
          l.revoked_at = null;
          links += 1;
        }
      }
      return { data: { ok: true, links_reopened: links, requests_reopened: 0 }, error: null };
    }
    return { data: null, error: { message: `unknown rpc ${name}` } };
  } catch (e) {
    rollback();
    return { data: null, error: { message: e instanceof Error ? e.message : "error" } };
  }
}

function makeSb() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => fakeRpc(name, args),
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
    community_messenger_group_invite_links: [
      { id: "link-old", room_id: "g1", revoked_at: "2026-01-01T00:00:00Z" },
      { id: "link-live", room_id: "g1", revoked_at: null },
    ],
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
    // 최종 감사 A10: 삭제 = 초대 링크 닫기 (앱 방장 삭제와 같음)
    const links = tables.community_messenger_group_invite_links;
    expect(links.find((l) => l.id === "link-live")?.revoked_at).toBe(g1.deleted_at);
    const back = await runAdminRoomDeleteToggle(sb as never, req, { roomId: "g1", adminUserId: "admin", reason: "복구", restore: true });
    expect(back).toEqual({ ok: true });
    expect(g1.deleted_at).toBeNull();
    // 복구 = 삭제 때 닫은 링크만 다시 열고, 그 전에 닫힌 링크는 그대로
    expect(links.find((l) => l.id === "link-live")?.revoked_at).toBeNull();
    expect(links.find((l) => l.id === "link-old")?.revoked_at).toBe("2026-01-01T00:00:00Z");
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
