/**
 * 어드민 마켓 최종 감사 W2 — 거래 되돌리기·완료 확정·거래 내역 목록 (가짜 DB, 동작 시험).
 * D4 대상 거래만·다른 완료 거래 409·현재 상태 조건 · D5 글 단계 = DB 함수 · D16 구매자 일치·구매자 알림 · D18 되돌리기 상태 목록 ·
 * M3 구매자 확정 대기 · D14 trust_events · D15 회원 읽기 실패 = 오류 · B4 이름 검색 함수 · B5 상한·묶음 · 회원 읽기 1회 · D6 라벨 · E4 오류 문구.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Call = {
  table: string;
  op: "select" | "update" | "insert" | "delete";
  selectCols?: string;
  selectOpts?: { count?: string; head?: boolean };
  payload?: unknown;
  filters: Array<[string, string, unknown]>;
  range?: [number, number];
  limit?: number;
};
type Result = { data: unknown; error: unknown; count?: number | null };
type RpcCall = { fn: string; args: Record<string, unknown> };

const calls: Call[] = [];
const rpcCalls: RpcCall[] = [];
let handler: (c: Call) => Result = () => ({ data: null, error: null });
let rpcHandler: (c: RpcCall) => Result = () => ({ data: { ok: true }, error: null });
const notifications: Array<Record<string, unknown>> = [];

function from(table: string) {
  const call: Call = { table, op: "select", filters: [] };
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
      if (call.op === "select") {
        call.selectCols = String(cols ?? "*");
        call.selectOpts = (opts ?? {}) as Call["selectOpts"];
      }
    }),
    update: chain((p) => {
      call.op = "update";
      call.payload = p;
    }),
    insert: chain((p) => {
      call.op = "insert";
      call.payload = p;
    }),
    delete: chain(() => {
      call.op = "delete";
    }),
    eq: filter("eq"),
    neq: filter("neq"),
    in: filter("in"),
    is: filter("is"),
    gte: filter("gte"),
    lt: filter("lt"),
    ilike: filter("ilike"),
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
const fakeSb = {
  from,
  rpc: async (fn: string, args: Record<string, unknown> = {}) => {
    const c = { fn, args };
    rpcCalls.push(c);
    return rpcHandler(c);
  },
};

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fakeSb }),
}));
vi.mock("@/lib/admin/verify-admin-user-server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServiceOrAnonClient: () => fakeSb,
}));
vi.mock("@/lib/env/runtime", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  requireSupabaseEnv: () => ({ ok: true, url: "http://db.local", anonKey: "anon", serviceKey: "service" }),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async (k: string) => k }));
vi.mock("@/lib/trust/trust-event-ledger", () => ({
  reverseTrustEvent: async () => undefined,
  recomputeMemberTrustSnapshot: async () => undefined,
}));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradePostDetailSharedCache: () => undefined }));
vi.mock("@/lib/trade/ops-trade-policy", () => ({
  fetchOpsTradePolicy: async () => ({ buyerReviewDeadlineDays: 14 }),
  reviewDeadlineIsoFromNow: () => "2026-12-16T00:00:00.000Z",
}));
vi.mock("@/lib/notifications/append-user-notification", () => ({
  appendUserNotification: async (_sb: unknown, n: Record<string, unknown>) => {
    notifications.push(n);
  },
}));
vi.mock("@/lib/notifications/notification-user-language", () => ({ loadNotificationUserLanguage: async () => "ko" }));
vi.mock("@/lib/notifications/trade-notification-room-id-server", () => ({
  resolveTradeNotificationMessengerRoomId: async () => "cm1",
}));

import { POST as revertPOST } from "@/app/api/admin/trade-flow/revert/route";
import { POST as confirmPOST } from "@/app/api/admin/trade-flow/confirm-buyer/route";
import { POST as tradeFlowPOST } from "@/app/api/admin/trade-flow/route";
import {
  TRADE_DEAL_ACTION_ERROR_KEYS,
  TRADE_DEAL_REVERTABLE_FLOWS,
  isTradeDealRevertable,
  resolveTradeDealStage,
  resolveTradeDealTab,
} from "@/lib/admin/trade-flow/trade-deal-links";
import { tradeDealFlowStatusLabelKey, tradeReviewTypeLabelKey } from "@/lib/admin/trade-admin/trade-deal-flow-labels";
import { MEMBER_MATCH_LIMIT, POST_MATCH_LIMIT, REPORT_ID_CHUNK } from "@/lib/admin/trade-flow/trade-deal-list";

const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  calls.length = 0;
  rpcCalls.length = 0;
  notifications.length = 0;
  handler = () => ({ data: null, error: null });
  rpcHandler = () => ({ data: { ok: true }, error: null });
});

describe("거래 되돌리기 — D4 대상 거래만 · D5 글 단계는 DB 함수", () => {
  const pcRow = { id: "pc1", post_id: "p1", buyer_id: "b1", seller_id: "s1", trade_flow_status: "buyer_confirmed" };
  const base = (extra?: (c: Call) => Result | null) => (c: Call): Result => {
    const e = extra?.(c);
    if (e) return e;
    if (c.table === "product_chats" && c.op === "select" && c.selectCols?.includes("buyer_id")) return { data: pcRow, error: null };
    if (c.table === "product_chats" && c.op === "select") return { data: [], error: null }; // 다른 완료 거래 없음
    if (c.table === "product_chats" && c.op === "update") return { data: [{ id: "pc1" }], error: null };
    if (c.table === "posts" && c.op === "select")
      return { data: { id: "p1", status: "sold", seller_listing_state: "completed", sold_buyer_id: "b1" }, error: null };
    return { data: [], error: null };
  };

  it("대상 거래(id)만 · 읽은 상태 조건으로 갱신 — 같은 글 전체(post_id) 갱신 없음", async () => {
    handler = base();
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    expect((await res.json()).ok).toBe(true);
    const upd = calls.filter((c) => c.table === "product_chats" && c.op === "update");
    expect(upd).toHaveLength(1);
    expect(upd[0].filters).toContainEqual(["eq", "id", "pc1"]);
    expect(upd[0].filters).toContainEqual(["eq", "trade_flow_status", "buyer_confirmed"]);
    expect(upd[0].filters.some((f) => f[1] === "post_id")).toBe(false);
    // 예전 거래 채팅방도 이 구매자 방만
    const cr = calls.find((c) => c.table === "chat_rooms" && c.op === "update");
    expect(cr?.filters).toContainEqual(["eq", "buyer_id", "b1"]);
  });

  it("같은 글에 다른 완료 거래가 있으면 409 · 후기·거래·글 아무것도 안 바꿈", async () => {
    handler = base((c) =>
      c.table === "product_chats" && c.op === "select" && c.filters.some((f) => f[0] === "neq")
        ? { data: [{ id: "pc2", trade_flow_status: "review_completed" }], error: null }
        : null
    );
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("admin_trade_v2_g_api_revert_other_deal_completed");
    const sib = calls.find((c) => c.table === "product_chats" && c.filters.some((f) => f[0] === "neq"));
    expect(sib?.filters).toContainEqual(["eq", "post_id", "p1"]);
    expect(sib?.filters).toContainEqual(["neq", "id", "pc1"]);
    expect(calls.some((c) => c.op === "delete" || c.op === "update" || c.op === "insert")).toBe(false);
    expect(rpcCalls).toHaveLength(0);
  });

  it("그사이 상태가 바뀌어 갱신된 행이 없으면 409 conflict · 글 단계 함수 호출 없음", async () => {
    handler = base((c) => (c.table === "product_chats" && c.op === "update" ? { data: [], error: null } : null));
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("conflict");
    expect(rpcCalls).toHaveLength(0);
  });

  it("D5: 이 구매자에게 판매완료였던 글 → admin_trade_post_set_stage(inquiry) · posts 직접 갱신 없음", async () => {
    handler = base();
    await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe("admin_trade_post_set_stage");
    expect(rpcCalls[0].args).toMatchObject({
      p_post_id: "p1",
      p_actor_id: "admin-1",
      p_stage: "inquiry",
      p_buyer_id: null,
      p_action: null,
      p_reason: "분쟁 확인 취소",
    });
    expect(calls.some((c) => c.table === "posts" && c.op === "update")).toBe(false);
  });

  it("D5: 글이 판매완료가 아니면 글 단계 함수를 부르지 않는다 · 함수 실패는 500 post_update_failed", async () => {
    handler = base((c) =>
      c.table === "posts" && c.op === "select"
        ? { data: { id: "p1", status: "active", seller_listing_state: "inquiry", sold_buyer_id: null }, error: null }
        : null
    );
    await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    expect(rpcCalls).toHaveLength(0);

    handler = base();
    rpcHandler = () => ({ data: { ok: false, error: "stale_state" }, error: null });
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("post_update_failed");
  });

  it("D18: 서버가 받지 않는 상태(취소)는 409 — 화면 버튼도 같은 목록", async () => {
    handler = base((c) =>
      c.table === "product_chats" && c.op === "select" && c.selectCols?.includes("buyer_id")
        ? { data: { ...pcRow, trade_flow_status: "cancelled" }, error: null }
        : null
    );
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    expect(res.status).toBe(409);
    expect(isTradeDealRevertable("cancelled")).toBe(false);
    expect(isTradeDealRevertable("chatting")).toBe(false);
    expect(isTradeDealRevertable(null)).toBe(false);
    for (const f of TRADE_DEAL_REVERTABLE_FLOWS) expect(isTradeDealRevertable(f)).toBe(true);
  });

  it("E4: DB 원문 대신 오류 코드 — 후기 읽기 실패 = review_read_failed (화면 문구 키 있음)", async () => {
    handler = base((c) =>
      c.table === "transaction_reviews" && c.op === "select" ? { data: null, error: { message: "permission denied for table" } } : null
    );
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 취소" }));
    const j = await res.json();
    expect(j.error).toBe("review_read_failed");
    expect(TRADE_DEAL_ACTION_ERROR_KEYS.review_read_failed).toBe("admin_trade_v2_g_err_review_read");
    expect(TRADE_DEAL_ACTION_ERROR_KEYS.conflict).toBe("admin_trade_v2_g_err_conflict");
  });
});

describe("완료 확정 — D16 글 구매자 일치 · 구매자에게도 알림", () => {
  const pc = {
    id: "pc1",
    trade_flow_status: "seller_marked_done",
    post_id: "p1",
    buyer_id: "b1",
    seller_id: "s1",
    community_messenger_room_id: "cm1",
    seller_completed_at: "2026-12-01T00:00:00Z",
  };
  const base = (soldBuyer: string | null) => (c: Call): Result => {
    if (c.table === "product_chats" && c.op === "select") return { data: pc, error: null };
    if (c.table === "product_chats" && c.op === "update") return { data: [{ id: "pc1" }], error: null };
    if (c.table === "posts" && c.op === "select") return { data: { id: "p1", sold_buyer_id: soldBuyer }, error: null };
    return { data: [], error: null };
  };

  it("글이 다른 구매자에게 판매완료면 409 · 갱신·알림 없음", async () => {
    handler = base("someone-else");
    const res = await confirmPOST(post("/api/admin/trade-flow/confirm-buyer", { roomId: "pc1", reason: "수령 확인" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("admin_trade_v2_g_api_confirm_other_buyer");
    expect(calls.some((c) => c.table === "product_chats" && c.op === "update")).toBe(false);
    expect(notifications).toHaveLength(0);
  });

  it("같은 구매자(또는 미정)면 확정 · 판매자·구매자 둘 다 알림", async () => {
    for (const sold of ["b1", null]) {
      calls.length = 0;
      notifications.length = 0;
      handler = base(sold);
      const res = await confirmPOST(post("/api/admin/trade-flow/confirm-buyer", { roomId: "pc1", reason: "수령 확인" }));
      expect((await res.json()).ok).toBe(true);
      expect(notifications.map((n) => n.user_id).sort()).toEqual(["b1", "s1"]);
      expect(new Set(notifications.map((n) => n.dedupe_key)).size).toBe(2);
    }
  });
});

describe("화면 주소 — M3 옛 거래 완료 화면 = 진행 중 › 구매자 확정 대기", () => {
  it("panel=complete → 진행 중 탭 + awaiting_buyer", () => {
    const sp = (q: string) => new URLSearchParams(q);
    expect(resolveTradeDealTab(sp("panel=complete"))).toBe("in_progress");
    expect(resolveTradeDealStage(sp("panel=complete"))).toBe("awaiting_buyer");
    expect(resolveTradeDealStage(sp("stage=awaiting_buyer"))).toBe("awaiting_buyer");
    expect(resolveTradeDealStage(sp("tab=in_progress"))).toBe("");
  });

  it("D6·U1·U3: 완료·분쟁·종료 거래 상태와 후기 종류 라벨이 「기타」가 아니다", () => {
    for (const st of ["buyer_confirmed", "review_completed", "dispute", "archived", "seller_marked_done", "chatting"]) {
      expect(tradeDealFlowStatusLabelKey(st)).toBeTruthy();
    }
    expect(tradeDealFlowStatusLabelKey("bogus")).toBeNull();
    expect(tradeReviewTypeLabelKey("good")).toBe("admin_trade_flow_review_good");
  });
});

describe("거래 내역 목록 — M3·D14·D15·B4·B5·회원 1회", () => {
  const dealRow = {
    id: "pc1", post_id: "p1", seller_id: "s1", buyer_id: "b1", updated_at: "2026-12-01T00:00:00Z",
    trade_flow_status: "seller_marked_done", seller_completed_at: null, buyer_confirmed_at: null, community_messenger_room_id: null,
  };
  const listHandler = (extra?: (c: Call) => Result | null) => (c: Call): Result => {
    const e = extra?.(c);
    if (e) return e;
    if (c.table === "product_chats") return c.selectOpts?.head ? { data: null, error: null, count: 7 } : { data: [dealRow], error: null, count: 1 };
    if (c.table === "trust_events")
      return {
        data: [{ id: "t1", member_id: "u9", event_type: "trade_completed", direction: "positive", status: "reversed", metadata: { reason: "x" }, occurred_at: "2026-12-01T00:00:00Z" }],
        error: null,
        count: 1,
      };
    if (c.table === "profiles")
      return {
        data: [
          { id: "s1", display_name: "Seller", nickname: null, username: null, status: "active", deleted_at: null },
          { id: "b1", display_name: "Buyer", nickname: null, username: null, status: "deleted", deleted_at: null },
          { id: "u9", display_name: "Nine", nickname: null, username: null, status: "active", deleted_at: null },
        ],
        error: null,
      };
    return { data: [], error: null, count: 0 };
  };

  it("M3: stage=awaiting_buyer → 목록은 seller_marked_done 만 · 건수 awaitingBuyerCount", async () => {
    handler = listHandler();
    const j = await (await tradeFlowPOST(post("/api/admin/trade-flow", { tab: "in_progress", stage: "awaiting_buyer" }))).json();
    const list = calls.find((c) => c.table === "product_chats" && c.range && !c.selectOpts?.head);
    expect(list?.filters).toContainEqual(["in", "trade_flow_status", ["seller_marked_done"]]);
    expect(j.stage).toBe("awaiting_buyer");
    expect(j.awaitingBuyerCount).toBe(7);
  });

  it("D14: 신뢰 기록 = trust_events(거래 영역) · reputation_logs 안 읽음", async () => {
    handler = listHandler();
    const j = await (await tradeFlowPOST(post("/api/admin/trade-flow", { tab: "all" }))).json();
    expect(calls.some((c) => c.table === "reputation_logs")).toBe(false);
    const te = calls.find((c) => c.table === "trust_events");
    expect(te?.filters).toContainEqual(["eq", "domain", "trade"]);
    expect(j.trustEvents[0]).toMatchObject({ eventType: "trade_completed", direction: "positive", status: "reversed", reason: "x" });
    expect(j.trustEvents[0].user).toEqual({ id: "u9", label: "Nine", withdrawn: false });
    expect(j.trustEventsTotal).toBe(1);
  });

  it("회원 이름은 profiles 1회(거래 행 + 신뢰 기록 회원) · status deleted = 탈퇴", async () => {
    handler = listHandler();
    const j = await (await tradeFlowPOST(post("/api/admin/trade-flow", { tab: "all" }))).json();
    const prof = calls.filter((c) => c.table === "profiles");
    expect(prof).toHaveLength(1);
    expect(prof[0].selectCols).toContain("status");
    expect(prof[0].selectCols).toContain("deleted_at");
    expect((prof[0].filters.find((f) => f[0] === "in")?.[2] as string[]).sort()).toEqual(["b1", "s1", "u9"]);
    expect(j.sessions[0].buyer).toEqual({ id: "b1", label: "", withdrawn: true });
    expect(j.sessions[0].seller.withdrawn).toBe(false);
  });

  it("D15: 회원 읽기가 실패하면 모두 탈퇴로 보이지 않고 오류(500)", async () => {
    handler = listHandler((c) => (c.table === "profiles" ? { data: null, error: { message: "timeout" } } : null));
    const res = await tradeFlowPOST(post("/api/admin/trade-flow", { tab: "all" }));
    expect(res.status).toBe(500);
    expect((await res.json()).ok).toBe(false);
  });

  it("B4: 이름 거름 = admin_trade_deal_member_search 1회(역할별) · 거래 채팅 참여자 훑기 없음 · 넘치면 capped", async () => {
    const many = Array.from({ length: MEMBER_MATCH_LIMIT + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    rpcHandler = (c) => ({ data: c.args.p_role === "seller" ? many : ["b1"], error: null });
    handler = listHandler();
    const j = await (await tradeFlowPOST(post("/api/admin/trade-flow", { tab: "all", seller: "kim", buyer: "lee" }))).json();
    expect(rpcCalls.map((c) => [c.fn, c.args.p_role, c.args.p_text, c.args.p_limit])).toEqual([
      ["admin_trade_deal_member_search", "seller", "kim", MEMBER_MATCH_LIMIT],
      ["admin_trade_deal_member_search", "buyer", "lee", MEMBER_MATCH_LIMIT],
    ]);
    expect(calls.some((c) => c.table === "product_chats" && (c.selectCols === "seller_id" || c.selectCols === "buyer_id"))).toBe(false);
    expect(j.memberMatchCapped).toBe(true);
    const list = calls.find((c) => c.table === "product_chats" && c.range && !c.selectOpts?.head);
    expect((list?.filters.find((f) => f[1] === "seller_id")?.[2] as string[]).length).toBe(MEMBER_MATCH_LIMIT);
  });

  it("B5: 주제·제목 거름 = 상한+1 개만 읽고 넘치면 postMatchCapped · id 목록은 상한까지", async () => {
    const posts = Array.from({ length: POST_MATCH_LIMIT + 1 }, (_, i) => ({ id: `p${i}` }));
    handler = listHandler((c) => (c.table === "posts" && c.filters.some((f) => f[1] === "title") ? { data: posts, error: null } : null));
    const j = await (await tradeFlowPOST(post("/api/admin/trade-flow", { tab: "all", q: "wagon" }))).json();
    const pq = calls.find((c) => c.table === "posts" && c.filters.some((f) => f[1] === "title"));
    expect(pq?.limit).toBe(POST_MATCH_LIMIT + 1);
    expect(j.postMatchCapped).toBe(true);
    const list = calls.find((c) => c.table === "product_chats" && c.range && !c.selectOpts?.head);
    expect((list?.filters.find((f) => f[1] === "post_id")?.[2] as string[]).length).toBe(POST_MATCH_LIMIT);
  });

  it(`B5: 신고 확인은 방 번호 ${REPORT_ID_CHUNK}개씩 나눠 조회 (or·in 주소 길이)`, async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ ...dealRow, id: `pc${i}`, community_messenger_room_id: `cm${i}` }));
    handler = listHandler((c) =>
      c.table === "product_chats" && !c.selectOpts?.head && c.range && c.selectCols?.includes("trade_flow_status")
        ? { data: rows, error: null, count: 100 }
        : null
    );
    await tradeFlowPOST(post("/api/admin/trade-flow", { tab: "all", limit: 100 }));
    const rep = calls.filter((c) => c.table === "reports");
    expect(rep.length).toBe(4); // 200 개 방 번호 / 50
    for (const r of rep) {
      const or = String(r.filters.find((f) => f[0] === "or")?.[2] ?? "");
      const inside = or.match(/room_id\.in\.\(([^)]*)\)/)?.[1] ?? "";
      expect(inside.split(",").length).toBeLessThanOrEqual(REPORT_ID_CHUNK);
    }
    for (const c of calls.filter((x) => x.table === "chat_reports")) {
      expect((c.filters.find((f) => f[0] === "in")?.[2] as string[]).length).toBeLessThanOrEqual(REPORT_ID_CHUNK);
    }
  });
});
