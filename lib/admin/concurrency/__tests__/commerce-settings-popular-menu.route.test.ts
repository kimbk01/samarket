import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, filterValue, type FakeCall, type FakeResult } from "./fake-supabase-query";

let handler: (call: FakeCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeSupabase((c) => handler(c));
const appendAuditLog = vi.fn();

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: {} }),
}));
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => true }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => fake.sb }));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => appendAuditLog(...a) }));
vi.mock("@/lib/audit/request-meta", () => ({ getAuditRequestMeta: () => ({ ip: null, userAgent: null }) }));
vi.mock("@/lib/stores/load-commerce-settings", () => ({
  loadCommerceSettings: async () => ({
    autoCompleteDays: 7,
    settlementFeeBp: 0,
    settlementDelayDays: 0,
    popularMenuWindowDays: 30,
    popularMenuMinQty: 1,
    popularMenuTopN: 5,
    popularMenuRecommendedMax: 10,
  }),
  listCommerceSettingKeysInDb: async () => new Set<string>(["popular_menu_top_n"]),
}));
vi.mock("@/lib/stores/order-match-alert-sound", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stores/order-match-alert-sound")>()),
  getOrderMatchAlertSoundUrl: async () => null,
}));

import { GET, PUT } from "@/app/api/admin/commerce-settings/route";

const LOADED = "2026-12-02T01:00:00.123+00:00";
const url = "https://x.test/api/admin/commerce-settings";

function req(body: Record<string, unknown>) {
  return new Request(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
});

describe("commerce settings — popular menu 4 fields (연동-3)", () => {
  it("GET returns the 4 effective values and saved flags", async () => {
    handler = (c) => (c.op === "select" ? { data: [], error: null } : { data: null, error: null });
    const res = await GET();
    const j = (await res.json()) as {
      effective: Record<string, number>;
      overridden_in_db: Record<string, boolean>;
    };
    expect(j.effective).toMatchObject({
      popular_menu_window_days: 30,
      popular_menu_min_qty: 1,
      popular_menu_top_n: 5,
      popular_menu_recommended_max: 10,
    });
    expect(j.overridden_in_db.popular_menu_top_n).toBe(true);
    expect(j.overridden_in_db.popular_menu_window_days).toBe(false);
  });

  it.each([
    ["popular_menu_window_days", 0],
    ["popular_menu_window_days", 366],
    ["popular_menu_min_qty", 0],
    ["popular_menu_top_n", 51],
    ["popular_menu_recommended_max", -1],
    ["popular_menu_recommended_max", 31],
    ["popular_menu_top_n", 2.5],
    ["popular_menu_top_n", "5"],
  ])("400 invalid_popular_menu_value for %s=%s (no write)", async (field, value) => {
    handler = (c) => (c.op === "select" ? { data: [], error: null } : { data: null, error: null });
    const res = await PUT(req({ [field]: value, expected_updated_at: { [field]: null } }));
    expect(res.status).toBe(400);
    const j = (await res.json()) as { error: string; field: string };
    expect(j.error).toBe("invalid_popular_menu_value");
    expect(j.field).toBe(field);
    expect(fake.calls.some((c) => c.op !== "select")).toBe(false);
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("saves a valid value by CAS update and writes audit with before values", async () => {
    handler = (c) =>
      c.op === "select"
        ? { data: [{ key: "popular_menu_top_n", updated_at: LOADED }], error: null }
        : { data: { key: "popular_menu_top_n" }, error: null };
    const res = await PUT(req({ popular_menu_top_n: 8, expected_updated_at: { popular_menu_top_n: LOADED } }));
    expect(res.status).toBe(200);
    const upd = fake.calls.find((c) => c.op === "update")!;
    expect(filterValue(upd, "eq", "key")).toBe("popular_menu_top_n");
    expect(filterValue(upd, "eq", "updated_at")).toBe(LOADED);
    expect((upd.values as { value_json: unknown }).value_json).toEqual({ value: 8 });
    expect(appendAuditLog).toHaveBeenCalledTimes(1);
    const audit = appendAuditLog.mock.calls[0]![1] as { before_json: Record<string, number> };
    expect(audit.before_json.popular_menu_top_n).toBe(5);
  });

  it("requires expected_updated_at for each written popular field", async () => {
    handler = (c) => (c.op === "select" ? { data: [], error: null } : { data: null, error: null });
    const res = await PUT(req({ popular_menu_window_days: 14 }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("expected_updated_at_required");
  });
});
