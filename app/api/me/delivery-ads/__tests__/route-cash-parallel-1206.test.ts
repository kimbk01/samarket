/**
 * 디픽 재감사 2026-12-06 D11 — 사장님 광고 목록의 매장별 Cash 잔액을 매장 수만큼 직렬로 조회했다.
 * 시험: 매장 2개 잔액 조회가 동시에 진행되고(최대 동시 2), 실패 매장은 null 로 남는다.
 */
import { describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({ inFlight: 0, maxInFlight: 0 }));

vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: async () => "owner-1" }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: async () => ({ ok: true }) }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => ({}) }));
vi.mock("@/lib/me/load-me-stores-for-user", () => ({
  loadMeStoresListForUser: async () => ({
    ok: true,
    stores: [
      { id: "s-1", store_name: "A", approval_status: "approved", is_visible: true, store_kind: "real" },
      { id: "s-2", store_name: "B", approval_status: "approved", is_visible: true, store_kind: "real" },
    ],
  }),
}));
vi.mock("@/lib/stores/advertising/owner-store-sponsored-writer", () => ({
  listOwnerSponsoredCampaignsForStores: async () => [],
}));
vi.mock("@/lib/stores/advertising/owner-banner-writer", () => ({
  listOwnerBannerCampaignsForStores: async () => [],
}));
vi.mock("@/lib/stores/advertising/delivery-ad-operations-unread", () => ({
  listOwnerDeliveryAdOperationsUnreadByCampaignIds: async () => ({}),
}));
vi.mock("@/lib/stores/advertising/canonical-business-cash-writer", () => ({
  loadStoreBusinessCashBalance: async (_sb: unknown, sid: string) => {
    probe.inFlight += 1;
    probe.maxInFlight = Math.max(probe.maxInFlight, probe.inFlight);
    await new Promise((r) => setTimeout(r, 30));
    probe.inFlight -= 1;
    return { balanceMinor: sid === "s-1" ? 5000 : null, currency: "PHP" };
  },
}));

import { GET } from "@/app/api/me/delivery-ads/route";

describe("D11 매장별 잔액 병렬", () => {
  it("매장 2개 잔액을 동시에 조회 · 실패 매장 null 유지", async () => {
    const res = await GET();
    const json = (await res.json()) as { ok: boolean; businessCash: { byStoreId: Record<string, number | null> } };
    expect(json.ok).toBe(true);
    expect(probe.maxInFlight).toBe(2);
    expect(json.businessCash.byStoreId).toEqual({ "s-1": 5000, "s-2": null });
  });
});
