/**
 * R7 목록 표준 — 거래 Admin 목록 API 계약 (가짜 DB).
 * `limit`(20/50/100 만, 그 외 50) · `offset` → `.range(offset, offset+limit-1)` · `total` = DB count(exact) · 고정 상한 제거.
 * 파라미터가 없을 때의 기존 응답(다른 호출자 호환)도 함께 고정한다.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 쓰는 코드를 실행한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Call = {
  table: string;
  selectCols?: string;
  selectOpts?: { count?: string; head?: boolean };
  filters: Array<[string, string, unknown]>;
  range?: [number, number];
  limit?: number;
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
    ilike: filter("ilike"),
    like: filter("like"),
    not: chain((c, op, v) => call.filters.push(["not", String(c), [op, v]])),
    or: chain((v) => call.filters.push(["or", "", v])),
    order: chain(() => undefined),
    limit: chain((n) => {
      call.limit = Number(n);
    }),
    range: chain((f, t) => {
      call.range = [Number(f), Number(t)];
    }),
    maybeSingle: resolve,
    single: resolve,
    then: (ok: (v: Result) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
  });
  return b;
}
type RpcCall = { fn: string; args: Record<string, unknown> };
const rpcCalls: RpcCall[] = [];
let rpcHandler: (c: RpcCall) => Result = () => ({ data: null, error: null });
const fakeSb = {
  from,
  rpc: async (fn: string, args: Record<string, unknown> = {}) => {
    const c = { fn, args };
    rpcCalls.push(c);
    return rpcHandler(c);
  },
};

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
// G-15 (Owner 승인 2026-10-30): 거래 회원 목록 GET = 중앙 회원과 같은 `users` 키 (requireAdminPermission)
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: fakeSb }),
}));
vi.mock("@/lib/admin-community/member-identity", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadAdminMemberIdentityMap: async () => new Map(),
  formatAdminMemberLabel: () => "회원",
}));
vi.mock("@/lib/admin-reviews/batch-nicknames-server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  batchNicknamesByUserIds: async () => ({}),
  batchUserIdentityByUserIds: async () => ({}),
}));
vi.mock("@/lib/env/runtime", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  requireSupabaseEnv: () => ({ ok: true, url: "http://db.local", anonKey: "anon", serviceKey: "service" }),
}));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClient: () => fakeSb,
}));
vi.mock("@/lib/admin/verify-admin-user-server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServiceOrAnonClient: () => fakeSb,
}));

import { parseTradeAdminListPage } from "@/lib/admin/trade-admin/trade-admin-list-page";
import { GET as auditGET } from "@/app/api/admin/trade/audit/route";
import { GET as restrictionsGET } from "@/app/api/admin/trade/restrictions/route";
import { GET as promotionsGET } from "@/app/api/admin/trade/promotions/route";
import { GET as favoriteAuditGET } from "@/app/api/admin/favorite-audit/route";
import { GET as reviewsGET, POST as reviewsPOST } from "@/app/api/admin/transaction-reviews/route";
import { POST as tradeFlowPOST } from "@/app/api/admin/trade-flow/route";
import { POST as tradeCompletionPOST } from "@/app/api/admin/trade-completion/route";
import { GET as regionsGET } from "@/app/api/admin/trade/regions/route";
import { GET as membersGET } from "@/app/api/admin/trade/members/route";
import { GET as reportsGET } from "@/app/api/admin/trade/reports/route";
import { GET as tradePointsGET } from "@/app/api/admin/trade/points/route";
import { ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW } from "@/lib/admin-reviews/admin-transaction-reviews-list";
import {
  applyTradePostsWhere,
  loadTradePostsContext,
  parseTradePostsFilter,
  TRADE_ADMIN_OPEN_REPORT_STATUSES,
  TRADE_POST_HAS_OPEN_REPORT_COLUMN,
} from "@/lib/admin/trade-admin/trade-posts-query";
import { readFileSync } from "node:fs";
import path from "node:path";

const req = (path: string, params: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}?${new URLSearchParams(params).toString()}`);
const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const json = async (res: Response) => (await res.json()) as Record<string, unknown>;
const listCall = (table: string): Call => {
  // 이름 후보 읽기(product_chats seller_id·buyer_id 만 — F3)는 목록 조회가 아니다
  const c = calls.find(
    (x) => x.table === table && x.range && !x.selectOpts?.head && x.selectCols !== "seller_id" && x.selectCols !== "buyer_id"
  );
  if (!c) throw new Error(`no paged select on ${table}`);
  return c;
};

beforeEach(() => {
  calls.length = 0;
  rpcCalls.length = 0;
  handler = () => ({ data: [], error: null, count: 0 });
  rpcHandler = () => ({ data: null, error: null });
});

describe("parseTradeAdminListPage — 20/50/100 만", () => {
  it.each([
    ["20", 20],
    ["50", 50],
    ["100", 100],
    ["10", 50],
    ["1", 50],
    ["500", 50],
    ["", 50],
  ])("limit=%s → %i", (raw, expected) => {
    expect(parseTradeAdminListPage(new URLSearchParams(raw ? { limit: raw } : {})).limit).toBe(expected);
  });
  it("offset 음수·NaN → 0", () => {
    expect(parseTradeAdminListPage(new URLSearchParams({ offset: "-5" })).offset).toBe(0);
    expect(parseTradeAdminListPage(new URLSearchParams({ offset: "abc" })).offset).toBe(0);
    expect(parseTradeAdminListPage(new URLSearchParams({ offset: "40" })).offset).toBe(40);
  });
});

describe("거래 목록 GET — range · total(count exact)", () => {
  it("운영 기록: limit=100&offset=200 → range(200, 299) · total = DB count", async () => {
    handler = (c) => (c.table === "audit_logs" ? { data: [{ id: "a1" }], error: null, count: 1234 } : { data: [], error: null });
    const j = await json(await auditGET(req("/api/admin/trade/audit", { limit: "100", offset: "200", period: "all" })));
    const c = listCall("audit_logs");
    expect(c.range).toEqual([200, 299]);
    expect(c.selectOpts?.count).toBe("exact");
    expect(j.total).toBe(1234);
    expect(j.limit).toBe(100);
    expect(j.offset).toBe(200);
  });

  it("거래 활동 제한: limit=500(허용 밖) → 기본 50 · total = DB count", async () => {
    handler = (c) => (c.table === "sanctions" ? { data: [], error: null, count: 77 } : { data: [], error: null });
    const j = await json(await restrictionsGET(req("/api/admin/trade/restrictions", { status: "all", limit: "500", offset: "0" })));
    expect(listCall("sanctions").range).toEqual([0, 49]);
    expect(j.total).toBe(77);
  });

  it("거래 홍보: limit=20&offset=40 → range(40, 59) · total = DB count", async () => {
    handler = (c) =>
      c.table === "point_promotion_orders" && !c.selectOpts?.head
        ? { data: [], error: null, count: 61 }
        : { data: [], error: null, count: 0 };
    const j = await json(await promotionsGET(req("/api/admin/trade/promotions", { tab: "all", limit: "20", offset: "40" })));
    expect(listCall("point_promotion_orders").range).toEqual([40, 59]);
    expect(j.total).toBe(61);
  });

  it("찜 기록: limit=10(허용 밖) → 기본 50", async () => {
    handler = (c) => (c.table === "favorite_audit_log" ? { data: [], error: null, count: 3 } : { data: [], error: null });
    const j = await json(await favoriteAuditGET(new Request("http://localhost/api/admin/favorite-audit?limit=10&offset=0")));
    expect(listCall("favorite_audit_log").range).toEqual([0, 49]);
    expect(j.total).toBe(3);
  });
});

describe("거래 후기 /api/admin/transaction-reviews — 500건 고정 상한 제거", () => {
  it("GET limit=20&offset=20 → DB range(20, 39) · total = DB count · .limit(500) 없음", async () => {
    handler = (c) =>
      c.table === "transaction_reviews"
        ? {
            data: [
              {
                id: "r1",
                product_id: "p1",
                room_id: null,
                reviewer_id: "u1",
                reviewee_id: "u2",
                role_type: "buyer_to_seller",
                public_review_type: "good",
                created_at: "2026-10-20T00:00:00Z",
              },
            ],
            error: null,
            count: 812,
          }
        : { data: null, error: null };
    const j = await json(await reviewsGET(req("/api/admin/transaction-reviews", { limit: "20", offset: "20" })));
    const c = listCall("transaction_reviews");
    expect(c.range).toEqual([20, 39]);
    expect(c.limit).toBeUndefined();
    expect(c.selectOpts?.count).toBe("exact");
    expect(j.total).toBe(812);
    expect((j.reviews as unknown[]).length).toBe(1);
  });

  it("채팅(거래) 번호 일부 검색 — 검색 뷰 room_id_text 부분 일치 (room_id 전량 읽기 없음 · 최대 행 수에 안 잘림)", async () => {
    await reviewsGET(req("/api/admin/transaction-reviews", { q: "2F30-AA" }));
    const list = calls.find((c) => c.table === ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW && c.range);
    const or = list?.filters.find((f) => f[0] === "or")?.[2] as string;
    expect(or).toContain("room_id_text.ilike.%2F30-AA%");
    expect(calls.some((c) => c.table === "transaction_reviews" && c.selectCols === "room_id")).toBe(false);
  });

  it("필터는 DB 조건으로 — 평가 type=good · 역할 seller_to_buyer (재감사 v2 V-2: 1~5점 거름 제거)", async () => {
    await reviewsGET(req("/api/admin/transaction-reviews", { type: "good", role: "seller_to_buyer", rating: "2" }));
    const c = listCall("transaction_reviews");
    expect(c.filters).toContainEqual(["eq", "public_review_type", "good"]);
    expect(c.filters).toContainEqual(["eq", "role_type", "seller_to_buyer"]);
    expect(c.range).toEqual([0, 49]);
    // 옛 rating 값은 무시된다 (2점이라고 0건이 되지 않는다)
    expect(c.filters.some((f) => f[1] === "public_review_type" && f[2] !== "good")).toBe(false);
  });

  it("상태 hidden = 관리자 숨김 칸 실제 조회 (재감사 v2 V-1) · 목록 칸에 is_hidden_by_admin · 탭 건수", async () => {
    handler = (c) => {
      if (c.table !== "transaction_reviews") return { data: null, error: null };
      if (c.selectOpts?.head) {
        const hidden = c.filters.find((f) => f[1] === "is_hidden_by_admin");
        const disputed = c.filters.some((f) => f[1] === "rating_status");
        return { data: null, error: null, count: disputed ? 1 : hidden ? (hidden[2] ? 2 : 28) : 30 };
      }
      return { data: [], error: null, count: 2 };
    };
    const j = await json(await reviewsGET(req("/api/admin/transaction-reviews", { status: "hidden" })));
    const c = listCall("transaction_reviews");
    expect(c.filters).toContainEqual(["eq", "is_hidden_by_admin", true]);
    expect(c.selectCols).toContain("is_hidden_by_admin");
    expect(j.total).toBe(2);
    expect(j.counts).toEqual({ all: 30, visible: 28, hidden: 2, disputed: 1 });
  });

  it("검색 중 숨김 탭 — 검색 뷰에 숨김 칸이 없어 숨김 후기 id 로 거른다 · 행 상태 보강", async () => {
    handler = (c) => {
      if (c.table === "transaction_reviews") return { data: [{ id: "h1" }], error: null };
      if (c.table === ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW && !c.selectOpts?.head) {
        return {
          data: [{ id: "h1", product_id: "p1", room_id: null, reviewer_id: "u1", reviewee_id: "u2", role_type: "buyer_to_seller", public_review_type: "bad", created_at: "2026-10-20T00:00:00Z" }],
          error: null,
          count: 1,
        };
      }
      return { data: null, error: null, count: 0 };
    };
    const j = await json(await reviewsGET(req("/api/admin/transaction-reviews", { status: "hidden", q: "kim" })));
    const c = listCall(ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW);
    expect(c.filters).toContainEqual(["in", "id", ["h1"]]);
    expect(c.selectCols).not.toContain("is_hidden_by_admin");
    expect((j.reviews as { reviewStatus: string }[])[0].reviewStatus).toBe("hidden");
  });

  it("POST 상세(reviewId)는 그대로 — 목록 페이지 조회 없음", async () => {
    handler = () => ({ data: null, error: null });
    const j = await json(await reviewsPOST(post("/api/admin/transaction-reviews", { reviewId: "r1" })));
    expect(j.review).toBeNull();
    expect(calls.find((c) => c.table === "transaction_reviews")?.range).toBeUndefined();
  });
});

describe("거래 내역 /api/admin/trade-flow — 재감사 v2 F-1·F-2·F-6", () => {
  const headCount = (c: Call): number => {
    const st = c.filters.find((f) => f[1] === "trade_flow_status")?.[2] as string[] | undefined;
    if (!st) return 490;
    if (st.includes("dispute")) return 1;
    if (st.includes("buyer_confirmed")) return 65;
    if (st.includes("archived")) return 83;
    return 341;
  };

  it("탭·서버 페이지·탭 건수·신뢰 기록 페이지 · 후기 목록은 읽지 않는다", async () => {
    handler = (c) => {
      if (c.table === "product_chats") return { data: [], error: null, count: c.selectOpts?.head ? headCount(c) : 1 };
      if (c.table === "reputation_logs") return { data: [], error: null, count: 33 };
      return { data: [], error: null, count: 9 };
    };
    const j = await json(
      await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 100, offset: 300, tab: "dispute", logsLimit: 50, logsOffset: 0 }))
    );
    const list = listCall("product_chats");
    expect(list.range).toEqual([300, 399]);
    expect(list.filters).toContainEqual(["in", "trade_flow_status", ["dispute"]]);
    expect(listCall("reputation_logs").range).toEqual([0, 49]);
    expect(j.sessionsTotal).toBe(1);
    expect(j.counts).toEqual({ in_progress: 341, completed: 65, dispute: 1, archived: 83, all: 490 });
    expect(j.logsTotal).toBe(33);
    expect(j.soldNoBuyerCount).toBe(9);
    expect(calls.some((c) => c.table === "transaction_reviews" && c.range)).toBe(false);
    expect(j.transactionReviews).toBeUndefined();
  });

  it("거래글 딥링크 postId 는 DB 조건 · 기본 탭 = 전체 (상태 조건 없음)", async () => {
    await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 20, offset: 0, postId: "post-1" }));
    const list = listCall("product_chats");
    expect(list.filters).toContainEqual(["eq", "post_id", "post-1"]);
    expect(list.filters.some((f) => f[1] === "trade_flow_status")).toBe(false);
  });

  it("본문이 비면 진행 중 탭(chatting·seller_marked_done) · 50건", async () => {
    await tradeFlowPOST(post("/api/admin/trade-flow", {}));
    const list = listCall("product_chats");
    expect(list.range).toEqual([0, 49]);
    expect(list.filters).toContainEqual(["in", "trade_flow_status", ["chatting", "seller_marked_done"]]);
  });

  it("행: 판매자·구매자 닉네임 · 탈퇴 회원(profiles 없음) · 주제 · 후기 · 신고(거래방 우선 한 방 — 링크 목록과 같음)", async () => {
    handler = (c) => {
      if (c.table === "product_chats")
        return c.selectOpts?.head
          ? { data: null, error: null, count: 1 }
          : {
              data: [
                {
                  id: "pc1",
                  post_id: "p1",
                  seller_id: "s1",
                  buyer_id: "b-gone",
                  trade_flow_status: "dispute",
                  seller_completed_at: "2026-06-08T02:00:00Z",
                  buyer_confirmed_at: null,
                  community_messenger_room_id: "cm1",
                },
              ],
              error: null,
              count: 1,
            };
      if (c.table === "categories") return { data: [{ id: "cat1", name: "중고차" }], error: null };
      if (c.table === "posts") return { data: [{ id: "p1", title: "Selling · Wagon", trade_category_id: "cat1" }], error: null };
      if (c.table === "profiles") return { data: [{ id: "s1", display_name: "Lyn Kim", nickname: null, username: null }], error: null };
      if (c.table === "transaction_reviews")
        return { data: [{ room_id: "pc1", role_type: "buyer_to_seller", public_review_type: "bad", is_hidden_by_admin: true }], error: null };
      if (c.table === "reports")
        return { data: [{ id: "r1", room_id: "pc1", status: "rejected" }, { id: "r2", room_id: "cm1", status: "pending" }], error: null };
      return { data: [], error: null, count: 0 };
    };
    const j = await json(await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 20, tab: "dispute" })));
    const row = (j.sessions as Record<string, unknown>[])[0];
    expect(row.postTitle).toBe("Selling · Wagon");
    expect(row.categoryName).toBe("중고차");
    expect(row.seller).toEqual({ id: "s1", label: "Lyn Kim", withdrawn: false });
    expect(row.buyer).toEqual({ id: "b-gone", label: "", withdrawn: true });
    expect(row.reviews).toEqual([{ role: "buyer_to_seller", type: "bad", hidden: true }]);
    // 신고 칸 = 링크(거래 채팅 탭 target=한 방)가 여는 목록과 같은 한 방 기준 — 거래방(구매자 문제 신고) 우선 (재검토 2)
    expect(row.reportTargetId).toBe("pc1");
    expect(row.reportCount).toBe(1);
    expect(row.messengerRoomId).toBe("cm1");
    // 채팅 신고 큐와 같은 원천: reports 는 채팅 대상(chat_room·chat_message)만, room_id 또는 target_id 일치
    const rep = calls.find((c) => c.table === "reports");
    expect(rep?.filters).toContainEqual(["in", "target_type", ["chat_room", "chat_message"]]);
    expect(calls.some((c) => c.table === "chat_reports")).toBe(true);
    // 메신저 방 cm1 이 거래 방(chat_domain=trade)인지 먼저 본다 — 이 가짜 DB 에서는 아니므로 메신저 신고는 읽지 않는다
    expect(calls.find((c) => c.table === "community_messenger_rooms")?.filters).toContainEqual(["eq", "chat_domain", "trade"]);
    expect(calls.some((c) => c.table === "community_messenger_reports")).toBe(false);
  });

  const dealRow = {
    id: "pc1", post_id: "p1", seller_id: "s1", buyer_id: "b1", created_at: "2026-06-08T01:00:00Z", updated_at: "2026-06-08T02:00:00Z",
    trade_flow_status: "dispute", seller_completed_at: null, buyer_confirmed_at: null, community_messenger_room_id: "cm1",
  };
  const dealHandler = (extra: (c: Call) => Result | null) => (c: Call): Result => {
    const e = extra(c);
    if (e) return e;
    if (c.table === "product_chats") return c.selectOpts?.head ? { data: null, error: null, count: 1 } : { data: [dealRow], error: null, count: 1 };
    return { data: [], error: null, count: 0 };
  };

  it("신고가 메신저 방(거래 방)에만 있으면 그 방 기준 — 숫자와 링크 target 이 같은 방", async () => {
    handler = dealHandler((c) => {
      if (c.table === "community_messenger_rooms") return { data: [{ id: "cm1" }], error: null };
      if (c.table === "community_messenger_reports") return { data: [{ id: "m1", room_id: "cm1" }, { id: "m2", room_id: "cm1" }], error: null };
      return null;
    });
    const j = await json(await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 20, tab: "dispute" })));
    const row = (j.sessions as Record<string, unknown>[])[0];
    expect(row.reportTargetId).toBe("cm1");
    expect(row.reportCount).toBe(2);
  });

  it("D-3: 통합 신고의 방이 옛 거래 채팅방(chat_rooms item_trade)이면 거래 신고로 센다 · 거래 방이 아니면 빼고 센다", async () => {
    const rep = { data: [{ id: "r9", room_id: "cr1", target_id: "pc1", target_type: "chat_room" }], error: null };
    handler = dealHandler((c) => {
      if (c.table === "reports") return rep;
      if (c.table === "chat_rooms") return { data: [{ id: "cr1" }], error: null };
      return null;
    });
    let row = ((await json(await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 20, tab: "dispute" })))).sessions as Record<string, unknown>[])[0];
    expect(row.reportCount).toBe(1);
    expect(row.reportTargetId).toBe("pc1");
    handler = dealHandler((c) => (c.table === "reports" ? rep : null));
    row = ((await json(await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 20, tab: "dispute" })))).sessions as Record<string, unknown>[])[0];
    expect(row.reportCount).toBe(0);
  });

  it("신고 원천 읽기가 실패하면 0 이 아니라 「확인 불가」(null)", async () => {
    handler = dealHandler((c) => (c.table === "chat_reports" ? { data: null, error: { message: "denied" } } : null));
    const j = await json(await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 20, tab: "dispute" })));
    const row = (j.sessions as Record<string, unknown>[])[0];
    expect(row.reportCount).toBeNull();
  });

  it("주제·제목 거름 → 거래글 id 로 in · 판매자 이름 → profiles 후보 · 기간 = 판매자 완료 PHT", async () => {
    handler = (c) => {
      if (c.table === "posts" && !c.selectOpts?.head) return { data: [{ id: "p9" }], error: null };
      if (c.table === "profiles") return { data: [{ id: "s9" }], error: null };
      // 추가 감사 F3: 이름 후보 = 판매자로 거래 채팅에 나온 회원 (product_chats.seller_id)
      if (c.table === "product_chats" && c.selectCols === "seller_id") return { data: [{ seller_id: "s9" }, { seller_id: "s8" }], error: null };
      return { data: [], error: null, count: 0 };
    };
    await tradeFlowPOST(
      post("/api/admin/trade-flow", { limit: 20, tab: "all", categoryId: "cat1", q: "wagon", seller: "lyn", from: "2026-06-01", to: "2026-06-30" })
    );
    // 이름 확인은 거래 참여 판매자 안에서만 (전체 회원 상한 100명 없음)
    const profQ = calls.find((c) => c.table === "profiles" && c.filters.some((f) => f[0] === "in"));
    expect(profQ?.filters).toContainEqual(["in", "id", ["s9", "s8"]]);
    expect(profQ?.limit).toBeUndefined();
    const postQ = calls.find((c) => c.table === "posts" && c.filters.some((f) => f[1] === "trade_category_id"));
    expect(postQ?.filters).toContainEqual(["eq", "trade_category_id", "cat1"]);
    expect(postQ?.filters).toContainEqual(["ilike", "title", "%wagon%"]);
    const list = listCall("product_chats");
    expect(list.filters).toContainEqual(["in", "post_id", ["p9"]]);
    expect(list.filters).toContainEqual(["in", "seller_id", ["s9"]]);
    expect(list.filters).toContainEqual(["gte", "seller_completed_at", "2026-05-31T16:00:00.000Z"]);
    expect(list.filters).toContainEqual(["lt", "seller_completed_at", "2026-06-30T16:00:00.000Z"]);
  });

  it("거름 후보가 0건이면 product_chats 를 읽지 않고 0건", async () => {
    handler = () => ({ data: [], error: null, count: 0 });
    const j = await json(await tradeFlowPOST(post("/api/admin/trade-flow", { limit: 20, q: "없는제목" })));
    expect(calls.some((c) => c.table === "product_chats")).toBe(false);
    expect(j.sessionsTotal).toBe(0);
  });
});

describe("구매자 확인 /api/admin/trade-completion — 서버 페이지", () => {
  it("본문 limit=50&offset=50 → range(50, 99) · total = DB count", async () => {
    handler = (c) => (c.table === "product_chats" ? { data: [], error: null, count: 401 } : { data: [], error: null });
    const j = await json(await tradeCompletionPOST(post("/api/admin/trade-completion", { limit: 50, offset: 50 })));
    expect(listCall("product_chats").range).toEqual([50, 99]);
    expect(j.total).toBe(401);
  });

  it("본문이 없으면 기존 응답 (최근 400건)", async () => {
    const j = await json(await tradeCompletionPOST(post("/api/admin/trade-completion", {})));
    expect(listCall("product_chats").range).toEqual([0, 399]);
    expect(j.total).toBeUndefined();
  });
});

describe("R7 잔여 — 거래 지역 /api/admin/trade/regions (DB 집계 RPC)", () => {
  const rpcRows = [{ lgu_id: "L1", name: "City", posts: 3, selling: 1, reserved: 1, sold: 1, hidden: 0, sellers: 2, open_reports: 1, active_promotions: 0 }];

  it("limit=50&offset=50 → admin_trade_region_stats(p_limit 50, p_offset 50) · total = RPC total · posts 5000건 읽기 없음", async () => {
    rpcHandler = () => ({ data: { ok: true, total: 261, post_total: 9000, rows: rpcRows }, error: null });
    const res = await regionsGET(req("/api/admin/trade/regions", { period: "all", limit: "50", offset: "50" }));
    const j = await json(res);
    expect(res.status).toBe(200);
    expect(rpcCalls).toEqual([
      { fn: "admin_trade_region_stats", args: { p_from: null, p_to: null, p_limit: 50, p_offset: 50 } },
    ]);
    expect(j.total).toBe(261);
    expect(j.post_total).toBe(9000);
    expect(j.limit).toBe(50);
    expect(j.offset).toBe(50);
    expect(j.rows).toEqual(rpcRows);
    expect(calls.some((c) => c.table === "posts" || c.limit === 5000)).toBe(false);
  });

  it("limit 없음(거래글 화면 지역 선택 목록) → 지역 행 전체 (p_limit null) · 기존 rows 모양", async () => {
    rpcHandler = () => ({ data: { ok: true, total: 1, post_total: 3, rows: rpcRows }, error: null });
    const j = await json(await regionsGET(req("/api/admin/trade/regions")));
    expect(rpcCalls[0].args).toMatchObject({ p_limit: null, p_offset: 0 });
    expect(j.rows).toEqual(rpcRows);
    expect(j.limit).toBeUndefined();
  });

  it("기간(from/to) → RPC 의 [p_from, p_to)", async () => {
    rpcHandler = () => ({ data: { ok: true, total: 0, post_total: 0, rows: [] }, error: null });
    await regionsGET(req("/api/admin/trade/regions", { from: "2026-10-01", to: "2026-10-20", limit: "20" }));
    expect(typeof rpcCalls[0].args.p_from).toBe("string");
    expect(typeof rpcCalls[0].args.p_to).toBe("string");
    expect(rpcCalls[0].args.p_limit).toBe(20);
  });

  it("RPC 미적용 → 503 rpc_missing (413 too_many_rows 없음)", async () => {
    rpcHandler = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const res = await regionsGET(req("/api/admin/trade/regions", { limit: "20" }));
    expect(res.status).toBe(503);
    expect((await json(res)).error).toBe("rpc_missing");
  });
});

describe("R7 잔여 — 거래 회원 /api/admin/trade/members (DB RPC)", () => {
  it("tab·q·limit·offset → admin_trade_members 인자 · total/tabCounts = RPC · posts·chat_rooms 10000건 훑기 없음", async () => {
    rpcHandler = () => ({
      data: {
        ok: true,
        total: 12345,
        tab_counts: { all: 20000, restricted: 12345, suspended: 7 },
        rows: [{ user_id: "u1", account_status: "active", post_count: 3, buyer_chat_count: 2, trade_restrictions: ["chat"] }],
      },
      error: null,
    });
    handler = (c) => (c.table === "reports" ? { data: [{ target_id: "u1" }, { target_id: "u1" }], error: null } : { data: [], error: null });
    const j = await json(
      await membersGET(req("/api/admin/trade/members", { tab: "restricted", q: "kim", limit: "100", offset: "200" }))
    );
    expect(rpcCalls).toEqual([
      { fn: "admin_trade_members", args: { p_tab: "restricted", p_q: "kim", p_user_id: null, p_limit: 100, p_offset: 200 } },
    ]);
    expect(j.total).toBe(12345);
    expect(j.limit).toBe(100);
    expect(j.offset).toBe(200);
    expect(j.capped).toBe(false);
    expect(j.tabCounts).toEqual({ all: 20000, restricted: 12345, suspended: 7 });
    expect(j.rows).toEqual([
      {
        user_id: "u1",
        label: "회원",
        account_status: "active",
        post_count: 3,
        buyer_chat_count: 2,
        trade_restrictions: ["chat"],
        open_user_reports: 2,
      },
    ]);
    expect(calls.some((c) => c.table === "posts" || c.table === "chat_rooms" || c.table === "profiles")).toBe(false);
    expect(calls.some((c) => c.limit === 10000)).toBe(false);
    // 회원 신고는 현재 페이지 회원만
    expect(calls.find((c) => c.table === "reports")?.filters).toContainEqual(["in", "target_id", ["u1"]]);
  });

  it("상세 머리말 userId&limit=1 · 회원 검색 q&limit=20 (다른 호출자) → 같은 응답 모양", async () => {
    const U = "6b1e2f30-aaaa-4bbb-8ccc-0123456789ab";
    rpcHandler = () => ({ data: { ok: true, total: 1, tab_counts: { all: 1, restricted: 0, suspended: 0 }, rows: [] }, error: null });
    const j = await json(await membersGET(req("/api/admin/trade/members", { userId: U, limit: "1" })));
    expect(rpcCalls[0].args).toMatchObject({ p_tab: "all", p_user_id: U, p_q: null, p_limit: 50 });
    expect(Object.keys(j).sort()).toEqual(["capped", "limit", "offset", "ok", "rows", "tabCounts", "total"]);
    await membersGET(req("/api/admin/trade/members", { q: "abc", limit: "20" }));
    expect(rpcCalls[1].args).toMatchObject({ p_q: "abc", p_limit: 20 });
  });

  it("잘못된 tab → 400 (RPC 호출 없음)", async () => {
    const res = await membersGET(req("/api/admin/trade/members", { tab: "x" }));
    expect(res.status).toBe(400);
    expect(rpcCalls.length).toBe(0);
  });
});

describe("R7 잔여 — 거래 신고 sellerId (판매자 거래글 2000건 후보 제거)", () => {
  const SELLER = "6b1e2f30-aaaa-4bbb-8ccc-0123456789ab";

  it("sellerId → 조회 뷰 admin_trade_reports_v 에서 작성자 열 조건 · range · count · posts .limit(2000) 없음", async () => {
    handler = (c) => (c.table === "admin_trade_reports_v" && !c.selectOpts?.head ? { data: [], error: null, count: 3001 } : { data: [], error: null, count: 0 });
    const j = await json(await reportsGET(req("/api/admin/trade/reports", { sellerId: SELLER, tab: "all", limit: "20", offset: "20" })));
    const list = listCall("admin_trade_reports_v");
    expect(list.range).toEqual([20, 39]);
    expect(list.selectOpts?.count).toBe("exact");
    const or = list.filters.find((f) => f[0] === "or")?.[2] as string;
    expect(or).toBe(
      `and(target_type.eq.user,target_id.eq.${SELLER}),product_post_user_id.eq.${SELLER},target_post_user_id.eq.${SELLER}`
    );
    expect(j.total).toBe(3001);
    expect(calls.some((c) => c.table === "posts" && c.limit === 2000)).toBe(false);
    expect(calls.some((c) => c.table === "reports")).toBe(false);
  });

  it("sellerId 없으면 기존대로 reports 테이블", async () => {
    await reportsGET(req("/api/admin/trade/reports", { tab: "open", limit: "50" }));
    expect(listCall("reports").range).toEqual([0, 49]);
    expect(calls.some((c) => c.table === "admin_trade_reports_v")).toBe(false);
  });
});

describe("R7 잔여 — 거래글 「신고 접수」 탭 (대기 신고 2000건 후보 제거)", () => {
  it("reported 탭 = 계산 열 admin_trade_post_has_open_report = true (id in(...) 없음)", async () => {
    const parsed = parseTradePostsFilter(new URLSearchParams());
    if (!parsed.ok) throw new Error("filter");
    const q = applyTradePostsWhere(from("posts"), "reported", parsed.filter, {
      activeTradeCategoryIds: [],
      allTradeCategoryIds: [],
      legacyLguPairs: [],
    });
    await q;
    const c = calls[calls.length - 1];
    expect(c.table).toBe("posts");
    expect(c.filters).toContainEqual(["eq", TRADE_POST_HAS_OPEN_REPORT_COLUMN, true]);
    expect(c.filters.some((f) => f[0] === "in" && f[1] === "id")).toBe(false);
  });

  it("loadTradePostsContext 는 신고를 미리 읽지 않는다 (.limit(2000) 없음)", async () => {
    const r = await loadTradePostsContext(fakeSb as never);
    expect(r.ok).toBe(true);
    expect(calls.some((c) => c.table === "reports")).toBe(false);
    expect(calls.some((c) => c.limit === 2000)).toBe(false);
  });

  it("마이그레이션 계산 열의 대기 신고 상태 = TRADE_ADMIN_OPEN_REPORT_STATUSES", () => {
    const sql = readFileSync(
      path.resolve(__dirname, "../../../../supabase/migrations/20270601150000_r7_trade_admin_aggregate_rpcs.sql"),
      "utf8"
    );
    const fn = sql.slice(sql.indexOf("function public.admin_trade_post_has_open_report"));
    const statuses = /r\.status in \(([^)]*)\)/.exec(fn)?.[1] ?? "";
    expect(statuses.split(",").map((x) => x.trim().replace(/'/g, ""))).toEqual([...TRADE_ADMIN_OPEN_REPORT_STATUSES]);
  });
});

describe("R7 잔여 — 거래 후기 검색 (제목·닉네임 200건 후보 제거)", () => {
  it("q → 검색 뷰 열 조건 (post_title · 작성자/대상 닉네임·표시명·아이디) · posts/profiles 후보 조회 없음", async () => {
    await reviewsGET(req("/api/admin/transaction-reviews", { q: "kim", limit: "20", offset: "40" }));
    const c = listCall(ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW);
    expect(c.range).toEqual([40, 59]);
    const or = c.filters.find((f) => f[0] === "or")?.[2] as string;
    for (const col of [
      "review_comment",
      "post_title",
      "reviewer_nickname",
      "reviewer_display_name",
      "reviewer_username",
      "reviewee_nickname",
      "reviewee_display_name",
      "reviewee_username",
    ]) {
      expect(or).toContain(`${col}.ilike.%kim%`);
    }
    expect(or).not.toContain(".in.(");
    expect(calls.some((c2) => c2.table === "profiles" || c2.limit === 200)).toBe(false);
  });
});

describe("R7 잔여 — 거래 활동 제한 닉네임 검색 (200명 후보 제거)", () => {
  it("q → 조회 뷰 admin_trade_sanctions_v 의 user_nickname ilike · profiles .limit(200) 없음", async () => {
    handler = (c) => (c.table === "admin_trade_sanctions_v" ? { data: [], error: null, count: 450 } : { data: [], error: null });
    const j = await json(await restrictionsGET(req("/api/admin/trade/restrictions", { status: "all", q: "kim_1", limit: "100", offset: "100" })));
    const c = listCall("admin_trade_sanctions_v");
    expect(c.range).toEqual([100, 199]);
    expect(c.filters).toContainEqual(["ilike", "user_nickname", "%kim\\_1%"]);
    expect(c.filters).toContainEqual(["eq", "scope", "trade"]);
    expect(j.total).toBe(450);
    expect(calls.some((x) => x.table === "profiles" || x.limit === 200)).toBe(false);
  });

  it("q 없으면 기존대로 sanctions 테이블 (userId 는 eq)", async () => {
    const U = "6b1e2f30-aaaa-4bbb-8ccc-0123456789ab";
    await restrictionsGET(req("/api/admin/trade/restrictions", { status: "all", userId: U }));
    const c = listCall("sanctions");
    expect(c.filters).toContainEqual(["eq", "user_id", U]);
    expect(calls.some((x) => x.table === "admin_trade_sanctions_v")).toBe(false);
  });
});

describe("거래 포인트 원장 /api/admin/trade/points — 홍보 주문 500건·합계 5,000행 상한 제거", () => {
  it("RPC 한 번 (p_domain=trade · 유형·회원·종류·기간 · limit/offset) · total·합계 = RPC 값 · 홍보 주문 id 사전 조회 없음", async () => {
    rpcHandler = () => ({
      data: {
        total: 812,
        sums: { count: 812, amount_in: 900, amount_out: -300 },
        rows: [{ id: "l1", user_id: null, entry_type: "spend", amount: -10, balance_after: 5, related_type: "promotion_order", related_id: "hold:o1", description: null, actor_type: null, created_at: "2026-10-20T00:00:00Z" }],
      },
      error: null,
    });
    const j = await json(await tradePointsGET(req("/api/admin/trade/points", { period: "all", limit: "20", offset: "40", entryType: "spend" })));
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe("admin_point_ledger_domain_page");
    expect(rpcCalls[0].args).toMatchObject({
      p_domain: "trade",
      // 재감사 v2 G-3: 관리자 지급 줄은 RPC 에서 빼고(영역 구분 불가) 마켓 줄만 따로 읽어 병합
      p_related_types: ["promotion_order", "trade_post_ad"],
      p_entry_type: "spend",
      p_limit: 20,
      p_offset: 40,
    });
    expect(j.total).toBe(812);
    expect(j.sums).toEqual({ count: 812, amountIn: 900, amountOut: -300 });
    expect(j.promoOrderIdCapped).toBe(false);
    expect((j.rows as unknown[]).length).toBe(1);
    expect(calls.some((c) => c.table === "point_promotion_orders")).toBe(false);
    const ledger = calls.filter((c) => c.table === "point_ledger");
    expect(ledger).toHaveLength(1);
    expect(ledger[0].filters).toContainEqual(["eq", "related_type", "admin_manual"]);
    expect(ledger[0].filters).toContainEqual(["like", "related_id", "trade:%"]);
    expect(ledger[0].filters).toContainEqual(["eq", "entry_type", "spend"]);
  });
});

describe("재감사 v2 G-3 — 마켓 포인트 원장에 다른 곳 관리자 지급이 섞이지 않음", () => {
  const manualRow = (id: string, at: string, relatedId: string, amount: number) => ({
    id,
    user_id: null,
    entry_type: amount >= 0 ? "admin_credit" : "admin_debit",
    amount,
    balance_after: 0,
    related_type: "admin_manual",
    related_id: relatedId,
    description: "r",
    actor_type: "admin",
    actor_id: null,
    created_at: at,
  });

  it("전체: RPC(홍보 주문·이전 광고) + 마켓 지급 줄만 병합 — 공통 지급(admin_point:)은 DB 거름으로 빠짐 · 합계·건수 더함", async () => {
    rpcHandler = () => ({
      data: {
        total: 2,
        sums: { count: 2, amount_in: 0, amount_out: -30 },
        sums_by_kind: [{ entry_type: "spend", related_type: "promotion_order", hold_captured: false, amount_in: 0, amount_out: -30, count: 2 }],
        rows: [
          { id: "p2", user_id: null, entry_type: "spend", amount: -10, balance_after: 0, related_type: "promotion_order", related_id: "o2", description: null, actor_type: null, created_at: "2026-12-02T03:00:00Z" },
          { id: "p1", user_id: null, entry_type: "spend", amount: -20, balance_after: 0, related_type: "promotion_order", related_id: "o1", description: null, actor_type: null, created_at: "2026-12-01T03:00:00Z" },
        ],
      },
      error: null,
    });
    handler = (c) =>
      c.table === "point_ledger"
        ? { data: [manualRow("m1", "2026-12-01T12:00:00Z", "trade:k1", 100)], error: null, count: 1 }
        : { data: [], error: null, count: 0 };
    const j = await json(await tradePointsGET(req("/api/admin/trade/points", { period: "all", limit: "20" })));
    expect((j.rows as Array<{ id: string }>).map((r) => r.id)).toEqual(["p2", "m1", "p1"]);
    expect(j.total).toBe(3);
    expect(j.sums).toEqual({ count: 3, amountIn: 100, amountOut: -30 });
    expect((j.buckets as { grant: number }).grant).toBe(100);
  });

  it("유형 「관리자 지급(마켓)」 = related_id trade: 줄만 · RPC 호출 없음", async () => {
    handler = (c) =>
      c.table === "point_ledger"
        ? { data: [manualRow("m1", "2026-12-01T12:00:00Z", "trade:k1", 50)], error: null, count: 1 }
        : { data: [], error: null, count: 0 };
    const j = await json(await tradePointsGET(req("/api/admin/trade/points", { period: "all", type: "admin_manual" })));
    expect(rpcCalls).toHaveLength(0);
    const ledger = calls.filter((c) => c.table === "point_ledger");
    expect(ledger[0].filters).toContainEqual(["like", "related_id", "trade:%"]);
    expect(j.total).toBe(1);
    expect(j.sums).toEqual({ count: 1, amountIn: 50, amountOut: 0 });
  });

  it("유형 「영역 없음」 = trade: 로 시작하지 않는 관리자 지급 줄(그 전 기록·공통 지급)", async () => {
    handler = (c) =>
      c.table === "point_ledger"
        ? { data: [manualRow("u1", "2026-11-01T12:00:00Z", "admin_point:x", 70)], error: null, count: 1 }
        : { data: [], error: null, count: 0 };
    const j = await json(await tradePointsGET(req("/api/admin/trade/points", { period: "all", type: "admin_manual_unscoped" })));
    expect(rpcCalls).toHaveLength(0);
    const ledger = calls.filter((c) => c.table === "point_ledger");
    expect(ledger[0].filters).toContainEqual(["or", "", 'related_id.is.null,related_id.not.like."trade:*"']);
    expect((j.rows as Array<{ id: string }>).map((r) => r.id)).toEqual(["u1"]);
  });
});
