import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const loadRows = vi.fn();
vi.mock("@/lib/mypage/trade-history-load-server", () => ({
  loadPurchaseHistoryRows: (...a: unknown[]) => loadRows(...a),
}));

import { countIncomingFriendRequestsServer, countPurchaseTradingServer } from "@/lib/home/home-hero-card.server";
import { countBuyerManageTabs } from "@/lib/mypage/buyer-manage-tabs";

/** transaction_reviews 조회만 흉내 — .in 으로 받은 방 중 후기 있는 방을 돌려준다 */
function reviewsSb(reviewed: string[], seen: string[][]) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: (_c: string, ids: string[]) => {
      seen.push(ids);
      return Promise.resolve({ data: ids.filter((id) => reviewed.includes(id)).map((room_id) => ({ room_id })), error: null });
    },
  };
  return { from: (t: string) => (t === "transaction_reviews" ? chain : null) } as never;
}

describe("홈 카드 구매 거래중 = 구매 내역 「거래중」 탭과 같은 수", () => {
  beforeEach(() => loadRows.mockReset());

  it("후기 있는 방·완료·취소는 빼고, 상태 맞추기(쓰기)는 돌리지 않는다", async () => {
    const rows = [
      { id: "r1", trade_flow_status: "chatting" },
      { id: "r2", trade_flow_status: "seller_completed" },
      { id: "r3", trade_flow_status: "buyer_confirmed" },
      { id: "r4", trade_flow_status: "cancelled" },
      { id: "r5", trade_flow_status: "chatting" },
      { id: "r6", trade_flow_status: null },
    ];
    loadRows.mockResolvedValue({ rows, roomsAsBuyer: [] });
    const seen: string[][] = [];
    const n = await countPurchaseTradingServer(reviewsSb(["r5"], seen), "u1");
    expect(loadRows).toHaveBeenCalledWith(expect.anything(), "u1", { skipReconcile: true });
    // 구매 내역 화면 규칙으로 직접 센 값과 같아야 한다
    const screen = countBuyerManageTabs(
      rows.map((r) => ({ tradeFlowStatus: r.trade_flow_status ?? "chatting", status: "", soldBuyerId: null, hasBuyerReview: r.id === "r5" })),
      "u1"
    ).trading;
    expect(n).toBe(screen);
    expect(n).toBe(3);
    // 후기는 거래중 후보만 묻는다
    expect(seen.flat().sort()).toEqual(["r1", "r2", "r5", "r6"]);
  });

  it("구매 행이 없으면 후기를 묻지 않고 0", async () => {
    loadRows.mockResolvedValue({ rows: [], roomsAsBuyer: [] });
    const seen: string[][] = [];
    expect(await countPurchaseTradingServer(reviewsSb([], seen), "u1")).toBe(0);
    expect(seen).toHaveLength(0);
  });

  it("후기 조회 실패는 0 이 아니라 오류(화면 「—」)", async () => {
    loadRows.mockResolvedValue({ rows: [{ id: "r1", trade_flow_status: "chatting" }], roomsAsBuyer: [] });
    const chain = { select: () => chain, eq: () => chain, in: () => Promise.resolve({ data: null, error: { message: "boom" } }) };
    await expect(countPurchaseTradingServer({ from: () => chain } as never, "u1")).rejects.toThrow("boom");
  });
});

describe("홈 카드 친구 요청 = 받은 대기 요청 수", () => {
  it("addressee = 나 · pending 개수만", async () => {
    const calls: [string, unknown][] = [];
    const chain = {
      select: (_c: string, o: unknown) => {
        calls.push(["select", o]);
        return chain;
      },
      eq: (c: string, v: unknown) => {
        calls.push([c, v]);
        return c === "status" ? Promise.resolve({ count: 4, error: null }) : chain;
      },
    };
    const n = await countIncomingFriendRequestsServer({ from: () => chain } as never, "u1");
    expect(n).toBe(4);
    expect(calls).toEqual([
      ["select", { count: "exact", head: true }],
      ["addressee_id", "u1"],
      ["status", "pending"],
    ]);
  });
});
