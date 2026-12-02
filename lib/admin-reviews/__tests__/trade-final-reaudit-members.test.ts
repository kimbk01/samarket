/** 최종 감사 재감사 — 후기 화면 회원 읽기가 실패하면 「모두 탈퇴」로 바꾸지 않고 오류 */
import { describe, expect, it } from "vitest";
import { loadAdminReviewMemberIdentities } from "@/lib/admin-reviews/batch-nicknames-server";

function sbWith(profiles: { data: unknown; error: unknown }) {
  return {
    from: () => ({
      select: () => ({ in: async () => profiles }),
    }),
  };
}

describe("loadAdminReviewMemberIdentities", () => {
  it("profiles 읽기 실패 → 던진다 (탈퇴 표시 없음)", async () => {
    await expect(loadAdminReviewMemberIdentities(sbWith({ data: null, error: { message: "denied" } }), ["u1", "u2"])).rejects.toThrow(
      "admin_review_members_read_failed"
    );
  });
  it("정상: 탈퇴 표시(status deleted)만 탈퇴", async () => {
    const r = await loadAdminReviewMemberIdentities(
      sbWith({ data: [{ id: "u1", nickname: "가", status: "verified_user", deleted_at: null }, { id: "u2", status: "deleted" }], error: null }),
      ["u1", "u2"]
    );
    expect([...r.withdrawn]).toEqual(["u2"]);
  });
});
