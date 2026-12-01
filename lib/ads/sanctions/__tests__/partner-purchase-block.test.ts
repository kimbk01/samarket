/**
 * Partner 월정액 가입(Cash 차감) 진입 차단 — 설계 plan.html v3 §7 「광고 제한」 (구현자 Y · 2026-12-01).
 * 실제 라우트 POST 를 불러 매장·사장님 회원이 광고 제한 중이면 403 ad_restricted, 가입 함수(차감)를 부르지 않는지 본다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSb } from "./fake-sb";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const STORE = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({ restricted: new Set<string>(), applied: 0 }));

vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: vi.fn(async () => MEMBER) }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({
  tryGetSupabaseForStores: vi.fn(
    () =>
      createFakeSb({
        rpc: (fn, args) =>
          fn === "ad_advertiser_is_restricted"
            ? { data: state.restricted.has(`${args.p_subject_type}:${args.p_subject_id}`), error: null }
            : { data: null, error: { message: "unexpected rpc " + fn } },
      }).sb
  ),
}));
vi.mock("@/lib/stores/owner-product-gate", () => ({
  getStoreIfOwner: vi.fn(async () => ({ ok: true, store: { approval_status: "approved" } })),
  ownerStoreOperationalWriteBlock: vi.fn(() => null),
}));
vi.mock("@/lib/apple-iap/ios-digital-purchase-gate.server", () => ({ blockIosAppDigitalPurchase: vi.fn(() => null) }));
vi.mock("@/lib/stores/advertising/delivery-ad-partner-membership-writer", () => ({
  loadDeliveryAdPartnerConfig: vi.fn(),
  loadLatestPartnerMembershipForStore: vi.fn(),
  loadOpenPartnerMembershipForStore: vi.fn(),
  isPartnerMembershipPeriodExpired: vi.fn(() => false),
  ownerRequestPartnerMembershipCancel: vi.fn(async () => ({ ok: true, membership: null })),
  partnerMembershipEffectiveStatusLabel: vi.fn(() => ""),
  ownerApplyPartnerMembership: vi.fn(async () => {
    state.applied += 1;
    return { ok: true, membership: { id: "m1" }, payment: null, amountMinor: 99900 };
  }),
}));

function post(body: unknown) {
  return new Request("http://x/api/me/delivery-ads/partner", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as import("next/server").NextRequest;
}

beforeEach(() => {
  state.restricted.clear();
  state.applied = 0;
});

describe("Partner 월정액 가입 — 광고 제한", () => {
  it("매장이 광고 제한 중이면 403 ad_restricted · 가입(Cash 차감) 함수를 부르지 않음", async () => {
    state.restricted.add(`store:${STORE}`);
    const { POST } = await import("@/app/api/me/delivery-ads/partner/route");
    const res = await POST(post({ op: "apply", storeId: STORE }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: "ad_restricted" });
    expect(state.applied).toBe(0);
  });

  it("사장님 회원이 광고 제한 중이어도 403", async () => {
    state.restricted.add(`member:${MEMBER}`);
    const { POST } = await import("@/app/api/me/delivery-ads/partner/route");
    const res = await POST(post({ op: "apply", storeId: STORE }));
    expect(res.status).toBe(403);
    expect(state.applied).toBe(0);
  });

  it("제한이 없으면 가입 진행 · 해지 요청(cancel_request)은 제한 중에도 막지 않음", async () => {
    const { POST } = await import("@/app/api/me/delivery-ads/partner/route");
    const ok = await POST(post({ op: "apply", storeId: STORE }));
    expect(ok.status).toBe(200);
    expect(state.applied).toBe(1);
    state.restricted.add(`store:${STORE}`);
    const cancel = await POST(post({ op: "cancel_request", storeId: STORE, membershipId: "m1" }));
    expect(cancel.status).toBe(200);
  });
});
