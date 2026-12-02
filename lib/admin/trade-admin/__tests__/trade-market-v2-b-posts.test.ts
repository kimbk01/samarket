/**
 * 마켓 어드민 재감사 v2 묶음 B — 거래 게시물 목록·상세 (docs/audit/admin-trade-market-audit-2026-12-02.md).
 * B-1 탈퇴 회원 글 탭 · B-2 채팅 수(product_chats) · B-3 분쟁 · B-5/P-1 구매자·완료 시각 · P-2 가격 · D-3 앱 노출 식 · PD-4 후기.
 * 가짜 DB(쿼리 빌더 기록)로 실제 함수·API 를 실행해 조건과 결과를 확인한다.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Call = {
  table: string;
  selectCols?: string;
  selectOpts?: { count?: string; head?: boolean };
  filters: Array<[string, string, unknown]>;
  url: URL;
};
type Result = { data: unknown; error: unknown; count?: number | null };

const calls: Call[] = [];
let handler: (c: Call) => Result = () => ({ data: [], error: null, count: 0 });

function from(table: string) {
  const call: Call = { table, filters: [], url: new URL(`http://db.local/${table}`) };
  const b: Record<string, unknown> = { url: call.url };
  const chain =
    (fn: (...a: unknown[]) => void) =>
    (...a: unknown[]) => {
      fn(...a);
      return b;
    };
  const filter = (kind: string) => chain((c, v) => call.filters.push([kind, String(c), v]));
  const resolve = () => {
    calls.push(call);
    return Promise.resolve(handler(call));
  };
  Object.assign(b, {
    select: chain((cols, opts) => {
      call.selectCols = String(cols ?? "*");
      call.selectOpts = (opts ?? {}) as Call["selectOpts"];
    }),
    eq: filter("eq"),
    neq: filter("neq"),
    is: filter("is"),
    in: filter("in"),
    gte: filter("gte"),
    lt: filter("lt"),
    lte: filter("lte"),
    not: chain((c, op, v) => call.filters.push(["not", String(c), [op, v]])),
    or: chain((v) => call.filters.push(["or", "", v])),
    order: chain(() => undefined),
    limit: chain(() => undefined),
    range: chain(() => undefined),
    maybeSingle: resolve,
    single: resolve,
    then: (ok: (v: Result) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
  });
  return b;
}
const fakeSb = { from, rpc: async () => ({ data: null, error: null }) };

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/admin-community/member-identity", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadAdminMemberIdentityMap: async (_sb: unknown, ids: string[]) =>
    new Map(ids.filter(Boolean).map((id) => [id, { nickname: `nick-${id}`, username: null }])),
  formatAdminMemberLabel: (ident: { nickname?: string } | null) => ident?.nickname ?? null,
}));
vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: async () => ({ days: 30, sinceIso: "2026-11-02T00:00:00.000Z", soldAtReady: true }),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async () => "system" }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradePostDetailSharedCache: () => undefined }));

import {
  applyTradePostsWhere,
  buildTradeAppVisibleAndGroups,
  loadTradePostChatStats,
  loadTradePostsContext,
  parseTradePostsFilter,
  tradePostCompletedAt,
  type TradePostsContext,
} from "@/lib/admin/trade-admin/trade-posts-query";
import {
  TRADE_POST_SCREEN_TABS,
  TRADE_POST_TAB_LABEL_KEYS,
  parseTradePostTab,
} from "@/lib/admin/trade-admin/trade-post-tabs";
import { translate } from "@/lib/i18n/messages";
import { formatTradePostPrice, formatTradePrice } from "@/components/admin/trade/kit/TradeAdminKit";
import { GET as listGET } from "@/app/api/admin/trade/posts/route";
import { GET as detailGET } from "@/app/api/admin/trade/posts/[id]/route";

const CTX: TradePostsContext = {
  activeTradeCategoryIds: ["cat-a", "cat-b"],
  allTradeCategoryIds: ["cat-a", "cat-b", "cat-off"],
  legacyLguPairs: [],
  withdrawnSellerIds: ["gone-1", "gone-2"],
  soldVisibleSinceIso: "2026-11-02T00:00:00.000Z",
};
const filterOf = (params: Record<string, string> = {}) => {
  const r = parseTradePostsFilter(new URLSearchParams(params));
  if (!r.ok) throw new Error(r.error);
  return r.filter;
};
const run = async (tab: Parameters<typeof applyTradePostsWhere>[1], params: Record<string, string> = {}, ctx = CTX) => {
  const q = applyTradePostsWhere(from("posts"), tab, filterOf(params), ctx);
  await q;
  return calls[calls.length - 1]!;
};

beforeEach(() => {
  calls.length = 0;
  handler = () => ({ data: [], error: null, count: 0 });
});

describe("탭 (시안 「거래 게시물」)", () => {
  it("화면 탭 순서 = 전체·앱 노출·판매중·거래완료·관리자 숨김·관리자 삭제·판매자 숨김·판매자 삭제·신고됨·비활성 주제·탈퇴 회원 글", () => {
    expect(TRADE_POST_SCREEN_TABS.map((t) => translate("ko", TRADE_POST_TAB_LABEL_KEYS[t]))).toEqual([
      "전체",
      "앱 노출",
      "판매중",
      "거래완료",
      "관리자 숨김",
      "관리자 삭제",
      "판매자 숨김",
      "판매자 삭제",
      "신고됨",
      "비활성 주제",
      "탈퇴 회원 글",
    ]);
  });
  it("대시보드 링크 키 withdrawn · sold 를 그대로 해석", () => {
    expect(parseTradePostTab("withdrawn")).toBe("withdrawn");
    expect(parseTradePostTab("sold")).toBe("sold");
  });
});

describe("D-3 앱 노출 = 사용자 앱 목록과 같은 식", () => {
  it("노출·판매자 노출 eq + 숨김 아님·활성 주제·판매완료 노출 기간·삭제 아님", async () => {
    const c = await run("visible");
    expect(c.filters).toContainEqual(["eq", "moderation_state", "visible"]);
    expect(c.filters).toContainEqual(["eq", "owner_state", "none"]);
    const and = c.url.searchParams.get("and") ?? "";
    expect(and).toContain("or(status.is.null,status.neq.hidden)");
    expect(and).toContain("trade_category_id.in.(cat-a,cat-b)");
    expect(and).toContain(
      "or(status.is.null,status.neq.sold,sold_at.gte.2026-11-02T00:00:00.000Z,and(sold_at.is.null,updated_at.gte.2026-11-02T00:00:00.000Z))"
    );
    expect(and).toContain("or(is_deleted.is.null,is_deleted.eq.false)");
    // 예전 식(판매완료 전부 제외)이 아니다
    expect(and).not.toContain("status.not.in.(hidden,sold)");
  });
  it("활성 주제가 없으면 0건", async () => {
    const c = await run("visible", {}, { ...CTX, activeTradeCategoryIds: [] });
    expect(c.filters).toContainEqual(["eq", "id", "00000000-0000-0000-0000-000000000000"]);
  });
  it("기간을 모르면 판매완료는 앱 노출에서 뺀다", () => {
    expect(buildTradeAppVisibleAndGroups(["c"], null)).toContain("or(status.is.null,status.neq.sold)");
  });
});

describe("B-5 거래완료 = 노출과 상관없이 판매완료 전부 + 구매자 거름", () => {
  it("sold 탭에는 노출 조건이 없다", async () => {
    const c = await run("sold");
    expect(c.filters).toContainEqual(["eq", "seller_listing_state", "completed"]);
    expect(c.filters.some((f) => f[1] === "moderation_state" || f[1] === "owner_state")).toBe(false);
  });
  it("buyer=none → sold_buyer_id is null, buyer=set → not null, buyerId → eq", async () => {
    const none = await run("sold", { buyer: "none" });
    expect(none.filters).toContainEqual(["is", "sold_buyer_id", null]);
    const set = await run("sold", { buyer: "set" });
    expect(set.filters).toContainEqual(["not", "sold_buyer_id", ["is", null]]);
    const bid = "11111111-1111-4111-8111-111111111111";
    const one = await run("all", { buyerId: bid });
    expect(one.filters).toContainEqual(["eq", "sold_buyer_id", bid]);
  });
  it("잘못된 buyer 값은 무시", () => {
    expect(filterOf({ buyer: "x" }).buyer).toBeNull();
  });
});

describe("B-1 탈퇴 회원 글 탭", () => {
  it("판매자 id in (탈퇴 회원)", async () => {
    const c = await run("withdrawn");
    expect(c.filters).toContainEqual(["in", "user_id", ["gone-1", "gone-2"]]);
  });
  it("탈퇴 회원이 없으면 0건", async () => {
    const c = await run("withdrawn", {}, { ...CTX, withdrawnSellerIds: [] });
    expect(c.filters).toContainEqual(["eq", "id", "00000000-0000-0000-0000-000000000000"]);
  });
  it("loadTradePostsContext 가 profiles 없는 작성자를 탈퇴 회원으로 담는다", async () => {
    handler = (c) => {
      if (c.table === "posts") return { data: [{ user_id: "u1" }, { user_id: "gone-1" }], error: null };
      if (c.table === "profiles") return { data: [{ id: "u1" }], error: null };
      return { data: [], error: null };
    };
    const r = await loadTradePostsContext(fakeSb as never);
    expect(r.ok && r.ctx.withdrawnSellerIds).toEqual(["gone-1"]);
    expect(r.ok && r.ctx.soldVisibleSinceIso).toBe("2026-11-02T00:00:00.000Z");
  });
});

describe("B-2 채팅 수 = product_chats 행 수 · P-1 완료 시각", () => {
  it("글별 행 수·분쟁·구매자별 판매자 완료 시각", async () => {
    handler = (c) =>
      c.table === "product_chats"
        ? {
            data: [
              { post_id: "p1", buyer_id: "b1", trade_flow_status: "dispute", seller_completed_at: "2026-06-08T09:56:00Z" },
              { post_id: "p1", buyer_id: "b2", trade_flow_status: "chatting", seller_completed_at: null },
              { post_id: "p1", buyer_id: "b3", trade_flow_status: "archived", seller_completed_at: null },
            ],
            error: null,
          }
        : { data: [], error: null };
    const m = await loadTradePostChatStats(fakeSb as never, ["p1", "p2"]);
    expect(m?.get("p1")?.chatCount).toBe(3);
    expect(m?.get("p1")?.hasDispute).toBe(true);
    expect(m?.get("p2")?.chatCount).toBe(0);
    expect(calls[0]!.filters).toContainEqual(["in", "post_id", ["p1", "p2"]]);
    expect(
      tradePostCompletedAt({ seller_listing_state: "completed", sold_at: null, sold_buyer_id: "b1" }, m?.get("p1"))
    ).toBe("2026-06-08T09:56:00Z");
    expect(tradePostCompletedAt({ seller_listing_state: "completed", sold_at: "2026-10-28T01:00:00Z" }, m?.get("p1"))).toBe(
      "2026-10-28T01:00:00Z"
    );
    expect(tradePostCompletedAt({ seller_listing_state: "inquiry", sold_at: "x" }, m?.get("p1"))).toBeNull();
  });
  it("읽기 실패면 null (틀린 posts.chat_count 로 돌아가지 않음)", async () => {
    handler = () => ({ data: null, error: { message: "boom" } });
    expect(await loadTradePostChatStats(fakeSb as never, ["p1"])).toBeNull();
  });
});

describe("P-2 가격 표시", () => {
  it("가격 없음 → 「—」 (₱0 아님)", () => {
    expect(formatTradePrice(null)).toBe("—");
    expect(formatTradePrice(undefined)).toBe("—");
    expect(formatTradePrice("")).toBe("—");
    expect(formatTradePrice(0)).not.toBe("—");
    expect(formatTradePostPrice({ price: null, meta: {} }, "ko")).toBe("—");
  });
  it("가격 없는 부동산 임대 → 보증금·월세 (사용자 앱 목록 카드와 같은 문구)", () => {
    const text = formatTradePostPrice(
      { price: null, meta: { deal_type: "임대", deposit: "240,000", monthly: "70,000", estate_type: "상가" } },
      "ko"
    );
    expect(text).toContain("240,000");
    expect(text).toContain("70,000");
    expect(text).toMatch(/보증금/);
  });
  it("가격 없는 렌터카 → 일일 요금", () => {
    const text = formatTradePostPrice({ price: null, meta: { daily_price: "2500", car_model: "Vios" } }, "ko");
    expect(text).toContain("2,500");
    expect(text).toContain("/일");
  });
  it("가격 없는 일자리 → 급여", () => {
    const text = formatTradePostPrice(
      { price: null, meta: { listing_kind: "hire", pay_type: "monthly", pay_amount: 18000 } },
      "ko"
    );
    expect(text).toContain("18,000");
  });
  it("가격이 있으면 그 가격", () => {
    expect(formatTradePostPrice({ price: 10000, meta: {} }, "ko")).toContain("10,000");
  });
});

const POST_ID = "22222222-2222-4222-8222-222222222222";

describe("목록 API — 칸 값", () => {
  it("chat_count = product_chats 행 수, 탈퇴 회원 표시, 구매자 이름, 완료 시각", async () => {
    handler = (c) => {
      if (c.table === "categories") return { data: [{ id: "cat-a", is_active: true, name: "중고거래" }], error: null };
      if (c.table === "posts" && c.selectCols === "user_id") return { data: [{ user_id: "gone-1" }], error: null };
      if (c.table === "profiles") return { data: [], error: null };
      if (c.table === "posts" && c.selectOpts?.head) return { data: null, error: null, count: 1 };
      if (c.table === "posts")
        return {
          data: [
            {
              id: POST_ID,
              user_id: "gone-1",
              title: "화물차",
              price: 1000000,
              seller_listing_state: "completed",
              moderation_state: "visible",
              owner_state: "none",
              sold_buyer_id: null,
              sold_at: "2026-10-28T02:00:00Z",
              favorite_count: 0,
              trade_category_id: "cat-a",
            },
          ],
          error: null,
          count: 1,
        };
      if (c.table === "product_chats")
        return {
          data: [
            { post_id: POST_ID, buyer_id: "b1", trade_flow_status: "chatting", seller_completed_at: null },
            { post_id: POST_ID, buyer_id: "b2", trade_flow_status: "chatting", seller_completed_at: null },
          ],
          error: null,
        };
      return { data: [], error: null };
    };
    const res = await listGET(new NextRequest("http://localhost/api/admin/trade/posts?tab=withdrawn&counts=0"));
    const json = (await res.json()) as { ok: boolean; rows: Record<string, unknown>[] };
    expect(json.ok).toBe(true);
    const row = json.rows[0]!;
    expect(row.chat_count).toBe(2);
    expect(row.seller_withdrawn).toBe(true);
    expect(row.sold_buyer_label).toBeNull();
    expect(row.completed_at).toBe("2026-10-28T02:00:00Z");
    const postsList = calls.find((c) => c.table === "posts" && c.selectOpts?.count === "exact" && !c.selectOpts.head);
    expect(postsList?.filters).toContainEqual(["in", "user_id", ["gone-1"]]);
    expect(postsList?.selectCols).not.toContain("chat_count");
  });
});

describe("상세 API — 거래 채팅(product_chats)·분쟁·후기", () => {
  it("rooms = product_chats, chat_count = 행 수, has_dispute, reviews = transaction_reviews(product_id)", async () => {
    handler = (c) => {
      if (c.table === "posts")
        return {
          data: { id: POST_ID, user_id: "seller-1", title: "Wagon", price: null, seller_listing_state: "completed", sold_buyer_id: null },
          error: null,
        };
      if (c.table === "product_chats")
        return {
          data: [
            { id: "r1", buyer_id: "zxzx33", trade_flow_status: "dispute", community_messenger_room_id: "cm-1" },
            { id: "r2", buyer_id: "asas33", trade_flow_status: "chatting", community_messenger_room_id: null },
            { id: "r3", buyer_id: "zxzx22", trade_flow_status: "archived", community_messenger_room_id: "cm-3" },
          ],
          error: null,
          count: 3,
        };
      if (c.table === "transaction_reviews")
        return { data: [{ id: "rv1", reviewer_id: "zxzx33", reviewee_id: "seller-1", is_hidden_by_admin: true }], error: null };
      if (c.table === "profiles") return { data: { id: "seller-1" }, error: null };
      return { data: [], error: null };
    };
    const res = await detailGET(new NextRequest(`http://localhost/api/admin/trade/posts/${POST_ID}`), {
      params: Promise.resolve({ id: POST_ID }),
    });
    const json = (await res.json()) as {
      ok: boolean;
      post: Record<string, unknown>;
      rooms: Record<string, unknown>[];
      reviews: Record<string, unknown>[];
    };
    expect(json.ok).toBe(true);
    expect(json.post.chat_count).toBe(3);
    expect(json.post.has_dispute).toBe(true);
    expect(json.post.seller_withdrawn).toBe(false);
    expect(json.rooms.map((r) => r.trade_flow_status)).toEqual(["dispute", "chatting", "archived"]);
    expect(calls.some((c) => c.table === "chat_rooms")).toBe(false);
    const rv = calls.find((c) => c.table === "transaction_reviews");
    expect(rv?.filters).toContainEqual(["eq", "product_id", POST_ID]);
    expect(json.reviews[0]?.is_hidden_by_admin).toBe(true);
  });
  it("판매자 profiles 가 없으면 seller_withdrawn", async () => {
    handler = (c) => {
      if (c.table === "posts") return { data: { id: POST_ID, user_id: "gone-1", seller_listing_state: "inquiry" }, error: null };
      if (c.table === "profiles") return { data: null, error: null };
      return { data: [], error: null, count: 0 };
    };
    const res = await detailGET(new NextRequest(`http://localhost/api/admin/trade/posts/${POST_ID}`), {
      params: Promise.resolve({ id: POST_ID }),
    });
    const json = (await res.json()) as { post: Record<string, unknown> };
    expect(json.post.seller_withdrawn).toBe(true);
    expect(json.post.has_dispute).toBe(false);
    expect(json.post.chat_count).toBe(0);
  });
});
