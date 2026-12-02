/**
 * 최종 감사 W1 — 판매 단계 정정·강제 완료·구매자 후보 (docs/audit/admin-trade-market-final-audit-2026-12-02.md).
 * D2·U6 /status 숨김 갈래 삭제 · M4 예약 구매자 · D17 invalid_buyer · E5 id 형식 · U4 구매자 찾기 1벌.
 * 가짜 DB 로 실제 라우트를 실행한다 (옛 코드에서는 각 시험이 실패한다).
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Rpc = { fn: string; args: Record<string, unknown> };
const rpcs: Rpc[] = [];
const reads: string[] = [];
let rpcResult: Record<string, unknown> = { ok: true, status: "active", hidden_now: false };
let postRow: Record<string, unknown> | null = null;
let chats: Array<{ id?: string; buyer_id: string; trade_flow_status?: string }> = [];

function from(table: string) {
  const b: Record<string, unknown> = {};
  const self = () => b;
  Object.assign(b, {
    select: self, eq: self, in: self, limit: self, order: self, not: self, is: self,
    update: self,
    maybeSingle: async () => {
      reads.push(table);
      return { data: table === "posts" ? postRow : null, error: null };
    },
    then: (ok: (v: unknown) => unknown) => {
      reads.push(table);
      return Promise.resolve({ data: table === "product_chats" ? chats : [], error: null }).then(ok);
    },
  });
  return b;
}
const fakeSb = {
  from,
  rpc: async (fn: string, args: Record<string, unknown>) => {
    rpcs.push({ fn, args });
    return { data: rpcResult, error: null };
  },
};

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({
  adminServerText: async (k: string, vars?: Record<string, unknown>) => (vars ? `${k}:${JSON.stringify(vars)}` : k),
}));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradePostDetailSharedCache: () => undefined }));
vi.mock("@/lib/trade/listing-visibility/listing-visibility-server", () => ({
  publishTradeListingVisibility: async () => undefined,
  publishTradeListingVisibilityForModeration: async () => undefined,
}));

import { POST as statusPOST } from "@/app/api/admin/posts/[postId]/status/route";
import { POST as overridePOST } from "@/app/api/admin/posts/[postId]/trade-override/route";
import { GET as buyersGET } from "@/app/api/admin/posts/[postId]/buyers/route";
import { tradeErrorText } from "@/components/admin/trade/kit/TradeAdminKit";
import { translate } from "@/lib/i18n/messages";
import { getRuntimeAppLanguage } from "@/lib/i18n/runtime-app-language";

const PID = "a1a1a1a1-0000-4000-8000-0000000000aa";
const B1 = "b1b1b1b1-0000-4000-8000-000000000001";
const B2 = "b2b2b2b2-0000-4000-8000-000000000002";
const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const params = (postId = PID) => ({ params: Promise.resolve({ postId }) });

beforeEach(() => {
  rpcs.length = 0;
  reads.length = 0;
  rpcResult = { ok: true, status: "active", hidden_now: false };
  postRow = {
    id: PID, status: "hidden", sold_buyer_id: null, reserved_buyer_id: null,
    seller_listing_state: "completed", moderation_state: "admin_hidden", owner_state: "none", updated_at: "2026-12-02T08:00:00+00:00",
  };
  chats = [];
});

describe("D2·U6 /status = 판매 단계만", () => {
  it("관리자 숨김 글을 「판매중」으로 정정해도 숨김 해제가 아니라 단계 함수 (공개되지 않는다)", async () => {
    const res = await statusPOST(post("/x", { status: "active", reason: "판매 단계 정정" }), params());
    expect(res.status).toBe(200);
    expect(rpcs.map((r) => r.fn)).toEqual(["admin_trade_post_set_stage"]);
    expect(rpcs[0].args).toMatchObject({ p_stage: "inquiry", p_action: null });
  });
  it("hidden·deleted → 400 invalid_status", async () => {
    for (const status of ["hidden", "deleted"]) {
      const res = await statusPOST(post("/x", { status, reason: "숨김 사유" }), params());
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_status");
    }
    expect(rpcs).toHaveLength(0);
  });
});

describe("M4 예약중 정정 — 예약 구매자", () => {
  it("고른 구매자를 p_buyer_id 로 넘긴다 (soldBuyerId · buyerId 둘 다 받음)", async () => {
    await statusPOST(post("/x", { status: "reserved", reason: "예약 정정", soldBuyerId: B1 }), params());
    expect(rpcs[0].args).toMatchObject({ p_stage: "reserved", p_buyer_id: B1 });
    rpcs.length = 0;
    await statusPOST(post("/x", { status: "reserved", reason: "예약 정정", buyerId: B2 }), params());
    expect(rpcs[0].args).toMatchObject({ p_stage: "reserved", p_buyer_id: B2 });
  });
  it("안 고르면 null (DB 함수가 지금 예약 구매자를 유지) · 판매중은 구매자 무시", async () => {
    await statusPOST(post("/x", { status: "reserved", reason: "예약 정정" }), params());
    expect(rpcs[0].args.p_buyer_id).toBeNull();
    rpcs.length = 0;
    await statusPOST(post("/x", { status: "active", reason: "판매 정정", soldBuyerId: B1 }), params());
    expect(rpcs[0].args.p_buyer_id).toBeNull();
  });
});

describe("D17 구매자 검사", () => {
  it("DB 함수 invalid_buyer → 400 + 운영자 문구 (정정·강제 완료 둘 다)", async () => {
    rpcResult = { ok: false, error: "invalid_buyer" };
    const a = await statusPOST(post("/x", { status: "sold", reason: "거래 확인", soldBuyerId: B1 }), params());
    expect(a.status).toBe(400);
    expect(await a.json()).toMatchObject({ error: "invalid_buyer", code: "invalid_buyer", message: "admin_trade_f_err_invalid_buyer" });
    const b = await overridePOST(post("/x", { action: "force_complete", reason: "거래 확인", buyerId: B1 }), params());
    expect(b.status).toBe(400);
    expect((await b.json()).message).toBe("admin_trade_f_err_invalid_buyer");
  });
  it("화면 문구: invalid_buyer 는 코드가 아니라 운영자 문구 (카탈로그 키)", () => {
    const lang = getRuntimeAppLanguage();
    expect(tradeErrorText("invalid_buyer")).toBe(translate(lang, "admin_trade_f_err_invalid_buyer"));
    expect(tradeErrorText("invalid_buyer_id")).toBe(translate(lang, "admin_trade_f_err_buyer_id"));
    expect(translate("ko", "admin_trade_f_err_invalid_buyer")).toMatch(/[가-힣]/);
  });
  it("구매자 형식이 틀리면 400 invalid_buyer_id · DB 함수 안 부름", async () => {
    const a = await statusPOST(post("/x", { status: "reserved", reason: "예약 정정", soldBuyerId: "zxzx33" }), params());
    expect(a.status).toBe(400);
    expect((await a.json()).code).toBe("invalid_buyer_id");
    const b = await overridePOST(post("/x", { action: "force_complete", reason: "거래 확인", buyerId: "zxzx33" }), params());
    expect((await b.json()).code).toBe("invalid_buyer_id");
    expect(rpcs).toHaveLength(0);
  });
});

describe("E5 글 id 형식", () => {
  it("trade-override · buyers: uuid 가 아니면 400 invalid_id (DB 를 부르지 않음)", async () => {
    const a = await overridePOST(post("/x", { action: "cancel_sale", reason: "분쟁 확인" }), params("p1"));
    expect(a.status).toBe(400);
    expect((await a.json()).error).toBe("invalid_id");
    const b = await buyersGET(new NextRequest("http://localhost/x"), params("p1"));
    expect(b.status).toBe(400);
    expect(rpcs).toHaveLength(0);
    expect(reads).toHaveLength(0);
  });
});

describe("U4 구매자 찾기 1벌 — 정정·강제 완료·후보 API 가 같은 결과", () => {
  it("후보 2명: 정정·강제 완료가 같은 코드·같은 문구·같은 후보", async () => {
    postRow = { ...postRow, seller_listing_state: "inquiry" };
    chats = [{ id: "c1", buyer_id: B1 }, { id: "c2", buyer_id: B2 }, { id: "c3", buyer_id: B1 }];
    const a = await (await statusPOST(post("/x", { status: "sold", reason: "거래 확인" }), params())).json();
    const b = await (await overridePOST(post("/x", { action: "force_complete", reason: "거래 확인" }), params())).json();
    expect(a.code).toBe("need_sold_buyer");
    expect(b.code).toBe("need_sold_buyer");
    expect(a.message).toBe(b.message);
    expect(a.candidates).toEqual([B1, B2]);
    expect(b.candidates).toEqual([B1, B2]);
    const c = await (await buyersGET(new NextRequest("http://localhost/x"), params())).json();
    expect(c.uniqueBuyerIds).toEqual([B1, B2]);
    expect(rpcs).toHaveLength(0);
  });
  it("후보 0명: 같은 문구 (거래 채팅 구매자 없음)", async () => {
    postRow = { ...postRow, seller_listing_state: "inquiry" };
    const a = await (await statusPOST(post("/x", { status: "sold", reason: "거래 확인" }), params())).json();
    const b = await (await overridePOST(post("/x", { action: "force_complete", reason: "거래 확인" }), params())).json();
    expect(a.message).toBe("admin_trade_f_err_no_buyer");
    expect(b.message).toBe("admin_trade_f_err_no_buyer");
  });
  it("예약 구매자가 있으면 정정·강제 완료 모두 그 사람", async () => {
    postRow = { ...postRow, reserved_buyer_id: B2 };
    await statusPOST(post("/x", { status: "sold", reason: "거래 확인" }), params());
    await overridePOST(post("/x", { action: "force_complete", reason: "거래 확인" }), params());
    expect(rpcs.map((r) => r.args.p_buyer_id)).toEqual([B2, B2]);
  });
});
