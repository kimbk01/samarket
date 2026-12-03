/**
 * 탭 사이 중계·행 상태 비교 — 감사 SD10·SD12·SD13.
 * 운영 DB 확인(2026-12-03): 신고·매장 표 REPLICA IDENTITY DEFAULT → 실시간 UPDATE 이전 행엔 id 만.
 * 기존 `shouldRefreshAdminOpsQueue` 를 그대로 쓰면 처리 완료(대기→끝남)를 숫자에 반영하지 못해서, 탭이 본 마지막 상태로 비교한다.
 */
import { describe, expect, it } from "vitest";
import { createOpsStatusTracker, openAdminOpsRelay, opsRowStatus } from "@/lib/admin/sound/admin-ops-realtime-relay";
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
    expect(resolved).toEqual({ kind: "changed", previous: "pending", reopenSeq: 1 });
    const reopened = t.update("reports:r1", "pending");
    expect(reopened).toEqual({ kind: "changed", previous: "resolved", reopenSeq: 2 });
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
