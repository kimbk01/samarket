/**
 * 어드민 마켓 최종 감사 W2 — 거래 후기 목록 보강 (가짜 DB, 동작 시험).
 * 빠진 글 한 건씩 다시 읽기 제거 · 회원 profiles 1회 · 탈퇴 회원은 회원 번호 대신 탈퇴 플래그(E3).
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it } from "vitest";
import { enrichAdminTransactionReviews } from "@/lib/admin-reviews/admin-transaction-reviews-list";
import type { TransactionReviewDbRow } from "@/lib/admin-reviews/map-transaction-review-to-admin";

type Call = { table: string; filters: Array<[string, string, unknown]>; selectCols?: string };
const calls: Call[] = [];
let handler: (c: Call) => { data: unknown; error: unknown } = () => ({ data: [], error: null });

function from(table: string) {
  const call: Call = { table, filters: [] };
  const b: Record<string, unknown> = {};
  const chain =
    (fn: (...a: unknown[]) => void) =>
    (...a: unknown[]) => {
      fn(...a);
      return b;
    };
  const resolve = () => {
    calls.push(call);
    return Promise.resolve(handler(call));
  };
  Object.assign(b, {
    select: chain((cols) => {
      call.selectCols = String(cols);
    }),
    in: chain((c, v) => call.filters.push(["in", String(c), v])),
    eq: chain((c, v) => call.filters.push(["eq", String(c), v])),
    maybeSingle: resolve,
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
  });
  return b;
}
const sb = { from };

const row = (id: string, product: string, reviewer: string, reviewee: string): TransactionReviewDbRow => ({
  id,
  product_id: product,
  room_id: "pc1",
  reviewer_id: reviewer,
  reviewee_id: reviewee,
  role_type: "buyer_to_seller",
  public_review_type: "good",
  created_at: "2026-12-01T00:00:00Z",
  rating_status: "disputed",
});

beforeEach(() => {
  calls.length = 0;
  handler = (c) => {
    if (c.table === "profiles")
      return {
        data: [
          { id: "u1", display_name: "Kim", nickname: null, username: "kim", status: "active", deleted_at: null },
          { id: "u3", display_name: "Gone", nickname: null, username: "gone", status: "deleted", deleted_at: null },
        ],
        error: null,
      };
    return { data: [], error: null };
  };
});

describe("거래 후기 목록 보강", () => {
  it("빠진 글을 한 건씩 다시 읽지 않는다 (글 조회 1회)", async () => {
    await enrichAdminTransactionReviews(sb, [row("r1", "p-missing-1", "u1", "u2"), row("r2", "p-missing-2", "u1", "u2")]);
    const postReads = calls.filter((c) => c.table === "posts");
    expect(postReads).toHaveLength(1);
    expect(postReads[0].filters.some((f) => f[0] === "eq")).toBe(false);
  });

  it("회원 profiles 1회 (상태·탈퇴 시각 포함)", async () => {
    await enrichAdminTransactionReviews(sb, [row("r1", "p1", "u1", "u2")]);
    const prof = calls.filter((c) => c.table === "profiles");
    expect(prof).toHaveLength(1);
    expect(prof[0].selectCols).toContain("status");
    expect(prof[0].selectCols).toContain("deleted_at");
  });

  it("E3: 탈퇴 회원(행 없음·status deleted)은 이름 자리에 회원 번호를 쓰지 않고 탈퇴 플래그", async () => {
    const [a, b] = await enrichAdminTransactionReviews(sb, [row("r1", "p1", "u1", "u2"), row("r2", "p1", "u3", "u1")]);
    expect(a.reviewerNickname).toBe("Kim");
    expect(a.reviewerWithdrawn).toBe(false);
    expect(a.targetNickname).toBe("");
    expect(a.targetWithdrawn).toBe(true);
    expect(a.targetNickname).not.toContain("u2");
    expect(b.reviewerWithdrawn).toBe(true);
    expect(b.reviewerNickname).toBe("");
    expect(b.reviewerUsername).toBeNull();
    expect(a.ratingStatus).toBe("disputed");
  });
});
