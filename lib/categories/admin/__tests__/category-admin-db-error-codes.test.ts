/**
 * 어드민 감사 9단계 재감사 — 카테고리 저장 실패를 원인별 고정 코드로 (DB 원문 비노출) + 화면 문구(ko·en 키).
 * 23505(unique, 같은 주소) → slug_taken · 23503(FK, 연결된 글) → category_in_use · 그 밖 → create_failed 등.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록
import { describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

let dbError: { code?: string; message: string } | null = null;

function builder() {
  const target: Record<string, unknown> = {};
  const proxy: unknown = new Proxy(target, {
    get(_t, prop: string) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: null, error: dbError });
      return () => proxy;
    },
  });
  return proxy;
}

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, sb: { from: () => builder() }, userId: "admin-1" }),
}));

async function create() {
  const { POST } = await import("@/app/api/admin/trade/categories/route");
  const { NextRequest } = await import("next/server");
  const res = await POST(
    new NextRequest("https://x.test/api/admin/trade/categories", {
      method: "POST",
      body: JSON.stringify({ op: "create", category: { name: "가구", name_en: "Furniture", slug: "furniture" } }),
    })
  );
  return { status: res.status, text: await res.text() };
}

describe("카테고리 저장 실패 — 원인별 고정 코드", () => {
  it("같은 주소(unique 위반) → slug_taken, DB 원문 없음", async () => {
    dbError = { code: "23505", message: 'duplicate key value violates unique constraint "categories_slug_key"' };
    const r = await create();
    expect(r.status).toBe(409);
    expect(JSON.parse(r.text).error).toBe("slug_taken");
    expect(r.text).not.toContain("duplicate key");
  });

  it("연결된 기록(FK 위반) → category_in_use", async () => {
    dbError = { code: "23503", message: "violates foreign key constraint" };
    const r = await create();
    expect(JSON.parse(r.text).error).toBe("category_in_use");
    expect(r.text).not.toContain("foreign key");
  });

  it("그 밖의 DB 오류 → create_failed (원문 없음)", async () => {
    dbError = { code: "XX000", message: "internal secret detail" };
    const r = await create();
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text).error).toBe("create_failed");
    expect(r.text).not.toContain("secret detail");
  });
});

describe("카테고리 실패 문구 — ko·en 키", () => {
  it("새 코드 4개는 두 언어 문구가 있고 화면 함수가 키를 문구로 바꾼다", async () => {
    for (const key of [
      "admin_category_err_slug_taken",
      "admin_category_err_create_failed",
      "admin_category_err_update_failed",
      "admin_category_err_delete_blocked",
    ] as const) {
      expect(translate("ko", key)).not.toBe(key);
      expect(translate("en", key)).not.toMatch(/[가-힣]/);
    }
    const { categoryAdminErrorText } = await import("@/lib/categories/admin/category-admin-api");
    for (const code of ["slug_taken", "create_failed", "update_failed", "delete_blocked", "category_in_use"]) {
      expect(categoryAdminErrorText(code)).not.toBe(code);
    }
  });
});
