import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupportReferenceAdminHref } from "@/lib/support/support-reference-admin-href";
import {
  lookupSettlementReference,
  settlementReferenceLedgerHref,
  supportSettlementReferenceHref,
} from "@/lib/support/support-settlement-reference-ledger";
import { resolveAdminRouteAccess } from "@/lib/admin/access/admin-route-access";

const SID = "11111111-2222-4333-8444-555555555555";

function fakeSb(rows: { settlement?: unknown; settlementError?: unknown; order?: unknown }): SupabaseClient {
  const from = (table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () =>
        table === "store_settlements"
          ? { data: rows.settlement ?? null, error: rows.settlementError ?? null }
          : { data: rows.order ?? null, error: null },
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

describe("정산-2 support STORE_SETTLEMENT reference → store/order ledger", () => {
  it("support link goes to the server lookup page (not the old ?id= that opened nothing)", () => {
    const link = resolveSupportReferenceAdminHref("STORE_SETTLEMENT", SID);
    expect(link?.href).toBe(`/admin/store-settlements/reference/${SID}`);
    expect(link?.href).not.toContain("?id=");
    expect(supportSettlementReferenceHref(` ${SID} `)).toBe(`/admin/store-settlements/reference/${SID}`);
  });

  it("lookup page uses the same access rule as the fee ledger (business)", () => {
    const a = resolveAdminRouteAccess(supportSettlementReferenceHref(SID));
    const b = resolveAdminRouteAccess("/admin/store-settlements");
    expect(a.matched).toBe(true);
    expect(a.requirement).toEqual(b.requirement);
  });

  it("ledger href carries only the filters AdminStoreCommissionLedgerPage reads", () => {
    expect(settlementReferenceLedgerHref({ storeId: "s1", orderNo: "ORD-1" })).toBe(
      "/admin/store-settlements?tab=ledger&store_id=s1&order_no=ORD-1"
    );
    expect(settlementReferenceLedgerHref({ storeId: "s1", orderNo: null })).toBe(
      "/admin/store-settlements?tab=ledger&store_id=s1"
    );
  });

  it("lookup resolves store and order number", async () => {
    const r = await lookupSettlementReference(
      fakeSb({ settlement: { store_id: "store-a", order_id: "order-a" }, order: { order_no: "DP-0001" } }),
      SID
    );
    expect(r).toEqual({ ok: true, storeId: "store-a", orderNo: "DP-0001" });
  });

  it("lookup: missing row → not_found, query error → lookup_failed, non-uuid → not_found", async () => {
    expect(await lookupSettlementReference(fakeSb({ settlement: null }), SID)).toEqual({ ok: false, error: "not_found" });
    expect(await lookupSettlementReference(fakeSb({ settlementError: { message: "x" } }), SID)).toEqual({
      ok: false,
      error: "lookup_failed",
    });
    expect(await lookupSettlementReference(fakeSb({}), "verify-x")).toEqual({ ok: false, error: "not_found" });
  });
});
