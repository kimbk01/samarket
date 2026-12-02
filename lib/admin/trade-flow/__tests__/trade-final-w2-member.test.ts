/**
 * 어드민 마켓 최종 감사 W2 — 판매자·구매자 상세 (가짜 DB, 동작 시험).
 * D7 구매 완료 = product_chats 완료 상태 · D8 앱 노출 = 게시물 목록 「앱 노출」 식 · 쪽 이동 때 요약 다시 안 셈 ·
 * D9 거래 채팅 신고 주소 · D20 설정 저장 후 서버 값 · L7 문의 관련 대상 링크.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = {
  table: string;
  selectCols?: string;
  head?: boolean;
  filters: Array<[string, string, unknown]>;
  and?: string;
};
type Result = { data: unknown; error: unknown; count?: number | null };
const calls: Call[] = [];
let handler: (c: Call) => Result = () => ({ data: [], error: null, count: 0 });

function from(table: string) {
  const call: Call = { table, filters: [] };
  const url = new URL("http://db.local/rest/v1/" + table);
  const b: Record<string, unknown> = { url };
  const chain =
    (fn: (...a: unknown[]) => void) =>
    (...a: unknown[]) => {
      fn(...a);
      return b;
    };
  const filter = (kind: string) => chain((c, v) => call.filters.push([kind, String(c), v]));
  const resolve = () => {
    call.and = url.searchParams.get("and") ?? undefined;
    calls.push(call);
    return Promise.resolve(handler(call));
  };
  Object.assign(b, {
    select: chain((cols, opts) => {
      call.selectCols = String(cols ?? "*");
      call.head = Boolean((opts as { head?: boolean } | undefined)?.head);
    }),
    eq: filter("eq"),
    in: filter("in"),
    is: filter("is"),
    or: chain((v) => call.filters.push(["or", "", v])),
    order: chain(() => undefined),
    limit: chain(() => undefined),
    range: chain(() => undefined),
    then: (ok: (v: Result) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
  });
  return b;
}
const fakeSb = { from } as never;

vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: async () => ({ days: 30, sinceIso: "2026-11-01T00:00:00.000Z", soldAtReady: true }),
}));

import { loadMemberTradeTab } from "@/lib/admin-users/member-trade-tab";
import {
  tradeMemberChatReportCountUrl,
  tradeMemberChatReportsHref,
  tradeMemberSummaryUrl,
  tradeMemberTradeTabUrl,
} from "@/lib/admin/trade-flow/trade-member-links";
import { resolveSavedOpsTradePolicy } from "@/components/admin/settings/OpsTradePolicyPanel";
import { referenceHref } from "@/components/admin/community/support/AdminCommunitySupportPage";

const page = { section: "bought" as const, page: 1, pageSize: 20, from: 0, to: 19 };

beforeEach(() => {
  calls.length = 0;
  handler = (c) => {
    if (c.table === "categories") return { data: [{ id: "c1", is_active: true }, { id: "c2", is_active: false }], error: null };
    return { data: [], error: null, count: 3 };
  };
});

describe("D7 구매 완료 = 거래(product_chats) 확정·후기 완료 — 분쟁·글 구매자 칸 아님", () => {
  it("요약 건수와 목록이 같은 조건 · posts.sold_buyer_id 를 읽지 않는다", async () => {
    handler = (c) => {
      if (c.table === "categories") return { data: [], error: null };
      if (c.table === "product_chats" && !c.head)
        return {
          data: [{ id: "pc1", post_id: "p1", seller_id: "s1", trade_flow_status: "buyer_confirmed", buyer_confirmed_at: "2026-12-01T00:00:00Z" }],
          error: null,
        };
      if (c.table === "posts" && c.selectCols === "id, title") return { data: [{ id: "p1", title: "Bike" }], error: null };
      if (c.table === "transaction_reviews" && !c.head) return { data: [{ id: "rv1", room_id: "pc1" }], error: null };
      return { data: [], error: null, count: 2 };
    };
    const res = await loadMemberTradeTab(fakeSb, "u1", { ...page, summary: "full" });
    const boughtCount = calls.find(
      (c) => c.table === "product_chats" && c.head && c.filters.some((f) => f[1] === "trade_flow_status")
    );
    expect(boughtCount?.filters).toContainEqual(["eq", "buyer_id", "u1"]);
    expect(boughtCount?.filters).toContainEqual(["in", "trade_flow_status", ["buyer_confirmed", "review_completed"]]);
    expect(calls.some((c) => c.filters.some((f) => f[1] === "sold_buyer_id"))).toBe(false);
    expect(res.bought).toEqual([
      {
        id: "pc1",
        postId: "p1",
        title: "Bike",
        sellerId: "s1",
        sellerLabel: null,
        soldAt: "2026-12-01T00:00:00Z",
        tradeFlowStatus: "buyer_confirmed",
        reviewId: "rv1",
      },
    ]);
  });
});

describe("D8 앱 노출 = 게시물 목록 「앱 노출」 식 (활성 주제·숨김 아님·판매완료 노출 기간)", () => {
  it("노출 조건 + and 그룹(활성 주제만 · 판매완료 기간)", async () => {
    await loadMemberTradeTab(fakeSb, "u1", { ...page, section: "listings", summary: "only" });
    const vis = calls.find((c) => c.table === "posts" && c.head && c.filters.some((f) => f[1] === "owner_state"));
    expect(vis?.filters).toContainEqual(["eq", "moderation_state", "visible"]);
    expect(vis?.filters).toContainEqual(["eq", "owner_state", "none"]);
    expect(vis?.and).toContain("trade_category_id");
    expect(vis?.and).toContain("c1");
    expect(vis?.and).not.toContain("c2");
    expect(vis?.and).toContain("sold_at.gte.2026-11-01T00:00:00.000Z");
  });
});

describe("회원 상세 호출 줄이기 — 쪽 이동은 요약을 다시 세지 않는다", () => {
  it("summary=skip → 구역 합계 1건 · 요약 null · 주제 읽기 없음", async () => {
    const res = await loadMemberTradeTab(fakeSb, "u1", { ...page, section: "buyer", summary: "skip" });
    expect(res.summary).toBeNull();
    const heads = calls.filter((c) => c.head);
    expect(heads).toHaveLength(1);
    expect(heads[0].table).toBe("product_chats");
    expect(calls.some((c) => c.table === "categories")).toBe(false);
    expect(res.total).toEqual({ ok: true, value: 3 });
  });

  it("summary=only → 구역 행을 읽지 않는다 · 기본(full)은 둘 다(기존 호출자 호환)", async () => {
    const only = await loadMemberTradeTab(fakeSb, "u1", { ...page, section: "buyer", summary: "only" });
    expect(only.summary).not.toBeNull();
    expect(calls.some((c) => c.table === "product_chats" && !c.head)).toBe(false);
    calls.length = 0;
    const full = await loadMemberTradeTab(fakeSb, "u1", { ...page, section: "buyer" });
    expect(full.summary).not.toBeNull();
    expect(calls.some((c) => c.table === "product_chats" && !c.head)).toBe(true);
  });

  it("주소: 요약 1번(only) · 탭·쪽은 summary=0", () => {
    expect(tradeMemberSummaryUrl("u 1")).toBe("/api/admin/trade/members/u%201/trade?section=listings&summary=only");
    expect(tradeMemberTradeTabUrl("u1", "bought", 2, 20)).toBe(
      "/api/admin/trade/members/u1/trade?section=bought&page=2&pageSize=20&summary=0"
    );
  });
});

describe("D9 거래 채팅 신고 = 채팅 신고 큐(domain=trade · target=회원 · 전체 상태)", () => {
  it("건수 API · 링크", () => {
    const u = new URL(`http://x${tradeMemberChatReportCountUrl("u1")}`);
    expect(u.pathname).toBe("/api/admin/chat/report-queue");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ domain: "trade", status: "all", target: "u1" });
    expect(tradeMemberChatReportsHref("u1")).toBe("/admin/trade/reports?scope=chat&status=all&target=u1");
  });
});

describe("D20 설정 저장 후 서버가 고친 값으로 화면을 맞춘다", () => {
  it("응답 값 우선 · 없으면 보낸 값", () => {
    const sent = { buyerAutoConfirmDays: 999, buyerReviewDeadlineDays: 0 };
    expect(resolveSavedOpsTradePolicy(sent, { ok: true, buyerAutoConfirmDays: 365, buyerReviewDeadlineDays: 1 })).toEqual({
      buyerAutoConfirmDays: 365,
      buyerReviewDeadlineDays: 1,
    });
    expect(resolveSavedOpsTradePolicy(sent, { ok: true })).toEqual(sent);
  });
});

describe("L7 문의 관련 대상 링크", () => {
  it("거래 채팅방 = 그 방(roomId) · 거래 제재 = 그 회원 제재 목록", () => {
    expect(referenceHref("trade", "TRADE_CHAT_ROOM", "room-1", "u1")).toBe("/admin/chats/trade?roomId=room-1");
    expect(referenceHref("trade", "TRADE_SANCTION", "s-1", "u1")).toBe("/admin/trade/restrictions?status=all&userId=u1");
    expect(referenceHref("trade", "TRADE_SANCTION", "s-1", null)).toBe("/admin/trade/restrictions?status=all");
  });
});
