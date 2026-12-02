/**
 * 재감사 v2 U-1·U-2 — 판매자·구매자 상세 거래 탭 데이터 (가짜 DB로 실제 loadMemberTradeTab 실행).
 */
import { describe, expect, it } from "vitest";
import { loadMemberTradeTab } from "@/lib/admin-users/member-trade-tab";

type Call = { table: string; filters: Array<[string, string, unknown]>; head: boolean };
const UID = "11111111-1111-4111-8111-111111111111";

function makeSb(rows: (c: Call) => { data?: unknown; count?: number }) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, filters: [], head: false };
    const b: Record<string, unknown> = {};
    const f = (kind: string) => (c: string, v: unknown) => {
      call.filters.push([kind, c, v]);
      return b;
    };
    Object.assign(b, {
      select: (_c: string, o?: { head?: boolean }) => {
        call.head = o?.head === true;
        return b;
      },
      eq: f("eq"),
      in: f("in"),
      or: (v: string) => {
        call.filters.push(["or", "", v]);
        return b;
      },
      order: () => b,
      limit: () => b,
      range: () => b,
      then: (ok: (v: unknown) => unknown) => {
        calls.push(call);
        const r = rows(call);
        return Promise.resolve({ data: r.data ?? [], count: r.count ?? 0, error: null }).then(ok);
      },
    });
    return b;
  };
  return { sb: { from } as never, calls };
}

const has = (c: Call, kind: string, col: string, v: unknown) => c.filters.some(([k, cc, vv]) => k === kind && cc === col && vv === v);

describe("재감사 v2 U-1 — 판매글 노출 기준 숫자", () => {
  it("앱 노출 = visible+none · 관리자 숨김 = admin_hidden · 판매글 행에 노출 칸", async () => {
    const { sb } = makeSb((c) => {
      if (c.table === "posts" && c.head && has(c, "eq", "moderation_state", "visible") && has(c, "eq", "owner_state", "none")) return { count: 0 };
      if (c.table === "posts" && c.head && has(c, "eq", "moderation_state", "admin_hidden")) return { count: 15 };
      if (c.table === "posts" && c.head && !c.filters.some(([, col]) => col !== "user_id")) return { count: 15 };
      if (c.table === "posts" && !c.head)
        return {
          data: [{ id: "p1", title: "Bed", status: "active", seller_listing_state: "inquiry", moderation_state: "admin_hidden", owner_state: "none", price: null, created_at: "2026-06-09T00:00:00Z" }],
        };
      return { count: 0 };
    });
    const r = await loadMemberTradeTab(sb, UID, { section: "listings", page: 1, pageSize: 20, from: 0, to: 19 });
    expect(r.summary?.listings).toEqual({ ok: true, value: 15 });
    expect(r.summary?.visibleListings).toEqual({ ok: true, value: 0 });
    expect(r.summary?.adminHiddenListings).toEqual({ ok: true, value: 15 });
    expect(r.listings[0]).toMatchObject({ moderationState: "admin_hidden", ownerState: "none", price: null });
  });
});

describe("재감사 v2 U-2 — 구매 완료 · 후기 구역", () => {
  it("구매 완료 = 거래(product_chats) 확정·후기 완료 (최종 감사 D7 — 분쟁 제외) · 판매자 이름 · 이 거래에 쓴 후기 연결", async () => {
    const completed = (c: Call) =>
      c.filters.some(([k, col, v]) => k === "in" && col === "trade_flow_status" && JSON.stringify(v) === JSON.stringify(["buyer_confirmed", "review_completed"]));
    const { sb, calls } = makeSb((c) => {
      if (c.table === "product_chats" && c.head && has(c, "eq", "buyer_id", UID) && completed(c)) return { count: 3 };
      if (c.table === "product_chats" && !c.head && has(c, "eq", "buyer_id", UID) && completed(c))
        return { data: [{ id: "pc9", post_id: "p9", seller_id: "s1", trade_flow_status: "review_completed", buyer_confirmed_at: "2026-06-08T00:00:00Z" }] };
      if (c.table === "posts" && !c.head) return { data: [{ id: "p9", title: "JBL" }] };
      if (c.table === "profiles") return { data: [{ id: "s1", nickname: "seller", username: null }] };
      if (c.table === "transaction_reviews" && !c.head) return { data: [{ id: "rv1", room_id: "pc9" }] };
      return { count: 0 };
    });
    const r = await loadMemberTradeTab(sb, UID, { section: "bought", page: 1, pageSize: 20, from: 0, to: 19 });
    expect(r.total).toEqual({ ok: true, value: 3 });
    expect(r.bought).toEqual([
      {
        id: "pc9",
        postId: "p9",
        title: "JBL",
        sellerId: "s1",
        sellerLabel: "seller",
        soldAt: "2026-06-08T00:00:00Z",
        tradeFlowStatus: "review_completed",
        reviewId: "rv1",
      },
    ]);
    expect(calls.some((c) => has(c, "eq", "sold_buyer_id", UID))).toBe(false);
    const rv = calls.find((c) => c.table === "transaction_reviews" && !c.head);
    expect(rv && has(rv, "eq", "reviewer_id", UID)).toBe(true);
  });

  it("후기 = 받은·쓴 둘 다 · 관리자 숨김·이의 표시 · 합계 = 받은 + 쓴", async () => {
    const { sb } = makeSb((c) => {
      if (c.table === "transaction_reviews" && c.head && has(c, "eq", "reviewee_id", UID)) return { count: 3 };
      if (c.table === "transaction_reviews" && c.head && has(c, "eq", "reviewer_id", UID)) return { count: 1 };
      if (c.table === "transaction_reviews" && !c.head)
        return {
          data: [
            { id: "a", product_id: "p1", reviewer_id: "x", reviewee_id: UID, public_review_type: "good", is_hidden_by_admin: true, disputed_at: null, created_at: "2026-06-02T00:00:00Z" },
            { id: "b", product_id: "p2", reviewer_id: UID, reviewee_id: "y", public_review_type: "bad", is_hidden_by_admin: false, disputed_at: "2026-06-03T00:00:00Z", created_at: "2026-06-01T00:00:00Z" },
          ],
        };
      if (c.table === "posts" && !c.head) return { data: [{ id: "p1", title: "T1" }, { id: "p2", title: "T2" }] };
      if (c.table === "profiles") return { data: [{ id: "x", nickname: "X" }, { id: "y", nickname: "Y" }] };
      return { count: 0 };
    });
    const r = await loadMemberTradeTab(sb, UID, { section: "reviews", page: 1, pageSize: 20, from: 0, to: 19 });
    expect(r.total).toEqual({ ok: true, value: 4 });
    expect(r.reviews.map((x) => [x.id, x.direction, x.counterpartLabel, x.hiddenByAdmin, x.disputed])).toEqual([
      ["a", "received", "X", true, false],
      ["b", "written", "Y", false, true],
    ]);
  });
});
