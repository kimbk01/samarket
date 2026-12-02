/**
 * 최종 감사 W1 — 게시물 목록 (docs/audit/admin-trade-market-final-audit-2026-12-02.md).
 * §5 탭 건수: counts=0 이면 안 세고, 세면 화면 탭만(「예약중」 제외) · 쪽·정렬·탭만 바뀌면 counts=0 주소
 * · M1 「분쟁」 거름 · E7 비활성 주제 ≠ 주제 없음 · §6 채팅 통계 반복 상한.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Call = { table: string; selectCols?: string; head?: boolean; filters: Array<[string, string, unknown]>; url: URL };
type Result = { data: unknown; error: unknown; count?: number | null };
const calls: Call[] = [];
let handler: (c: Call) => Result = () => ({ data: [], error: null, count: 0 });

function from(table: string) {
  const call: Call = { table, filters: [], url: new URL(`http://db.local/${table}`) };
  const b: Record<string, unknown> = { url: call.url };
  const chain = (fn: (...a: unknown[]) => void) => (...a: unknown[]) => {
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
      call.head = Boolean((opts as { head?: boolean } | undefined)?.head);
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
    then: (ok: (v: Result) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
  });
  return b;
}
const fakeSb = { from, rpc: async () => ({ data: null, error: null }) };

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/admin-community/member-identity", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadAdminMemberIdentityMap: async () => new Map(),
}));
vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: async () => ({ days: 30, sinceIso: "2026-11-02T00:00:00.000Z", soldAtReady: true }),
}));

import { GET as listGET } from "@/app/api/admin/trade/posts/route";
import {
  applyTradePostsWhere,
  CHAT_STATS_MAX_PAGES,
  loadTradePostChatStats,
  parseTradePostsFilter,
  type TradePostsContext,
} from "@/lib/admin/trade-admin/trade-posts-query";
import { TRADE_POST_SCREEN_TABS } from "@/lib/admin/trade-admin/trade-post-tabs";
import { buildTradePostsListApiUrl, tradePostsCountsKey } from "@/lib/admin/trade-admin/trade-posts-list-url";

const CTX: TradePostsContext = { activeTradeCategoryIds: ["cat-a"], allTradeCategoryIds: ["cat-a", "cat-off"], legacyLguPairs: [] };
const PID = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  calls.length = 0;
  handler = (c) => (c.table === "categories" ? { data: [{ id: "cat-a", is_active: true }], error: null } : { data: [], error: null, count: 0 });
});

const headCounts = () => calls.filter((c) => c.table === "posts" && c.head);

describe("§5 탭 건수", () => {
  it("counts=0 → 탭 건수 쿼리 없음", async () => {
    const res = await listGET(new NextRequest("http://localhost/api/admin/trade/posts?tab=all&counts=0"));
    const json = await res.json();
    expect(json.tabCounts).toBeNull();
    expect(headCounts()).toHaveLength(0);
  });
  it("건수를 셀 때는 화면 탭만 — 화면에 없는 「예약중」은 세지 않는다", async () => {
    const res = await listGET(new NextRequest("http://localhost/api/admin/trade/posts?tab=all"));
    const json = await res.json();
    expect(Object.keys(json.tabCounts).sort()).toEqual([...TRADE_POST_SCREEN_TABS].sort());
    expect(headCounts()).toHaveLength(TRADE_POST_SCREEN_TABS.length);
    expect(headCounts().some((c) => c.filters.some((f) => f[1] === "seller_listing_state" && f[2] === "reserved"))).toBe(false);
  });
  it("화면 주소: 쪽·정렬·탭만 바꾸면 counts=0, 검색·거름이 바뀌면 다시 센다", () => {
    const base = new URLSearchParams({ limit: "20", offset: "0", sort: "latest", tab: "all", q: "차" });
    const key = tradePostsCountsKey(base);
    const page2 = new URLSearchParams({ limit: "20", offset: "20", sort: "price_desc", tab: "sold", q: "차" });
    expect(buildTradePostsListApiUrl(page2, key)).toContain("counts=0");
    const newFilter = new URLSearchParams({ limit: "20", offset: "0", sort: "latest", tab: "all", q: "집" });
    expect(buildTradePostsListApiUrl(newFilter, key)).not.toContain("counts=0");
    // 처음(건수 받기 전)·조치 뒤(비움)는 센다
    expect(buildTradePostsListApiUrl(base, null)).not.toContain("counts=0");
  });
});

describe("M1 「분쟁」 거름", () => {
  it("buyer=dispute → 분쟁 거래가 있는 글 id 로 거른다 (판매완료 안)", async () => {
    handler = (c) => {
      if (c.table === "categories") return { data: [{ id: "cat-a", is_active: true }], error: null };
      if (c.table === "product_chats" && c.filters.some((f) => f[1] === "trade_flow_status"))
        return { data: [{ post_id: PID }, { post_id: PID }], error: null };
      return { data: [], error: null, count: 0 };
    };
    const res = await listGET(new NextRequest("http://localhost/api/admin/trade/posts?tab=sold&buyer=dispute&counts=0"));
    expect(res.status).toBe(200);
    const dq = calls.find((c) => c.table === "product_chats" && c.filters.some((f) => f[1] === "trade_flow_status"));
    expect(dq?.filters).toContainEqual(["eq", "trade_flow_status", "dispute"]);
    const list = calls.find((c) => c.table === "posts" && !c.head);
    expect(list?.filters).toContainEqual(["in", "id", [PID]]);
    expect(list?.filters).toContainEqual(["eq", "seller_listing_state", "completed"]);
  });
  it("주소 해석: dispute 는 유효한 거름", () => {
    const r = parseTradePostsFilter(new URLSearchParams({ buyer: "dispute" }));
    expect(r.ok && r.filter.buyer).toBe("dispute");
  });
});

describe("E7 비활성 주제 ≠ 주제 없음", () => {
  const run = async (tab: Parameters<typeof applyTradePostsWhere>[1]) => {
    const f = parseTradePostsFilter(new URLSearchParams());
    if (!f.ok) throw new Error(f.error);
    await applyTradePostsWhere(from("posts"), tab, f.filter, CTX);
    return calls[calls.length - 1]!;
  };
  it("비활성 주제 = 주제가 있고 꺼진 주제 (주제 없는 글 제외)", async () => {
    const c = await run("unclassified");
    expect(c.filters).toContainEqual(["not", "trade_category_id", ["is", null]]);
    expect(c.url.searchParams.get("and") ?? "").not.toContain("trade_category_id.is.null");
  });
  it("주제 없음 탭 = trade_category_id is null", async () => {
    const c = await run("no_topic");
    expect(c.filters).toContainEqual(["is", "trade_category_id", null]);
  });
});

describe("§6 채팅 통계 반복 상한", () => {
  it("끝없이 가득 찬 쪽이 와도 상한에서 멈추고 null(확인 불가)", async () => {
    let n = 0;
    handler = () => {
      n += 1;
      return n > 50 ? { data: [], error: null } : { data: Array.from({ length: 1000 }, () => ({ post_id: "p1" })), error: null };
    };
    expect(await loadTradePostChatStats(fakeSb as never, ["p1"])).toBeNull();
    expect(n).toBe(CHAT_STATS_MAX_PAGES);
  });
});
