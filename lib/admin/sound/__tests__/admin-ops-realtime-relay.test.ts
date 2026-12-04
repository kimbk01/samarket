/**
 * 탭 사이 중계·행 상태 비교 — 감사 SD10·SD12·SD13.
 * 운영 DB 확인(2026-12-03): 신고·매장 표 REPLICA IDENTITY DEFAULT → 실시간 UPDATE 이전 행엔 id 만.
 * 기존 `shouldRefreshAdminOpsQueue` 를 그대로 쓰면 처리 완료(대기→끝남)를 숫자에 반영하지 못해서, 탭이 본 마지막 상태로 비교한다.
 */
import { describe, expect, it } from "vitest";
import {
  createOpsReopenDetector,
  createOpsStatusTracker,
  createRealtimeEventDedupe,
  openAdminOpsRelay,
  opsRowStatus,
  realtimeEventDedupeKey,
  sharedOpsStatusTracker,
  __resetSharedOpsStatusTrackerForTests,
} from "@/lib/admin/sound/admin-ops-realtime-relay";
import { adminOpsQueueCategoryKeysForTable } from "@/lib/admin/sound/admin-ops-sound-permission";
import { shouldPlayAdminOpsSound, shouldRefreshAdminOpsQueue } from "@/lib/admin/admin-ops-sound-decision";

function bus() {
  const chans: Array<{ ls: Set<(e: MessageEvent) => void> }> = [];
  return (_name: string) => {
    const me = { ls: new Set<(e: MessageEvent) => void>() };
    chans.push(me);
    return {
      postMessage: (data: unknown) => chans.filter((c) => c !== me).forEach((c) => c.ls.forEach((l) => l({ data } as MessageEvent))),
      addEventListener: (_t: string, l: (e: MessageEvent) => void) => me.ls.add(l),
      removeEventListener: (_t: string, l: (e: MessageEvent) => void) => me.ls.delete(l),
      close: () => {},
    } as unknown as BroadcastChannel;
  };
}

describe("admin ops relay", () => {
  it("SD13 — 담당 탭이 받은 신호를 다른 탭이 같은 키로 받는다", () => {
    const b = bus();
    const leader = openAdminOpsRelay(b);
    const follower = openAdminOpsRelay(b);
    const got: Array<{ key: string; payload: unknown }> = [];
    const off = follower.listen((m) => got.push({ key: m.key, payload: m.payload }));
    leader.post("reports:INSERT", { eventType: "INSERT", new: { id: "r1" } }, true);
    expect(got).toEqual([{ key: "reports:INSERT", payload: { eventType: "INSERT", new: { id: "r1" } } }]);
    off();
    leader.post("reports:INSERT", {}, true);
    expect(got).toHaveLength(1);
  });

  it("재감사 B — 보낸 탭이 담당이었는지 함께 넘긴다", () => {
    const b = bus();
    const sender = openAdminOpsRelay(b);
    const receiver = openAdminOpsRelay(b);
    const flags: boolean[] = [];
    receiver.listen((m) => flags.push(m.senderLeader));
    sender.post("reports:INSERT", {}, false);
    sender.post("reports:INSERT", {}, true);
    expect(flags).toEqual([false, true]);
  });

  it("BroadcastChannel 이 없으면 아무것도 하지 않는다", () => {
    const r = openAdminOpsRelay(() => null);
    expect(() => r.post("k", {}, true)).not.toThrow();
    expect(r.listen(() => {})).toBeTypeOf("function");
  });
});

describe("ops status tracker", () => {
  it("이전 행이 id 만 오면 기존 판정은 처리 완료를 숫자에 반영하지 못한다 (설계를 바꾼 이유)", () => {
    expect(
      shouldRefreshAdminOpsQueue({ eventType: "UPDATE", sourceTable: "reports", oldRow: { id: "r1" }, newRow: { id: "r1", status: "resolved" } })
    ).toBe(false);
  });

  it("SD12 — 처음 보는 행은 다시 읽고, 상태 그대로면 다시 읽지 않는다", () => {
    const t = createOpsStatusTracker();
    expect(t.update("stores:s1", "approved").kind).toBe("first_seen");
    expect(t.update("stores:s1", "approved").kind).toBe("unchanged");
  });

  it("SD10 — 끝남 → 대기로 바뀌면 이전 상태를 알려 주고 다시 대기 판정이 소리를 낸다", () => {
    const t = createOpsStatusTracker();
    t.seen("reports:r1", "pending");
    const resolved = t.update("reports:r1", "resolved");
    expect(resolved).toEqual({ kind: "changed", previous: "pending", reopenKey: "s1" });
    const reopened = t.update("reports:r1", "pending");
    expect(reopened).toEqual({ kind: "changed", previous: "resolved", reopenKey: "s2" });
    const prev = reopened.kind === "changed" ? reopened.previous : "";
    expect(
      shouldPlayAdminOpsSound({ eventType: "UPDATE", sourceTable: "reports", oldRow: { status: prev }, newRow: { status: "pending" } })
    ).toBe(true);
    /** 대기 → 끝남은 소리 없음 */
    expect(
      shouldPlayAdminOpsSound({ eventType: "UPDATE", sourceTable: "reports", oldRow: { status: "pending" }, newRow: { status: "resolved" } })
    ).toBe(false);
  });

  it("매장은 approval_status, 신고는 status", () => {
    expect(opsRowStatus({ approval_status: "pending" })).toBe("pending");
    expect(opsRowStatus({ status: "reviewing" })).toBe("reviewing");
    expect(opsRowStatus(null)).toBe("");
  });
});

describe("재감사 v2 §6-2 — 다시 대기 식별값·기억 유지", () => {
  it("updated_at 이 있으면 그 값으로 식별(같은 변경 = 같은 키)", () => {
    const t = createOpsStatusTracker();
    t.seen("stores:s1", "approved");
    const c = t.update("stores:s1", "pending", "2026-12-04T10:00:00Z");
    expect(c).toEqual({ kind: "changed", previous: "approved", reopenKey: "u2026-12-04T10:00:00Z" });
  });

  it("탭 단위 한 벌 — 구독을 다시 붙여도(효과 재실행) 기억이 이어져 두 번째 다시 대기도 「바뀜」·새 키", () => {
    __resetSharedOpsStatusTrackerForTests();
    const first = sharedOpsStatusTracker();
    first.seen("reports:r1", "pending");
    first.update("reports:r1", "resolved");
    const k1 = first.update("reports:r1", "pending");
    const again = sharedOpsStatusTracker();
    expect(again).toBe(first);
    again.update("reports:r1", "resolved");
    const k2 = again.update("reports:r1", "pending");
    expect(k1.kind).toBe("changed");
    expect(k2.kind).toBe("changed");
    if (k1.kind === "changed" && k2.kind === "changed") expect(k2.reopenKey).not.toBe(k1.reopenKey);
  });

  it("기억은 2,000개 상한 — 가장 오래 안 본 행부터 잊는다", () => {
    const t = createOpsStatusTracker();
    for (let i = 0; i < 2_100; i++) t.seen(`reports:${i}`, "pending");
    expect(t.size()).toBe(2_000);
    expect(t.update("reports:0", "pending").kind).toBe("first_seen");
    expect(t.update("reports:2099", "pending").kind).toBe("unchanged");
  });
});

describe("재감사 v2 §6-1 — 처음 보는 행의 다시 대기는 종 숫자로 판정", () => {
  const cats = (n: number) => adminOpsQueueCategoryKeysForTable("stores").map((key) => ({ key, count: n }));

  it("후보 뒤에 시작한 종 조회에서 그 표 대기 수가 늘었으면 다시 대기", () => {
    const d = createOpsReopenDetector<{ id: string }>({ tableCategories: adminOpsQueueCategoryKeysForTable });
    d.observe(cats(2), 0, 0);
    expect(d.register({ table: "stores", rowId: "s1", reopenKey: "u1", row: { id: "s1" } }, 100)).toBe(true);
    /** 후보보다 먼저 시작한 조회는 판정하지 않음 */
    expect(d.observe(cats(3), 50, 200)).toEqual([]);
    expect(d.observe(cats(3), 150, 300)).toEqual([{ table: "stores", rowId: "s1", reopenKey: "u1", row: { id: "s1" } }]);
    expect(d.pendingCount()).toBe(0);
  });

  it("대기 수가 그대로면(원래 대기였던 행의 다른 칸 수정) 소리 없음", () => {
    const d = createOpsReopenDetector<null>({ tableCategories: adminOpsQueueCategoryKeysForTable });
    d.observe(cats(2), 0, 0);
    d.register({ table: "stores", rowId: "s1", reopenKey: "u1", row: null }, 100);
    expect(d.observe(cats(2), 150, 300)).toEqual([]);
  });

  it("그 사이 새 INSERT 로 늘어난 몫은 빼고 판정", () => {
    const d = createOpsReopenDetector<null>({ tableCategories: adminOpsQueueCategoryKeysForTable });
    d.observe(cats(2), 0, 0);
    d.register({ table: "stores", rowId: "s1", reopenKey: "u1", row: null }, 100);
    d.noteInsert("stores");
    expect(d.observe(cats(3), 150, 300)).toEqual([]);
  });

  it("첫 종 조회 전에는 후보를 받지 않는다(기준 없음)", () => {
    const d = createOpsReopenDetector<null>({ tableCategories: adminOpsQueueCategoryKeysForTable });
    expect(d.register({ table: "stores", rowId: "s1", reopenKey: "u1", row: null }, 0)).toBe(false);
  });

  it("신고(reports)는 레지스트리상 칸 2개(거래글·회원)의 합으로 본다", () => {
    expect(adminOpsQueueCategoryKeysForTable("reports").sort()).toEqual(["reports", "trade_user_reports"]);
  });
});

describe("재감사 v2 §6-6·§6-5 — 같은 변경 2번 처리 방지", () => {
  it("INSERT 는 표·행 id, UPDATE 는 commit_timestamp 까지", () => {
    expect(realtimeEventDedupeKey("reports:INSERT", { eventType: "INSERT", new: { id: "r1" } })).toBe("reports:INSERT:r1");
    expect(realtimeEventDedupeKey("reports:UPDATE", { eventType: "UPDATE", new: { id: "r1" }, commit_timestamp: "t1" })).toBe(
      "reports:UPDATE:r1:t1"
    );
    expect(realtimeEventDedupeKey("reports:UPDATE", { eventType: "UPDATE", new: { id: "r1" } })).toBeNull();
    const d = createRealtimeEventDedupe(2);
    expect(d.first("a")).toBe(true);
    expect(d.first("a")).toBe(false);
    expect(d.first(null)).toBe(true);
    expect(d.first(null)).toBe(true);
    d.first("b");
    d.first("c");
    expect(d.first("a")).toBe(true);
  });
});
