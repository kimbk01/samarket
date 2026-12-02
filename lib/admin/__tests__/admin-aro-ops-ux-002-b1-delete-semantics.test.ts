/**
 * ARO-OPS-UX-002-B1 — Delete semantics & hard-delete visibility contract.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { translate } from "@/lib/i18n/messages";
import {
  canHardDelete,
  COMMUNITY_COMMENT_ENTITY_ACTION_POLICY,
  COMMUNITY_POST_ENTITY_ACTION_POLICY,
  isBulkActionAllowed,
  listVisibleBulkActions,
  MEMBER_ENTITY_ACTION_POLICY,
  ORDER_ENTITY_ACTION_POLICY,
  SETTLEMENT_ENTITY_ACTION_POLICY,
  STORE_ENTITY_ACTION_POLICY,
  terminologyDisplay,
  TRADE_POST_ENTITY_ACTION_POLICY,
} from "@/lib/admin/management";

const root = process.cwd();
function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

describe("ARO-OPS-UX-002-B1 delete semantics", () => {
  it("B1-1/B1-2 canonical terminology: Hide / Restore / Soft / Hard distinct", () => {
    expect(terminologyDisplay("HIDE", "ko")).toBe("숨김");
    expect(terminologyDisplay("RESTORE", "ko")).toBe("복구");
    expect(terminologyDisplay("SOFT_DELETE", "ko")).toBe("삭제(상태)");
    expect(terminologyDisplay("HARD_DELETE", "ko")).toBe("DB 영구 삭제");
    expect(terminologyDisplay("SOFT_DELETE", "en")).toBe("Delete (status)");
    expect(terminologyDisplay("HARD_DELETE", "en")).toBe("Permanent DB delete");
    expect(terminologyDisplay("SOFT_DELETE", "ko")).not.toBe(terminologyDisplay("HARD_DELETE", "ko"));
    expect(terminologyDisplay("SOFT_DELETE", "ko")).not.toBe(terminologyDisplay("HIDE", "ko"));
  });

  it("B1-3/B1-4/B1-5 Trade: soft label; hard eligibility-gated (B1R)", () => {
    expect(TRADE_POST_ENTITY_ACTION_POLICY.canSoftDelete).toBe(true);
    expect(TRADE_POST_ENTITY_ACTION_POLICY.hardDeleteAvailable).toBe(true);
    expect(canHardDelete(TRADE_POST_ENTITY_ACTION_POLICY)).toBe(true);
    expect(listVisibleBulkActions(TRADE_POST_ENTITY_ACTION_POLICY)).toEqual([
      "restore",
      "hide",
      "soft_delete",
      "hard_delete",
    ]);
    expect(isBulkActionAllowed(TRADE_POST_ENTITY_ACTION_POLICY, "hard_delete")).toBe(true);

    // 거래 Admin 설계 v2 §F-1: posts-management 표(삭제)는 TradePostsPage 로 교체 — 영구 삭제는 bulk-delete(최고 관리자·사유 필수)만.
    const bulkDelete = read("app/api/admin/posts/bulk-delete/route.ts");
    expect(bulkDelete).toContain("requireSuperAdmin");
    expect(bulkDelete).toContain("reason_required");
    expect(TRADE_POST_ENTITY_ACTION_POLICY.hardMutationOwner).toMatch(/bulk-delete/);
    expect(TRADE_POST_ENTITY_ACTION_POLICY.softMutationOwner).toMatch(/BulkAdminPostStatus|updatePostStatusAdmin/);
  });

  it("B1-6/B1-7/B1-8/B1-9 Community: row soft; bulk hard visible; real owner; stronger confirm", () => {
    expect(COMMUNITY_POST_ENTITY_ACTION_POLICY.canSoftDelete).toBe(true);
    expect(COMMUNITY_POST_ENTITY_ACTION_POLICY.hardDeleteAvailable).toBe(true);
    expect(canHardDelete(COMMUNITY_POST_ENTITY_ACTION_POLICY)).toBe(true);
    expect(listVisibleBulkActions(COMMUNITY_POST_ENTITY_ACTION_POLICY)).toEqual([
      "hide",
      "restore",
      "soft_delete",
      "hard_delete",
    ]);
    expect(COMMUNITY_POST_ENTITY_ACTION_POLICY.hardMutationOwner).toContain(
      "/api/admin/community/engine/posts/bulk-delete"
    );
    expect(COMMUNITY_POST_ENTITY_ACTION_POLICY.softConfirmMode).toBe("danger_confirm");
    expect(COMMUNITY_POST_ENTITY_ACTION_POLICY.hardConfirmMode).toBe("strong_danger_confirm");

    // 설계 v2 §C-0-2: 「삭제」 L2(사유) · 「영구 삭제」 L3(사유 + 재입력, 최고 관리자) — CommunityActionSheet
    const posts = read("app/admin/community/posts/AdminPostsPageContent.tsx");
    expect(posts).toContain("data-admin-mgmt-row-soft-delete");
    expect(posts).toContain("data-admin-mgmt-hard-delete");
    expect(posts).toContain("/api/admin/community/engine/posts/bulk-delete");
    // 정보 공유 설계 v2 §5-4 · E2 (Owner 2026-12-02 「계획안대로」): L3 재입력 = 대상명 — 1건이면 글 제목, 여러 건이면 건수
    expect(posts).toMatch(/retypeValue=\{\s*selectedRows\.length === 1/);
    expect(translate("ko", "admin_community_posts_hard_delete_btn")).toBe("영구 삭제");
    expect(posts).toMatch(/disabled=\{!isSuperAdmin\}/);
    expect(posts).toContain("COMMUNITY_HARD_DELETE_BLOCK_KEY");
    expect(posts).not.toContain("admin_community_danger_zone");
  });

  it("B1-10 Comments: list/bulk delete is soft; hard delete only one at a time from the detail sheet (info-share stage 3 C4)", () => {
    expect(COMMUNITY_COMMENT_ENTITY_ACTION_POLICY.hardDeleteAvailable).toBe(true);
    expect(canHardDelete(COMMUNITY_COMMENT_ENTITY_ACTION_POLICY)).toBe(true);
    expect(COMMUNITY_COMMENT_ENTITY_ACTION_POLICY.hardMutationOwner).toBe(
      "POST /api/admin/community/engine/comments/:id/hard-delete"
    );
    // 일괄 영구 삭제는 없다
    expect(listVisibleBulkActions(COMMUNITY_COMMENT_ENTITY_ACTION_POLICY)).not.toContain(
      "hard_delete"
    );
    const sheet = read("components/admin/community/comments/AdminCommunityCommentDetailSheet.tsx");
    expect(sheet).toContain("/hard-delete");
    expect(sheet).toContain("retypeValue");
    const comments = read("components/admin/community/AdminCommunityCommentsPage.tsx");
    expect(comments).toContain("data-admin-mgmt-row-soft-delete");
    expect(comments).not.toMatch(/id:\s*"hard_delete"/);
    expect(comments).not.toContain("retypeValue");
    expect(comments).not.toContain("bulk-delete");
  });

  it("B1-11/B1-12 protected entities: Store/Order/Settlement hard blocked; Member purge gated", () => {
    for (const p of [
      STORE_ENTITY_ACTION_POLICY,
      ORDER_ENTITY_ACTION_POLICY,
      SETTLEMENT_ENTITY_ACTION_POLICY,
    ]) {
      expect(p.hardDeleteAvailable).toBe(false);
      expect(canHardDelete(p)).toBe(false);
      expect(isBulkActionAllowed(p, "hard_delete")).toBe(false);
      expect(p.hardConfirmMode).toBe("blocked");
    }
    // Owner FULL SSOT: member purge allowed via dedicated /delete + strong confirm (not generic wipe).
    expect(MEMBER_ENTITY_ACTION_POLICY.hardDeleteAvailable).toBe(true);
    expect(MEMBER_ENTITY_ACTION_POLICY.hardConfirmMode).toBe("strong_danger_confirm");
    expect(MEMBER_ENTITY_ACTION_POLICY.hardMutationOwner).toMatch(/mode=purge/);
  });

  it("B1-13/B1-14 shared policy owner only — no parallel delete system invented in UI", () => {
    const bulk = read("components/admin/management/AdminManagementBulkBar.tsx");
    expect(bulk).toContain("isBulkActionAllowed");
    expect(bulk).toContain("data-admin-mgmt-hard-delete");
    expect(bulk).not.toMatch(/createDeletePolicy|newDeleteSsot/i);
  });
});
