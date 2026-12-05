/**
 * S5 (2026-12-05) — 메뉴판 배지·대표 카드 제목·바로가기 문구: 한국어만 넣으면 400 (DB 쓰기 전에 막음).
 */
import { describe, expect, it, vi } from "vitest";

const touched: string[] = [];
const fakeSb = new Proxy(
  {},
  {
    get: (_t, prop) => {
      touched.push(String(prop));
      throw new Error("db_should_not_be_touched");
    },
  }
);

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
}));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => fakeSb }));

import { PATCH } from "@/app/api/admin/stores/delivery-menus/route";

const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost/api/admin/stores/delivery-menus", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );

async function expectEnglishRequired(body: unknown) {
  const res = await patch(body);
  expect(res.status).toBe(400);
  expect(((await res.json()) as { error?: string }).error).toBe("english_text_required");
  expect(touched).toHaveLength(0);
}

describe("S5 PATCH /api/admin/stores/delivery-menus English text required", () => {
  it("badge_text without badge_text_en → 400", async () => {
    await expectEnglishRequired({ id: "m1", patch: { badge_text: "신규" } });
  });

  it("feature_title without feature_title_en → 400", async () => {
    await expectEnglishRequired({ id: "m1", patch: { feature_title: "오늘의 추천", feature_bg: "#00704A" } });
  });

  it("shortcut caption without caption_en → 400", async () => {
    await expectEnglishRequired({ root_id: "r1", shortcuts: [{ store_id: "s1", caption: "인기" }] });
  });
});
