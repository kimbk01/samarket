/**
 * S1 (2026-12-05) — 어드민 홈 선반 저장: 선반 허용 원천 밖이면 400 (DB 쓰기 전에 막음).
 */
import { describe, expect, it, vi } from "vitest";

const writes: string[] = [];
const fakeSb = new Proxy(
  {},
  {
    get: (_t, prop) => {
      writes.push(String(prop));
      throw new Error("db_should_not_be_touched");
    },
  }
);

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
}));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => fakeSb }));

import { PUT } from "@/app/api/admin/stores-home-shelves/route";

const put = (body: unknown) =>
  PUT(
    new Request("http://localhost/api/admin/stores-home-shelves", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }) as never
  );

describe("S1 PUT /api/admin/stores-home-shelves data source lock", () => {
  it("editorial_promo + order_now → 400 data_source_not_supported_for_shelf", async () => {
    const res = await put({
      expectedRevision: 1,
      shelves: [{ shelfId: "editorial_promo", enabled: true, order: 3, max: 10, productConfig: { dataSource: "order_now" } }],
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error?: string };
    expect(json.error).toBe("data_source_not_supported_for_shelf");
    expect(writes).toHaveLength(0);
  });

  it("rest_stores on a food shelf stays blocked (H-09)", async () => {
    const res = await put({
      expectedRevision: 1,
      shelves: [{ shelfId: "order_now", enabled: true, order: 0, max: 10, productConfig: { dataSource: "rest_stores" } }],
    });
    expect(res.status).toBe(400);
  });
});
