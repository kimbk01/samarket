/** 재감사 v2 §6-13 (감사 E1) — 메뉴(카테고리) 저장 실패 때 브라우저 예외 문장·코드 원문을 보이지 않는다 */
import "@/lib/i18n/admin-catalog";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

afterEach(() => vi.unstubAllGlobals());

describe("카테고리 관리 쓰기 — 실패 문구", () => {
  it("네트워크 끊김(Failed to fetch) → 네트워크 문구", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const { postCategoryAdminOp } = await import("@/lib/categories/admin/category-admin-api");
    const res = await postCategoryAdminOp({ op: "delete", id: "x" });
    expect(res.ok).toBe(false);
    const err = (res as { error: string }).error;
    expect(err).not.toContain("Failed to fetch");
    expect(err).toBe(translate("ko", "common_network_error"));
  });
  it("표에 없는 코드(http_500·forbidden) → 원문 아님", async () => {
    const { categoryAdminErrorText } = await import("@/lib/categories/admin/category-admin-api");
    expect(categoryAdminErrorText("http_500")).not.toBe("http_500");
    expect(categoryAdminErrorText("forbidden")).not.toBe("forbidden");
  });
});
