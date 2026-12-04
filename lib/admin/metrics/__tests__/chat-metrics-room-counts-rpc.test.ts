/**
 * 재감사 v2 §5-5 — /admin/messenger 페이지: 방 상태 칸마다 count(유형 4 × 상태 3 + 90일 미사용 4 + 유형별 전체 4 + 삭제 그룹 1 = 21회)
 * → DB 함수 `admin_messenger_room_counts` 1회.
 * - 기대값 = 고치기 전 코드가 아래 픽스처에서 낸 값(지표 값 + 상태 표 전체 열).
 * - DB 함수 본문이 같은 값을 내는지는 로컬 Postgres 대조(마이그레이션 머리말).
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase, type MemRow } from "@/lib/admin/__tests__/helpers/postgrest-memory-fake";

vi.mock("server-only", () => ({}));

const NOW = new Date("2026-12-04T10:00:00.000Z");

const R = (n: number, over: Partial<MemRow>): MemRow => ({
  id: `r${n}`,
  chat_domain: "general_direct",
  room_status: "active",
  deleted_at: null,
  last_message_at: "2026-12-03T00:00:00.000Z",
  ...over,
});

export const ROOM_FIXTURE: MemRow[] = [
  R(1, {}),
  R(2, { last_message_at: "2026-11-01T00:00:00.000Z" }),
  R(3, { last_message_at: "2026-07-01T00:00:00.000Z" }),
  R(4, { room_status: "archived", last_message_at: "2026-06-01T00:00:00.000Z" }),
  R(5, { room_status: "blocked" }),
  R(6, { chat_domain: "group" }),
  R(7, { chat_domain: "group", deleted_at: "2026-11-30T00:00:00.000Z" }),
  R(8, { chat_domain: "group", deleted_at: "2026-11-30T00:00:00.000Z", last_message_at: "2026-01-01T00:00:00.000Z" }),
  R(9, { chat_domain: "trade", room_status: "archived" }),
  R(10, { chat_domain: "trade", last_message_at: null }),
  R(11, { chat_domain: "store_order", room_status: "blocked", last_message_at: "2026-05-01T00:00:00.000Z" }),
  R(12, { chat_domain: "store_order", last_message_at: "2026-11-28T00:00:00.000Z" }),
];

/** 고치기 전 코드가 낸 값 (방 칸만) */
const EXPECTED_ROOM_VALUES: Record<string, number> = {
  "chat.rooms.general_direct.active_7d": 1,
  "chat.rooms.general_direct.archived": 1,
  "chat.rooms.general_direct.blocked": 1,
  "chat.rooms.group.active_7d": 1,
  "chat.rooms.group.archived": 0,
  "chat.rooms.group.blocked": 0,
  "chat.rooms.trade.active_7d": 0,
  "chat.rooms.trade.archived": 1,
  "chat.rooms.trade.blocked": 0,
  "chat.rooms.store_order.active_7d": 1,
  "chat.rooms.store_order.archived": 0,
  "chat.rooms.store_order.blocked": 1,
  "chat.rooms_idle_90d.general_direct": 2,
  "chat.rooms_idle_90d.group": 0,
  "chat.rooms_idle_90d.trade": 0,
  "chat.rooms_idle_90d.store_order": 1,
};

/** DB 함수의 참조 정의 = 예전 PostgREST 거름 (메모리 표에 그대로) */
async function referenceRoomCounts(args: Record<string, unknown>) {
  const activeFrom = String(args.p_active_from);
  const idle = String(args.p_idle_cutoff);
  const out: Record<string, Record<string, number>> = {};
  const live = ROOM_FIXTURE.filter((r) => r.deleted_at == null);
  for (const d of ["general_direct", "group", "trade", "store_order"]) {
    const rows = live.filter((r) => r.chat_domain === d);
    out[d] = {
      active_7d: rows.filter((r) => r.room_status === "active" && r.last_message_at != null && String(r.last_message_at) >= activeFrom).length,
      archived: rows.filter((r) => r.room_status === "archived").length,
      blocked: rows.filter((r) => r.room_status === "blocked").length,
      idle_90d: rows.filter((r) => r.last_message_at != null && String(r.last_message_at) < idle).length,
      total: rows.length,
      deleted: ROOM_FIXTURE.filter((r) => r.chat_domain === d && r.deleted_at != null).length,
    };
  }
  return out;
}

function mem() {
  return makeMemorySupabase({
    tables: { community_messenger_rooms: ROOM_FIXTURE },
    rpc: { admin_messenger_room_counts: async (a) => ({ data: await referenceRoomCounts(a), error: null }) },
  });
}

describe("채팅 지표 방 칸 — DB 함수 1회 (§5-5)", () => {
  it("방 칸 값이 고치기 전과 같고, 방 표 count 0회 · RPC 1회", async () => {
    const m = mem();
    const { loadChatMetrics } = await import("@/lib/admin/metrics/load-chat-metrics");
    const snap = await loadChatMetrics(m.sb as never, NOW, { only: Object.keys(EXPECTED_ROOM_VALUES) as never });
    const got = Object.fromEntries([...snap.values].map(([k, v]) => [k, v.value]));
    expect(got).toEqual(EXPECTED_ROOM_VALUES);
    expect(m.calls.filter((c) => c.kind === "from" && c.name === "community_messenger_rooms")).toHaveLength(0);
    expect(m.calls.filter((c) => c.kind === "rpc" && c.name === "admin_messenger_room_counts")).toHaveLength(1);
    expect(snap.roomCounts?.group).toMatchObject({ total: 1, deleted: 2 });
    expect(snap.roomCounts?.general_direct.total).toBe(5);
  });

  it("RPC 실패 = 방 칸 전부 「확인 불가」(null)", async () => {
    const m = makeMemorySupabase({ tables: {}, rpc: {} });
    const { loadChatMetrics } = await import("@/lib/admin/metrics/load-chat-metrics");
    const snap = await loadChatMetrics(m.sb as never, NOW, { only: ["chat.rooms.group.active_7d"] as never });
    expect(snap.values.get("chat.rooms.group.active_7d" as never)?.value).toBeNull();
    expect(snap.roomCounts).toBeNull();
  });
});

/** 로컬 Postgres 대조용 (DUMP_ROOM_COUNT_PROOF=<경로> 일 때만) */
it.runIf(process.env.DUMP_ROOM_COUNT_PROOF)("proof dump", async () => {
  const { writeFileSync } = await import("node:fs");
  const { chatActiveWindowFromIso, chatIdleCutoffIso } = await import("@/lib/admin/metrics/chat-metrics");
  const args = { p_active_from: chatActiveWindowFromIso(NOW), p_idle_cutoff: chatIdleCutoffIso(NOW) };
  writeFileSync(String(process.env.DUMP_ROOM_COUNT_PROOF), JSON.stringify({ rows: ROOM_FIXTURE, args, expected: EXPECTED_ROOM_VALUES }));
});
