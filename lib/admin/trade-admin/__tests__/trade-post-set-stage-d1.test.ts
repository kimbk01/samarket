/**
 * 재감사 v2 D-1 — 판매 단계 정정·판매 취소·강제 완료 = DB 함수 `admin_trade_post_set_stage` 1번 (가짜 DB).
 * 글을 직접 고치지 않고, 판매중으로 되돌릴 때 구매자 없이 부르며, 판매 취소로 숨겼을 때만 목록 방송.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Rpc = { fn: string; args: Record<string, unknown> };
const rpcs: Rpc[] = [];
const writes: string[] = [];
let rpcResult: Record<string, unknown> = { ok: true, status: "active", hidden_now: false };
let postRow: Record<string, unknown> = {
  id: "p1", status: "active", title: "글", sold_buyer_id: null, reserved_buyer_id: null,
  seller_listing_state: "completed", moderation_state: "visible", owner_state: "none", updated_at: "2026-12-02T08:00:00.123456+00:00",
};
let chats: Array<{ buyer_id: string }> = [];

function from(table: string) {
  const b: Record<string, unknown> = {};
  const self = () => b;
  Object.assign(b, {
    select: self, eq: self, in: self, limit: self, order: self,
    update: () => {
      writes.push(table);
      return b;
    },
    maybeSingle: async () => ({ data: table === "posts" ? postRow : null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === "product_chats" ? chats : [], error: null }).then(ok),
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
const published: unknown[][] = [];

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async (k: string) => k }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradePostDetailSharedCache: () => undefined }));
vi.mock("@/lib/trade/listing-visibility/listing-visibility-server", () => ({
  publishTradeListingVisibility: async (...a: unknown[]) => {
    published.push(a);
  },
  publishTradeListingVisibilityForModeration: async () => undefined,
}));

import { POST as statusPOST } from "@/app/api/admin/posts/[postId]/status/route";
import { POST as overridePOST } from "@/app/api/admin/posts/[postId]/trade-override/route";

const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const PID = "a1a1a1a1-0000-4000-8000-0000000000aa";
const params = { params: Promise.resolve({ postId: PID }) };

beforeEach(() => {
  rpcs.length = 0;
  writes.length = 0;
  published.length = 0;
  rpcResult = { ok: true, status: "active", hidden_now: false };
  chats = [];
});

describe("판매 단계 정정 /status", () => {
  it("판매완료 → 판매중: DB 함수 1번 · stage=inquiry · 구매자 null (구매자 칸 정리) · 글 직접 쓰기 없음", async () => {
    const res = await statusPOST(post("/api/admin/posts/p1/status", { status: "active", reason: "판매 단계 정정" }), params);
    expect((await res.json()).ok).toBe(true);
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0].fn).toBe("admin_trade_post_set_stage");
    expect(rpcs[0].args).toMatchObject({ p_post_id: PID, p_stage: "inquiry", p_buyer_id: null, p_action: null, p_reason: "판매 단계 정정" });
    // 읽은 행의 수정 시각을 넘겨 그사이 다른 관리자가 바꿨으면 409
    expect(rpcs[0].args.p_expected_updated_at).toBe("2026-12-02T08:00:00.123456+00:00");
    expect(writes).not.toContain("posts");
  });

  it("판매완료로: 구매자 후보 1명이면 그 사람 · stage=completed", async () => {
    chats = [{ buyer_id: "b1b1b1b1-0000-4000-8000-000000000001" }];
    postRow = { ...postRow, seller_listing_state: "inquiry" };
    const res = await statusPOST(post("/api/admin/posts/p1/status", { status: "sold", reason: "거래 확인" }), params);
    expect((await res.json()).ok).toBe(true);
    expect(rpcs[0].args).toMatchObject({ p_stage: "completed", p_buyer_id: "b1b1b1b1-0000-4000-8000-000000000001" });
  });

  it("사유 없으면 400 · DB 함수 안 부름", async () => {
    const res = await statusPOST(post("/api/admin/posts/p1/status", { status: "reserved" }), params);
    expect(res.status).toBe(400);
    expect(rpcs).toHaveLength(0);
  });

  it("DB 함수가 stale_state 면 409 그대로", async () => {
    rpcResult = { ok: false, error: "stale_state" };
    const res = await statusPOST(post("/api/admin/posts/p1/status", { status: "reserved", reason: "예약 정정" }), params);
    expect(res.status).toBe(409);
  });
});

describe("추가 감사 F1 — 화면을 연 때의 수정 시각으로 막는다", () => {
  const SCREEN_AT = "2026-12-02T07:00:00.000001+00:00";
  it("/status: 화면이 보낸 expectedUpdatedAt 를 그대로 DB 함수에 (요청 안에서 읽은 값보다 우선)", async () => {
    await statusPOST(post("/api/admin/posts/p1/status", { status: "reserved", reason: "예약 정정", expectedUpdatedAt: SCREEN_AT }), params);
    expect(rpcs[0].args.p_expected_updated_at).toBe(SCREEN_AT);
  });
  it("최종 감사 D2: /status 는 숨김·삭제를 받지 않는다 (400 invalid_status · DB 함수 안 부름 — 노출 조치는 /moderation 하나)", async () => {
    for (const status of ["hidden", "deleted"]) {
      const res = await statusPOST(post("/api/admin/posts/p1/status", { status, reason: "숨김 사유", expectedUpdatedAt: SCREEN_AT }), params);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_status");
    }
    expect(rpcs).toHaveLength(0);
  });
  it("/trade-override 판매 취소·강제 완료도 화면 시각", async () => {
    rpcResult = { ok: true, status: "hidden", hidden_now: false };
    await overridePOST(post("/api/admin/posts/p1/trade-override", { action: "cancel_sale", reason: "분쟁 확인", expectedUpdatedAt: SCREEN_AT }), params);
    expect(rpcs[0].args.p_expected_updated_at).toBe(SCREEN_AT);
    rpcs.length = 0;
    rpcResult = { ok: true, status: "sold" };
    await overridePOST(
      post("/api/admin/posts/p1/trade-override", {
        action: "force_complete",
        reason: "거래 확인",
        buyerId: "b2b2b2b2-0000-4000-8000-000000000002",
        expectedUpdatedAt: SCREEN_AT,
      }),
      params
    );
    expect(rpcs[0].args.p_expected_updated_at).toBe(SCREEN_AT);
  });
  it("시각 형식이 틀리면 400 · DB 함수 안 부름", async () => {
    const res = await statusPOST(post("/api/admin/posts/p1/status", { status: "reserved", reason: "예약 정정", expectedUpdatedAt: "어제" }), params);
    expect(res.status).toBe(400);
    expect(rpcs).toHaveLength(0);
  });
  it("화면이 오래돼 DB 가 stale_state 면 409 (판매 취소)", async () => {
    rpcResult = { ok: false, error: "stale_state" };
    const res = await overridePOST(post("/api/admin/posts/p1/trade-override", { action: "cancel_sale", reason: "분쟁 확인", expectedUpdatedAt: SCREEN_AT }), params);
    expect(res.status).toBe(409);
  });
});

describe("판매 취소 · 강제 완료 /trade-override", () => {
  it("판매 취소: p_action=cancel_sale · 이번에 숨겼을 때만 목록 방송", async () => {
    rpcResult = { ok: true, status: "hidden", hidden_now: true };
    const res = await overridePOST(post("/api/admin/posts/p1/trade-override", { action: "cancel_sale", reason: "분쟁 확인" }), params);
    expect((await res.json()).ok).toBe(true);
    expect(rpcs[0].args).toMatchObject({ p_stage: "inquiry", p_action: "cancel_sale", p_buyer_id: null });
    expect(published).toEqual([[PID, false, "admin_hidden"]]);
    expect(writes).not.toContain("posts");
  });

  it("판매 취소: 이미 숨김이던 글이면 방송 없음", async () => {
    rpcResult = { ok: true, status: "hidden", hidden_now: false };
    await overridePOST(post("/api/admin/posts/p1/trade-override", { action: "cancel_sale", reason: "분쟁 확인" }), params);
    expect(published).toHaveLength(0);
  });

  it("강제 완료: p_action=force_complete · 지정한 구매자", async () => {
    const res = await overridePOST(
      post("/api/admin/posts/p1/trade-override", { action: "force_complete", reason: "거래 확인", buyerId: "b2b2b2b2-0000-4000-8000-000000000002" }),
      params
    );
    expect((await res.json()).ok).toBe(true);
    expect(rpcs[0].args).toMatchObject({ p_stage: "completed", p_action: "force_complete", p_buyer_id: "b2b2b2b2-0000-4000-8000-000000000002" });
    expect(writes).not.toContain("posts");
  });
});
