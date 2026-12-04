/**
 * 마켓 재감사 v2 묶음 A (docs/audit/admin-trade-market-audit-2026-12-02.md) — 가짜 DB 로 실제 동작을 재현한다.
 * R-1·D-1 신고 범위 · D-2·D-4·D-6 대시보드 칸 · R-5 넘김 · U-4 광고주 거름 · G-4 기록 대상 · G-6 회원 링크 · §5-2 메뉴.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 메뉴 이름 검사
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Call = {
  table: string;
  selectCols?: string;
  selectOpts?: { count?: string; head?: boolean };
  filters: Array<[string, string, unknown]>;
  range?: [number, number];
};
type Result = { data: unknown; error: unknown; count?: number | null };

const calls: Call[] = [];
let handler: (c: Call) => Result = () => ({ data: [], error: null, count: 0 });

function from(table: string) {
  const call: Call = { table, filters: [] };
  const b: Record<string, unknown> = {};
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
    gt: filter("gt"),
    gte: filter("gte"),
    lt: filter("lt"),
    lte: filter("lte"),
    not: chain((c, op, v) => call.filters.push(["not", String(c), [op, v]])),
    or: chain((v) => call.filters.push(["or", "", v])),
    order: chain(() => undefined),
    limit: chain(() => undefined),
    range: chain((f, t) => {
      call.range = [Number(f), Number(t)];
    }),
    maybeSingle: resolve,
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
  loadAdminMemberIdentityMap: async () => new Map(),
  formatAdminMemberLabel: () => "회원",
}));
vi.mock("@/lib/admin/trade-admin/trade-posts-query", () => ({
  loadTradePostsContext: async () => ({ ok: false, error: "ctx_off" }),
  TRADE_POST_SELLER_WITHDRAWN_COLUMN: "admin_post_seller_withdrawn",
  parseTradePostsFilter: () => ({ ok: true, filter: {} }),
  countTradePosts: async () => null,
  buildTradeAppVisibleAndGroups: () => ["status.neq.hidden"],
}));
vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: async () => ({ days: 30, sinceIso: "2026-11-02T00:00:00.000Z", soldAtReady: true }),
}));

import {
  applyTradeReportScopeFilter,
  parseTradeReportScope,
  tradeReportsRedirectHref,
} from "@/lib/admin/trade-admin/trade-report-scope";
import { GET as reportsGET } from "@/app/api/admin/trade/reports/route";
import { loadTradeOverview, TRADE_AUDIT_TARGET_TYPES } from "@/lib/admin/trade-admin/trade-metrics";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import { adminUserDetailHref } from "@/lib/admin/chat-admin/admin-chat-links";
import { adminMenu } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { MESSAGES } from "@/lib/i18n/messages";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const req = (p: string, params: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${p}?${new URLSearchParams(params).toString()}`);
const targetTypesOf = (c: Call): string[] => (c.filters.find((f) => f[0] === "in" && f[1] === "target_type")?.[2] as string[] | undefined) ?? [];

const PERIOD = { fromIso: "2026-11-25T16:00:00.000Z", toIso: "2026-12-02T16:00:00.000Z", fromDate: "2026-11-26", toDate: "2026-12-02" };
const ALIVE = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  calls.length = 0;
  handler = () => ({ data: [], error: null, count: 0 });
});

describe("R-1 · 마켓 신고 범위 (trade-report-scope)", () => {
  it("거래글 = product·post·comment · 회원 = user · 없으면 둘 다 — 피드 광고·채팅은 들어가지 않는다", async () => {
    const post = from("reports");
    applyTradeReportScopeFilter(post, "post");
    await post;
    const user = from("reports");
    applyTradeReportScopeFilter(user, "user");
    await user;
    const all = from("reports");
    applyTradeReportScopeFilter(all);
    await all;
    expect(targetTypesOf(calls[0])).toEqual(["product", "post", "comment"]);
    expect(targetTypesOf(calls[1])).toEqual(["user"]);
    expect(targetTypesOf(calls[2])).toEqual(["product", "post", "comment", "user"]);
    for (const c of calls) {
      // 재감사 v2 §3: 댓글(거래글 게시판 글의 댓글)은 등록부상 거래글 칸 — 피드 광고·채팅만 밖
      for (const outside of ["feed_ad", "chat_room", "chat_message"]) {
        expect(targetTypesOf(c) as string[]).not.toContain(outside);
      }
    }
    expect(parseTradeReportScope("chat")).toBe("chat");
    expect(parseTradeReportScope("feed_ad")).toBe("post");
  });

  it("GET /api/admin/trade/reports?scope=user — 목록·상태 탭 건수는 회원 범위, scopeCounts 는 거래글·회원 각각", async () => {
    handler = (c) => {
      const types = targetTypesOf(c) as string[] | undefined;
      if (c.selectOpts?.head) return { data: null, error: null, count: types?.includes("user") && types.length === 1 ? 2 : 7 };
      return { data: [], error: null, count: 2 };
    };
    const res = await reportsGET(req("/api/admin/trade/reports", { scope: "user", tab: "all", limit: "20" }));
    const j = (await res.json()) as { ok: boolean; scopeCounts: Record<string, number>; tabCounts: Record<string, number> };
    expect(j.ok).toBe(true);
    const list = calls.find((c) => c.table === "reports" && c.range)!;
    expect(targetTypesOf(list)).toEqual(["user"]);
    expect(j.tabCounts.all).toBe(2);
    expect(j.scopeCounts).toEqual({ post: 7, user: 2 });
    // 모든 reports 조회에 마켓 범위 조건이 걸린다 (범위 밖 신고가 숫자에 섞이지 않음)
    for (const c of calls.filter((x) => x.table === "reports")) expect(targetTypesOf(c)).toBeDefined();
  });

  it("scope 없음(판매자 상세 sellerId 호출) = 거래글+회원 · 모르는 scope·채팅 대상 거름은 400", async () => {
    await reportsGET(req("/api/admin/trade/reports", { sellerId: ALIVE, tab: "all" }));
    const list = calls.find((c) => c.table === "admin_trade_reports_v" && c.range)!;
    expect(targetTypesOf(list)).toEqual(["product", "post", "comment", "user"]);
    expect((await reportsGET(req("/api/admin/trade/reports", { scope: "feed_ad" }))).status).toBe(400);
    expect((await reportsGET(req("/api/admin/trade/reports", { targetType: "chat_room" }))).status).toBe(400);
  });
});

describe("D-1 · D-2 · D-4 · D-6 — 마켓 대시보드 집계", () => {
  it("처리 대기 신고·기간 신고 숫자 = 마켓 범위 · 분쟁·탈퇴 회원 노출 글·이의신청·완료·구매자 없음·새 거래 채팅", async () => {
    handler = (c) => {
      // 최종 감사 B1: 탈퇴 회원 노출 글 = 계산 열 거름 1번(count + 제목 3줄) — 판매자 id 목록·profiles 읽기 없음
      if (c.table === "posts" && c.filters.some((f) => f[1] === "admin_post_seller_withdrawn")) return { data: [], error: null, count: 2 };
      if (c.table === "categories") return { data: [{ name: "환전거래" }], error: null };
      if (c.table === "product_chats") {
        const flow = c.filters.find((f) => f[1] === "trade_flow_status")?.[2] as string[] | undefined;
        if (flow?.includes("dispute")) return { data: null, error: null, count: 1 };
        if (flow?.includes("buyer_confirmed")) return { data: null, error: null, count: 65 };
        return { data: null, error: null, count: 3 };
      }
      if (c.table === "posts") {
        if (c.filters.some((f) => f[1] === "user_id")) return { data: null, error: null, count: 2 };
        if (c.filters.some((f) => f[1] === "sold_buyer_id")) return { data: null, error: null, count: 9 };
        if (c.filters.some((f) => f[1] === "sold_at")) return { data: null, error: null, count: 0 };
        if (c.filters.some((f) => f[1] === "owner_state" && f[2] === "owner_deleted")) return { data: null, error: null, count: 3 };
      }
      if (c.table === "support_cases") return { data: null, error: null, count: 4 };
      return { data: [], error: null, count: 0 };
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const o = await loadTradeOverview(fakeSb as any, PERIOD);

    const reports = calls.filter((c) => c.table === "reports");
    // 최종 감사 §5: 합계는 기간 처리 1개만 직접 — 처리 대기·기간 접수 합계 = 탭별 나눔(거래글·회원, 겹치지 않음) 합.
    // 탭별 나눔 4개(처리 대기·기간 접수 × 거래글·회원) — 모두 마켓 범위 안
    expect(reports).toHaveLength(5);
    const scopes = reports.map((c) => targetTypesOf(c).join(","));
    expect(scopes.filter((x) => x === "product,post,comment,user")).toHaveLength(1);
    expect(scopes.filter((x) => x === "product,post,comment")).toHaveLength(2);
    expect(scopes.filter((x) => x === "user")).toHaveLength(2);
    for (const c of reports) expect(targetTypesOf(c).every((t) => ["product", "post", "comment", "user"].includes(t))).toBe(true);

    expect(o.market).not.toBeNull();
    expect(o.market!.pending).toEqual({ disputes: 1, withdrawnVisible: 2, openAppeals: 4, disputeTitles: [], withdrawnVisibleTitles: [] });
    expect(o.market!.deals).toEqual({ completed: 65, soldNoBuyer: 9, newChats: 3 });
    expect(o.market!.posts).toEqual({
      // 게시물 탭 사전 조회(ctx)가 없으면 앱 노출 판매완료는 「확인 불가」(null) — 0 으로 쓰지 않는다
      appVisibleSold: null,
      shownSoldAll: null,
      soldVisibleDays: 30,
      ownerDeletedAlsoAdminDeleted: 3,
      inactiveCategoryNames: ["환전거래"],
    });

    // 탈퇴 회원 노출 글 = 탈퇴 판매자(DB 계산 열) · 관리자 노출 + 판매자 노출
    const withdrawn = calls.find((c) => c.table === "posts" && c.filters.some((f) => f[1] === "admin_post_seller_withdrawn"))!;
    expect(withdrawn.filters).toEqual(
      expect.arrayContaining([
        ["eq", "moderation_state", "visible"],
        ["eq", "owner_state", "none"],
        ["eq", "admin_post_seller_withdrawn", true],
      ])
    );
    expect(calls.some((c) => c.table === "profiles")).toBe(false);
    // 사전 조회(ctx)가 없으면 판매완료 노출 숫자 둘 다 「확인 불가」 — 주제 조건 없는 숫자로 대신 세지 않는다 (재검토 2-6)
    expect(calls.some((c) => c.table === "posts" && c.filters.some((f) => f[1] === "status" && f[2] === "sold"))).toBe(false);
    // 이의신청 = 거래 문의 범위 + 이의신청 조건 + 처리 대기 탭
    const appeal = calls.find((c) => c.table === "support_cases")!;
    expect(appeal.filters.filter((f) => f[0] === "or")).toHaveLength(2);
    // 새 거래 채팅 = product_chats.created_at [from, to)
    const chats = calls.find((c) => c.table === "product_chats" && c.filters.some((f) => f[1] === "created_at"))!;
    expect(chats.filters).toEqual(
      expect.arrayContaining([
        ["gte", "created_at", PERIOD.fromIso],
        ["lt", "created_at", PERIOD.toIso],
      ])
    );
  });

  it("요약 모드(통합 대시보드)는 마켓 칸을 읽지 않는다 (null)", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const o = await loadTradeOverview(fakeSb as any, PERIOD, { summaryOnly: true });
    expect(o.market).toBeNull();
    expect(calls.some((c) => c.table === "product_chats" && c.filters.some((f) => f[1] === "trade_flow_status"))).toBe(false);
  });

  it("G-4 — 샘플 상품(진열) 변경이 마켓 운영 기록 대상", () => {
    expect(TRADE_AUDIT_TARGET_TYPES).toContain("trade_showcase_item");
  });
});

describe("R-5 · U-4 · X-2 · G-6 — 주소 넘김·링크", () => {
  it("R-5: /admin/reports?domain=trade → 나머지 주소 값 유지", () => {
    expect(tradeReportsRedirectHref({ domain: "trade", tab: "all", period: "7d", targetId: ALIVE })).toBe(
      `/admin/trade/reports?tab=all&period=7d&targetId=${ALIVE}`
    );
    expect(tradeReportsRedirectHref({ domain: "trade" })).toBe("/admin/trade/reports");
  });

  it("U-4: 옛 거래 상위노출 주소의 userId → 전체 광고 광고주 거름", () => {
    const href = adsConsoleLegacyRedirectHref("/admin/trade/promotions", { tab: "all", userId: ALIVE });
    const u = new URL(href, "http://x");
    expect(u.pathname).toBe("/admin/advertising/ads");
    expect(u.searchParams.get("advertiser")).toBe(ALIVE);
    expect(u.searchParams.get("group")).toBe("promotion");
    expect(u.searchParams.get("domain")).toBe("trade");
  });

  it("G-6: 거래 맥락 회원 링크 = 마켓 판매자·구매자 상세, 다른 영역은 그대로", () => {
    expect(adminUserDetailHref(ALIVE, null, { domain: "trade" })).toBe(`/admin/trade/members/${ALIVE}`);
    expect(adminUserDetailHref(ALIVE)).toBe(`/admin/users/${ALIVE}`);
  });

  it("X-2 구조 확인: /admin/trade-post-ads 는 옛 /admin/trade/promotions 를 거치지 않는다", () => {
    const page = read("app/admin/trade-post-ads/page.tsx");
    expect(page).not.toContain('redirect("/admin/trade/promotions');
    expect(page).toContain('adsConsoleLegacyRedirectHref("/admin/trade/promotions", {})');
  });

  it("G-5·G-6 구조 확인: 거래 활동 제한은 ?status= 별칭 · 문의 화면 거래 링크는 마켓·광고 새 주소", () => {
    expect(read("components/admin/trade/restrictions/TradeRestrictionsPage.tsx")).toContain('qs.get("tab") || qs.get("status")');
    const support = read("components/admin/community/support/AdminCommunitySupportPage.tsx");
    // 최종 감사 L7: 거래 채팅방 = 그 방 상세(roomId)
    expect(support).toContain("`/admin/chats/trade?roomId=${enc}`");
    expect(support).toContain('"/admin/advertising/ads?group=promotion&domain=trade"');
    expect(support).not.toContain("/admin/chats?type=trade");
  });
});

describe("§5-2 — 마켓 메뉴 10묶음 16메뉴", () => {
  it("묶음 순서·메뉴·이름 (메뉴 이름 = 화면 제목)", () => {
    const trade = findAdminMenuByKey(adminMenu, "trade")!;
    const tree = (trade.children ?? []).map((sec) => [sec.key, (sec.children ?? []).map((c) => c.path)]);
    expect(tree).toEqual([
      ["trade-section-ops", ["/admin/trade"]],
      ["trade-section-goods", ["/admin/posts-management", "/admin/menus/trade"]],
      ["trade-section-deals", ["/admin/trade-flow", "/admin/reviews"]],
      ["trade-section-chat", ["/admin/chats/trade"]],
      ["trade-section-moderation", ["/admin/trade/reports", "/admin/trade/restrictions", "/admin/trade/support?type=appeal"]],
      ["trade-section-members", ["/admin/trade/members"]],
      // 어드민 감사 6단계 (§1-3 · §5-6 G11): 광고·홍보 범위판 6 · 포인트 › 충전 신청 1
      [
        "trade-section-promotion",
        ["/admin/trade/ads", "/admin/trade/ads/approvals", "/admin/trade/ads/placements", "/admin/trade/ads/products", "/admin/trade/ads/new", "/admin/trade/events"],
      ],
      ["trade-section-points", ["/admin/trade/points", "/admin/trade/point-charges"]],
      ["trade-section-support", ["/admin/trade/support"]],
      ["trade-section-settings", ["/admin/trade/settings", "/admin/trade/regions", "/admin/trade/showcase"]],
      ["trade-section-records", ["/admin/trade/audit"]],
    ]);
    // 16 + 어드민 감사 6단계 7 (광고·홍보 6 · 충전 신청 1) = 23
    expect(tree.flatMap(([, paths]) => paths as string[])).toHaveLength(23);
    const ko = MESSAGES.ko as Record<string, string>;
    const label = (key: string) => ko[findAdminMenuByKey(adminMenu, key)!.titleKey!];
    expect(label("trade-section-goods")).toBe("거래 물품");
    expect(label("trade-section-deals")).toBe("거래");
    expect(label("chat-trade-flow")).toBe("거래 내역");
    expect(label("menu-trade")).toBe("주제·카테고리");
    expect(label("trade-settings")).toBe("거래 설정");
    expect(label("trade-section-points")).toBe("포인트");
    // M-1 · 채팅 신고 메뉴 삭제 — 옛 주소는 matchPaths
    expect(findAdminMenuByKey(adminMenu, "chat-trade-messenger")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "trade-chat-reports")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "reports-posts")!.matchPaths).toContain("/admin/chats/reported?domain=trade");
    expect(findAdminMenuByKey(adminMenu, "chat-trade")!.matchPaths).toContain("/admin/chats?type=trade");
    // M-6: 공용 운영 기록은 마켓에서 강조하지 않는다
    expect(findAdminMenuByKey(adminMenu, "trade-audit")!.matchPaths ?? []).not.toContain("/admin/audit-logs?target_type=post");
  });
});
