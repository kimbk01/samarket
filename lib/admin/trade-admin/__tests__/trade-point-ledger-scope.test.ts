import { describe, expect, it } from "vitest";
import {
  isTradeScopedAdminManual,
  ledgerSums,
  mergeTradeLedgerPage,
  tradeAdjustIdempotencyKey,
  type TradeLedgerRow,
} from "@/lib/admin/trade-admin/trade-point-ledger-scope";

const row = (id: string, minute: number, amount = 1): TradeLedgerRow => ({
  id,
  user_id: null,
  entry_type: "spend",
  amount,
  balance_after: 0,
  related_type: "promotion_order",
  related_id: null,
  description: null,
  actor_type: null,
  created_at: new Date(Date.UTC(2026, 11, 2, 0, minute)).toISOString(),
});

/** 기준 답: 전부 합쳐 최신순 정렬 후 자르기 */
function brute(all: TradeLedgerRow[], offset: number, limit: number): string[] {
  return [...all]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(offset, offset + limit)
    .map((r) => r.id);
}

describe("재감사 v2 G-3 — 마켓 지급·회수 멱등 키", () => {
  it("앞에 trade: 를 붙이고, 이미 있으면 그대로, 빈 값은 빈 값", () => {
    expect(tradeAdjustIdempotencyKey("abc-123-uuid")).toBe("trade:abc-123-uuid");
    expect(tradeAdjustIdempotencyKey("trade:abc")).toBe("trade:abc");
    expect(tradeAdjustIdempotencyKey("")).toBe("");
    expect(tradeAdjustIdempotencyKey(undefined)).toBe("");
  });

  it("마켓 줄 판정 = related_id 가 trade: 로 시작", () => {
    expect(isTradeScopedAdminManual("trade:x")).toBe(true);
    expect(isTradeScopedAdminManual("admin_point:x")).toBe(false);
    expect(isTradeScopedAdminManual(null)).toBe(false);
  });
});

describe("재감사 v2 G-3 — 전체 페이지 병합(RPC 구간 + 마켓 지급 줄)", () => {
  // R: 분 = 100,98,...,2 (50건) · M: 분 = 99, 51, 1 (3건)
  const R = Array.from({ length: 50 }, (_, i) => row(`r${i}`, 100 - i * 2));
  const M = [row("m99", 99), row("m51", 51), row("m1", 1)];
  const all = [...R, ...M];

  for (const [offset, limit] of [
    [0, 20],
    [20, 20],
    [40, 20],
    [0, 100],
    [3, 5],
    [50, 20],
    [60, 20],
  ] as const) {
    it(`offset ${offset} · limit ${limit} = 전체 정렬 결과와 같다`, () => {
      const windowStart = Math.max(0, offset - M.length);
      const window = R.slice(windowStart, offset + limit);
      const got = mergeTradeLedgerPage({ window, windowStart, manual: M, offset, limit }).map((r) => r.id);
      expect(got).toEqual(brute(all, offset, limit));
    });
  }

  it("마켓 지급 줄이 없으면 RPC 구간 그대로", () => {
    const got = mergeTradeLedgerPage({ window: R.slice(20, 40), windowStart: 20, manual: [], offset: 20, limit: 20 });
    expect(got.map((r) => r.id)).toEqual(R.slice(20, 40).map((r) => r.id));
  });

  it("합계 = 들어온·나간 따로", () => {
    expect(ledgerSums([row("a", 1, 100), row("b", 2, -30)])).toEqual({ count: 2, amountIn: 100, amountOut: -30 });
  });
});
