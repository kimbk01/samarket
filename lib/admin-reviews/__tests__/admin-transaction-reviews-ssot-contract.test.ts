import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW_FIELDS,
  ADMIN_TRANSACTION_REVIEW_SELECT_FIELDS,
  parseAdminTransactionReviewsListParams,
} from "@/lib/admin-reviews/admin-transaction-reviews-list";

const ROOT = path.resolve(__dirname, "../../..");

/** 재감사 v2 V-1·V-2·V-6 (운영 DB 에 transaction_reviews.is_hidden_by_admin 있음 — 2026-12-02 조회) */
describe("admin transaction-reviews read SSOT", () => {
  it("목록·상세는 관리자 숨김 칸을 읽는다 · 검색 뷰(숨김 칸 없음)에는 요청하지 않는다", () => {
    expect(ADMIN_TRANSACTION_REVIEW_SELECT_FIELDS.split(", ")).toContain("is_hidden_by_admin");
    expect(ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW_FIELDS.split(", ")).not.toContain("is_hidden_by_admin");
  });

  it("거름 값: 평가 type = good·normal·bad · 상태 = visible·hidden·disputed (reported·1~5점 없음)", () => {
    const p = (q: string) => parseAdminTransactionReviewsListParams(new URLSearchParams(q));
    expect(p("type=bad").type).toBe("bad");
    expect(p("type=5").type).toBe("");
    expect(p("status=reported").status).toBe("");
    expect(p("status=hidden").status).toBe("hidden");
  });

  it("구조 확인 — 익명 키 대체 조회 없음 (V-6)", () => {
    const src = readFileSync(path.join(ROOT, "app/api/admin/transaction-reviews/route.ts"), "utf8");
    expect(src).not.toMatch(/anonKey|createClient\(/);
  });
});
