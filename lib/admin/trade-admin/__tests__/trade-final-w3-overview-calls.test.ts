/**
 * 어드민 마켓 최종 감사 §5·§6·§7 (docs/audit/admin-trade-market-final-audit-2026-12-02.md) — 마켓 대시보드 `/api/admin/trade/overview`.
 * 가짜 DB 가 조회를 「라운드」 단위로 돌려준다 → 조회가 몇 단계로 기다리는지(병렬 구조)와 호출 수를 센다.
 * - 같은 신고 수 2번(합계 = 범위 합) 제거 · 분쟁 수·분쟁 글 id 한 번 · 탈퇴 회원 노출 글 = 계산 열 1번(id 목록 없음)
 * - 거래 채팅 신고 = DB 함수 1번 · 사전 조회 뒤 나머지는 한 번에 병렬 · 취소 신호면 나머지를 시작하지 않음
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: async () => ({ days: 30, sinceIso: "2026-11-02T00:00:00.000Z", soldAtReady: true }),
}));
vi.mock("@/lib/admin/trade-admin/trade-posts-query", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/lib/admin/trade-admin/trade-posts-query")>();
  return {
    ...m,
    loadTradePostsContext: vi.fn(async () => ({
      ok: true as const,
      ctx: { activeTradeCategoryIds: ["c1", "c2"], allTradeCategoryIds: ["c1", "c2"], legacyLguPairs: [], soldVisibleSinceIso: null },
    })),
  };
});

import * as postsQuery from "@/lib/admin/trade-admin/trade-posts-query";
import { TRADE_POST_TABS } from "@/lib/admin/trade-admin/trade-post-tabs";
import { loadTradeOverview, TradeOverviewAbortedError } from "@/lib/admin/trade-admin/trade-metrics";

type Call = {
  kind: "from" | "rpc";
  name: string;
  gen: number;
  cols?: string;
  head?: boolean;
  filters: Array<[string, string, unknown]>;
  limit?: number;
  args?: Record<string, unknown>;
};
type Result = { data: unknown; error: unknown; count?: number | null };

const log: Call[] = [];
let round = 0;
let pending: Array<() => void> = [];
let scheduled = false;
function flush() {
  scheduled = false;
  round += 1;
  const run = pending;
  pending = [];
  for (const f of run) f();
}
/** 같은 라운드에 들어온 조회는 함께 끝난다 — 앞 조회를 기다려 시작한 조회는 다음 라운드(gen+1) */
function later<T>(v: T): Promise<T> {
  return new Promise((res) => {
    pending.push(() => res(v));
    if (!scheduled) {
      scheduled = true;
      setTimeout(flush, 0);
    }
  });
}

let handler: (c: Call) => Result = () => ({ data: [], error: null, count: 0 });

function from(table: string) {
  const call: Call = { kind: "from", name: table, gen: -1, filters: [] };
  const b: Record<string, unknown> = { url: new URL("http://x/rest/v1/" + table) };
  const chain =
    (fn: (...a: unknown[]) => void) =>
    (...a: unknown[]) => {
      fn(...a);
      return b;
    };
  const filter = (kind: string) => chain((c, v) => call.filters.push([kind, String(c), v]));
  Object.assign(b, {
    select: chain((cols, opts) => {
      call.cols = String(cols ?? "*");
      call.head = Boolean((opts as { head?: boolean } | undefined)?.head);
    }),
    eq: filter("eq"),
    neq: filter("neq"),
    is: filter("is"),
    in: filter("in"),
    gt: filter("gt"),
    gte: filter("gte"),
    lt: filter("lt"),
    lte: filter("lte"),
    not: chain((c, op, v) => call.filters.push(["not", String(c), [op, v]])),
    or: chain((v) => call.filters.push(["or", "", v])),
    order: chain(() => undefined),
    range: chain(() => undefined),
    limit: chain((n) => {
      call.limit = Number(n);
    }),
    then: (ok: (v: Result) => unknown, err?: (e: unknown) => unknown) => {
      call.gen = round;
      log.push(call);
      return later(handler(call)).then(ok, err);
    },
  });
  return b;
}

const rpcResult: Record<string, Result> = {};
const fakeSb = {
  from,
  rpc: (fn: string, args: Record<string, unknown> = {}) => {
    const call: Call = { kind: "rpc", name: fn, gen: round, filters: [], args };
    log.push(call);
    return later(rpcResult[fn] ?? { data: null, error: null });
  },
};

const PERIOD = { fromIso: "2026-11-25T16:00:00.000Z", toIso: "2026-12-02T16:00:00.000Z", fromDate: "2026-11-26", toDate: "2026-12-02" };
const types = (c: Call) => (c.filters.find((f) => f[0] === "in" && f[1] === "target_type")?.[2] as string[] | undefined)?.join(",") ?? "";
const isOpenTab = (c: Call) => c.filters.some((f) => f[1] === "status");
const isPeriod = (c: Call) => c.filters.some((f) => f[0] === "gte" && f[1] === "created_at");

beforeEach(() => {
  log.length = 0;
  round = 0;
  for (const k of Object.keys(rpcResult)) delete rpcResult[k];
  rpcResult.admin_chat_report_period_counts = { data: { open: 1, received: 2, processed: 3 }, error: null };
  rpcResult.admin_trade_overview_promo_stats = { data: { open_support: 0, support_received: 0, points_used: 0, points_refunded: 0 }, error: null };
  handler = (c) => {
    if (c.name === "product_chats" && c.filters.some((f) => f[1] === "trade_flow_status" && (f[2] as string[]).includes("dispute"))) {
      return { data: [{ post_id: "p1" }], error: null, count: 1 };
    }
    if (c.name === "posts" && c.filters.some((f) => f[1] === "admin_post_seller_withdrawn")) {
      return { data: [{ title: "화물차" }, { title: "고기" }], error: null, count: 2 };
    }
    if (c.name === "posts" && c.filters.some((f) => f[0] === "in" && f[1] === "id")) {
      return { data: [{ id: "p1", title: "분쟁 글" }], error: null };
    }
    if (c.name === "reports") {
      if (types(c) === "product,post,comment") return { data: null, error: null, count: isOpenTab(c) ? 3 : isPeriod(c) ? 4 : 0 };
      if (types(c) === "user") return { data: null, error: null, count: isOpenTab(c) ? 1 : isPeriod(c) ? 2 : 0 };
      return { data: null, error: null, count: 9 };
    }
    return { data: [], error: null, count: 0 };
  };
});

describe("최종 감사 §5 — 마켓 대시보드 호출 수·단계", () => {
  it("호출 수 = 게시물 탭 + 31 (신고 합계 2개·분쟁 수 따로·탈퇴 회원 id 목록·채팅 신고 페이지 읽기 없음)", async () => {
    const o = await loadTradeOverview(fakeSb as never, PERIOD);
    expect(o.errors).toEqual([]);
    // 게시물 탭 N + 홍보 집계 1 + 처리 대기·기간 12 + 분포 2 + 최근 조치 1 + 마켓 칸 15
    // (마켓 칸 = 분쟁 1 + 분쟁 글 제목 1 + 탈퇴 회원 노출 1 + 판매완료 노출 2 + 이의신청 1 + 삭제 겹침 1 + 완료 1 + 구매자 없음 1 + 새 채팅 1 + 채팅 신고 1 + 신고 범위 4)
    expect(log).toHaveLength(TRADE_POST_TABS.length + 31);

    const reports = log.filter((c) => c.name === "reports");
    // 처리 대기·기간 접수 × 거래글·회원 4 + 기간 처리 1 — 마켓 전체 합계 처리 대기·기간 접수는 따로 세지 않는다
    expect(reports).toHaveLength(5);
    expect(reports.filter((c) => types(c) === "product,post,comment,user")).toHaveLength(1);
    expect(o.pending.openReports).toBe(3 + 1);
    expect(o.inPeriod.reportsReceived).toBe(4 + 2);

    // 분쟁 거래 수 + 분쟁 글 id = 같은 조회 1번 → 글 제목 1번
    const disputes = log.filter((c) => c.name === "product_chats" && c.filters.some((f) => f[1] === "trade_flow_status" && (f[2] as string[]).includes("dispute")));
    expect(disputes).toHaveLength(1);
    expect(disputes[0].head).toBe(false);
    expect(o.market!.pending.disputes).toBe(1);
    expect(o.market!.pending.disputeTitles).toEqual(["분쟁 글"]);

    // 탈퇴 회원 노출 글 수·제목 = 계산 열 거름 1번 — profiles 읽기·user_id in(...) 없음
    // (게시물 「탈퇴 회원 글」 탭 건수(head)와 별개 — 대시보드 칸은 노출 글만, 제목 3줄과 같은 조회)
    const withdrawn = log.filter((c) => c.name === "posts" && !c.head && c.filters.some((f) => f[1] === "admin_post_seller_withdrawn"));
    expect(withdrawn).toHaveLength(1);
    expect(withdrawn[0].filters).toEqual(
      expect.arrayContaining([
        ["eq", "moderation_state", "visible"],
        ["eq", "owner_state", "none"],
        ["eq", "admin_post_seller_withdrawn", true],
      ])
    );
    expect(log.some((c) => c.name === "profiles")).toBe(false);
    expect(log.some((c) => c.filters.some((f) => f[1] === "user_id"))).toBe(false);
    expect(o.market!.pending.withdrawnVisible).toBe(2);
    expect(o.market!.pending.withdrawnVisibleTitles).toEqual(["화물차", "고기"]);

    // 거래 채팅 신고 = DB 함수 1번 (큐 페이지 RPC 없음)
    expect(log.filter((c) => c.name === "admin_chat_report_period_counts")).toHaveLength(1);
    expect(log.some((c) => c.name === "admin_chat_report_queue_page")).toBe(false);
    expect(o.market!.reportScopes).toMatchObject({ openChat: 1, receivedChat: 2, processedChat: 3 });

    // 사전 조회(주제)에 비활성 주제가 없으면 주제 표를 다시 읽지 않는다
    expect(log.some((c) => c.name === "categories")).toBe(false);
    expect(o.market!.posts.inactiveCategoryNames).toEqual([]);
  });

  it("단계 — 사전 조회 뒤 나머지는 한 번에 시작(라운드 0) · 분쟁 글 제목만 다음 라운드", async () => {
    await loadTradeOverview(fakeSb as never, PERIOD);
    const maxGen = Math.max(...log.map((c) => c.gen));
    expect(maxGen).toBe(1);
    const second = log.filter((c) => c.gen === 1);
    expect(second).toHaveLength(1);
    expect(second[0].name).toBe("posts");
    expect(second[0].filters).toContainEqual(["in", "id", ["p1"]]);
  });

  it("비활성 주제가 있으면 그 id 만 1번 읽는다 (type·is_active 다시 거르지 않음)", async () => {
    vi.mocked(postsQuery.loadTradePostsContext).mockResolvedValueOnce({
      ok: true,
      ctx: { activeTradeCategoryIds: ["c1"], allTradeCategoryIds: ["c1", "c3"], legacyLguPairs: [], soldVisibleSinceIso: null },
    });
    const prev = handler;
    handler = (c) => (c.name === "categories" ? { data: [{ name: "환전거래" }], error: null } : prev(c));
    const o = await loadTradeOverview(fakeSb as never, PERIOD);
    const cats = log.filter((c) => c.name === "categories");
    expect(cats).toHaveLength(1);
    expect(cats[0].filters).toEqual([["in", "id", ["c3"]]]);
    expect(o.market!.posts.inactiveCategoryNames).toEqual(["환전거래"]);
  });

  it("범위 숫자 하나라도 확인 불가면 합계도 확인 불가(null) — 0 으로 채우지 않음", async () => {
    const prev = handler;
    handler = (c) => (c.name === "reports" && types(c) === "user" && isOpenTab(c) ? { data: null, error: { message: "boom" } } : prev(c));
    const o = await loadTradeOverview(fakeSb as never, PERIOD);
    expect(o.pending.openReports).toBeNull();
    expect(o.inPeriod.reportsReceived).toBe(6);
  });

  it("요약 모드는 예전 그대로 — 마켓 범위 합계 2개를 직접 센다 · 마켓 칸 없음", async () => {
    const o = await loadTradeOverview(fakeSb as never, PERIOD, { summaryOnly: true });
    const reports = log.filter((c) => c.name === "reports");
    expect(reports.map(types)).toEqual(["product,post,comment,user", "product,post,comment,user", "product,post,comment,user"]);
    expect(o.pending.openReports).toBe(9);
    expect(o.inPeriod.reportsReceived).toBe(9);
    expect(o.market).toBeNull();
    expect(log.some((c) => c.name === "admin_chat_report_period_counts")).toBe(false);
  });
});

describe("최종 감사 §6 — 취소된 요청은 나머지 조회를 시작하지 않는다", () => {
  it("사전 조회 뒤 취소돼 있으면 TradeOverviewAbortedError · DB 조회 0번", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(loadTradeOverview(fakeSb as never, PERIOD, { signal: ctrl.signal })).rejects.toBeInstanceOf(TradeOverviewAbortedError);
    expect(log).toHaveLength(0);
  });
});
