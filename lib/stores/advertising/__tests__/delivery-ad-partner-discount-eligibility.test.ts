/**
 * P6 — Partner 광고 할인 자격 한 함수 (설계 docs/audit/dipick-audit-2026-12-05/design-partner.md P6).
 * 연장 견적도 기간이 끝난 멤버십(상태 미정리)에는 할인하지 않는다.
 */
import { describe, expect, it } from "vitest";
import { adminExtendDeliveryAdCampaign } from "@/lib/stores/advertising/admin-delivery-ad-extension-writer";

type Row = Record<string, unknown>;

function makeSb(membership: Row | null) {
  const rpcCalls: Array<{ name: string; args: Row }> = [];
  const sb = {
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args });
      return { data: { ok: true, payment_status: "CHARGED", snapshot_id: "snap" }, error: null };
    },
    from(table: string) {
      const b: Record<string, unknown> = {};
      for (const k of ["select", "eq", "in", "order", "limit", "neq", "is", "gt", "lte"]) b[k] = () => b;
      b.maybeSingle = async () => {
        if (table === "delivery_ad_partner_memberships") return { data: membership, error: null };
        if (table.includes("extension_polic")) {
          return {
            data: {
              extension_enabled: true,
              additional_day_price_minor: 10000,
              currency: "PHP",
              minimum_extension_days: 1,
              maximum_extension_days: 30,
              extension_unit_days: 1,
            },
            error: null,
          };
        }
        return {
          data: {
            id: "c1",
            lifecycle_status: "ACTIVE",
            start_at: "2026-12-01T00:00:00Z",
            end_at: "2026-12-10T00:00:00Z",
            updated_at: "u1",
            store_id: "s1",
            owner_user_id: "o1",
            campaign_source: "OWNER_PAID",
          },
          error: null,
        };
      };
      return b;
    },
  };
  return { sb, rpcCalls };
}

const run = (membership: Row | null) => {
  const { sb, rpcCalls } = makeSb(membership);
  return adminExtendDeliveryAdCampaign(sb as never, {
    adminUserId: "adm",
    productKind: "store_sponsored" as never,
    campaignId: "c1",
    expectedUpdatedAt: "u1",
    requestedDays: 3,
    extensionKind: "PAID" as never,
    reason: "연장",
  }).then(() => rpcCalls.find((c) => c.name === "admin_delivery_ad_extend")?.args);
};

describe("P6 연장 견적 할인 = 기간 안 멤버십만", () => {
  it("ACTIVE 이지만 기간이 어제 끝났으면 할인 0", async () => {
    const args = await run({
      id: "m1",
      store_id: "s1",
      status: "ACTIVE",
      period_start: "2026-01-01T00:00:00Z",
      period_end: "2026-01-31T00:00:00Z",
      advertising_discount_percent_snapshot: 20,
    });
    expect(args?.p_discount_percent).toBe(0);
  });

  it("기간 안 ACTIVE 면 기록된 할인율", async () => {
    const args = await run({
      id: "m1",
      store_id: "s1",
      status: "ACTIVE",
      period_start: "2026-01-01T00:00:00Z",
      period_end: "2099-01-31T00:00:00Z",
      advertising_discount_percent_snapshot: 20,
    });
    expect(args?.p_discount_percent).toBe(20);
  });
});
