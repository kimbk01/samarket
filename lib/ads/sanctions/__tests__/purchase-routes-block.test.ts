/**
 * 구매·신청 진입 차단 — 실제 라우트 POST 를 불러 광고 제한 중이면 403 ad_restricted, 결제·보류 단계로 가지 않는지.
 * 회원 상위노출 결제 · 회원 피드 배너 신청 · 사장님 DIPICK 배너/매장 홍보 제출.
 * (사장님 팝업 제출은 판매 게이트 OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED=false 가 먼저 403 이라 구조만 확인한다.)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSb } from "./fake-sb";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const STORE = "22222222-2222-4222-8222-222222222222";
const CAMPAIGN = "33333333-3333-4333-8333-333333333333";

const state = vi.hoisted(() => ({
  restricted: new Set<string>(),
  queries: [] as string[],
  renewReplay: false,
}));

function fakeSb() {
  const f = createFakeSb({
    rpc: (fn, args) =>
      fn === "ad_advertiser_is_restricted"
        ? { data: state.restricted.has(`${args.p_subject_type}:${args.p_subject_id}`), error: null }
        : { data: null, error: { message: "unexpected rpc " + fn } },
    tables: {
      point_ledger: (q) => ({
        data: state.renewReplay && q.filters.some(([op, col]) => op === "eq" && col === "related_id") ? { id: "l1" } : null,
        error: null,
      }),
    },
  });
  const origFrom = (f.sb as unknown as { from: (t: string) => unknown }).from;
  (f.sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
    state.queries.push(t);
    return origFrom(t);
  };
  return f.sb;
}

vi.mock("@/lib/auth/api-session", () => ({
  requireAuthenticatedUserId: vi.fn(async () => ({ ok: true, userId: MEMBER })),
  requireAuthenticatedUserIdStrict: vi.fn(async () => ({ ok: true, userId: MEMBER })),
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: vi.fn(() => fakeSb()),
}));
vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: vi.fn(async () => MEMBER) }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: vi.fn(() => fakeSb()) }));
vi.mock("@/lib/stores/owner-product-gate", () => ({
  getStoreIfOwner: vi.fn(async () => ({ ok: true })),
  getStoreIfOwnerForOperationalWrite: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/ads/renew-feed-ad-campaign", () => ({
  renewFeedAdCampaign: vi.fn(async () => ({
    ok: true,
    campaignId: "33333333-3333-4333-8333-333333333333",
    endAt: "2099-01-01T00:00:00Z",
    pointCost: 100,
    idempotentReplay: true,
  })),
}));
vi.mock("@/lib/apple-iap/ios-digital-purchase-gate.server", () => ({ blockIosAppDigitalPurchase: vi.fn(() => null) }));

function post(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as import("next/server").NextRequest;
}

beforeEach(() => {
  state.restricted.clear();
  state.queries.length = 0;
  state.renewReplay = false;
});

describe("회원 구매 진입", () => {
  it("상위노출 결제: 제한 회원 403 ad_restricted · 상품·결제 표를 읽지 않음 (같은 키 재전송 확인 뒤, 새 결제 전)", async () => {
    state.restricted.add(`member:${MEMBER}`);
    const { POST } = await import("@/app/api/me/points/promotion-orders/route");
    const res = await POST(
      post("http://x/api/me/points/promotion-orders", { targetId: "t", productId: "p", expectedPointCost: 500, expectedDurationDays: 7 })
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: "ad_restricted" });
    expect(state.queries).toEqual([]);
  });

  it("상위노출 결제: 제한 없으면 다음 검사로 진행 (상품 값 없음 → 400 invalid_product)", async () => {
    const { POST } = await import("@/app/api/me/points/promotion-orders/route");
    const res = await POST(post("http://x/api/me/points/promotion-orders", { targetId: "t" }));
    expect(res.status).toBe(400);
  });

  it("피드 배너 신청: 제한 회원 403 ad_restricted · 신청·보류 표를 읽지 않음", async () => {
    state.restricted.add(`member:${MEMBER}`);
    const { POST } = await import("@/app/api/me/feed-ad-requests/route");
    const res = await POST(post("http://x/api/me/feed-ad-requests", { productId: "p" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: "ad_restricted" });
    expect(state.queries).toEqual([]);
  });
});

describe("회원 피드 배너 연장 (포인트 차감)", () => {
  const call = async () => {
    const { POST } = await import("@/app/api/me/feed-ad-campaigns/[id]/renew/route");
    return POST(post("http://x", { productId: "p", idempotencyKey: "k1", expectedCost: 100 }), {
      params: Promise.resolve({ id: CAMPAIGN }),
    });
  };
  it("제한 회원 403 ad_restricted (같은 키 연장 기록 없음)", async () => {
    state.restricted.add(`member:${MEMBER}`);
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: "ad_restricted" });
  });
  it("같은 키 재전송(이미 된 연장)은 제한 중이어도 처음 결과를 돌려준다", async () => {
    state.restricted.add(`member:${MEMBER}`);
    state.renewReplay = true;
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, idempotentReplay: true });
  });
});

describe("사장님 제출 진입", () => {
  it("DIPICK 배너·매장 홍보 제출(submit): 매장 제한이면 403 ad_restricted", async () => {
    state.restricted.add(`store:${STORE}`);
    const { POST } = await import("@/app/api/me/stores/[storeId]/delivery-ads/[campaignId]/actions/route");
    const res = await POST(post("http://x", { action: "submit", productKind: "banner" }), {
      params: Promise.resolve({ storeId: STORE, campaignId: CAMPAIGN }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: "ad_restricted" });
  });

  it("사장님 회원이 제한이어도 제출 403 · 일시중지(pause) 같은 제출 아닌 조치는 막지 않는다", async () => {
    state.restricted.add(`member:${MEMBER}`);
    const { POST } = await import("@/app/api/me/stores/[storeId]/delivery-ads/[campaignId]/actions/route");
    const res = await POST(post("http://x", { action: "resubmit", productKind: "store_sponsored" }), {
      params: Promise.resolve({ storeId: STORE, campaignId: CAMPAIGN }),
    });
    expect(res.status).toBe(403);
    const pause = await POST(post("http://x", { action: "pause", productKind: "store_sponsored" }), {
      params: Promise.resolve({ storeId: STORE, campaignId: CAMPAIGN }),
    });
    expect(pause.status).not.toBe(403);
  });

  it("사장님 팝업 제출 라우트: 판매 게이트 뒤·제출 함수 앞에서 회원·매장 제한 검사 (구조 확인)", () => {
    const src = readFileSync(
      path.join(process.cwd(), "app/api/me/platform-popup-requests/[requestId]/submit/route.ts"),
      "utf8"
    );
    const gate = src.indexOf("blockIfAdRestricted(sb");
    expect(gate).toBeGreaterThan(src.indexOf("assertOwnerPlatformPopupNewSalesAllowed()"));
    expect(gate).toBeLessThan(src.indexOf("submitPlatformPopupOwnerRequest(sb"));
    expect(src).toMatch(/\{ type: "member", id: userId \}/);
    expect(src).toMatch(/\{ type: "store", id: /);
  });
});
