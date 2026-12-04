/**
 * ARO-OPS-UX-002-B1R — Delete operation UX close (no prompt loop; eligibility hard delete).
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COMMUNITY_POST_ENTITY_ACTION_POLICY,
  isBulkActionAllowed,
  listVisibleBulkActions,
  TRADE_POST_ENTITY_ACTION_POLICY,
  terminologyDisplay,
} from "@/lib/admin/management";
import {
  buildAdminPrelaunchResetHref,
  DOMAIN_RESET_SCOPE_PRESETS,
} from "@/lib/admin/prelaunch-reset/domain-reset-entry";

const root = process.cwd();
function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

describe("ARO-OPS-UX-002-B1R delete operation UX", () => {
  it("R1–R3 Trade soft bulk uses one-confirm helper (no per-id prompt loop)", () => {
    // 거래 Admin 설계 v2 §F-1-1: 숨김·삭제는 posts.moderation_state 를 RPC 한 번으로 바꾼다 (사유 필수, status 직접 쓰기 없음).
    const route = read("app/api/admin/trade/posts/[id]/moderation/route.ts");
    expect(route).toContain("requireTradeAdmin");
    expect(route).toContain('"admin_trade_post_moderate"');
    expect(route).toContain("reason_required");
    expect(route).not.toMatch(/status:\s*"hidden"/);
  });

  it("R5–R6 Trade 영구 삭제 없음 — 화면 없던 bulk-delete API 삭제 (재감사 v2 §7 · 2026-12-04)", () => {
    expect(TRADE_POST_ENTITY_ACTION_POLICY.hardDeleteAvailable).toBe(false);
    expect(isBulkActionAllowed(TRADE_POST_ENTITY_ACTION_POLICY, "hard_delete")).toBe(false);
    expect(listVisibleBulkActions(TRADE_POST_ENTITY_ACTION_POLICY)).not.toContain("hard_delete");
    expect(existsSync(join(root, "app/api/admin/posts/bulk-delete/route.ts"))).toBe(false);
  });

  it("R8–R10 Community hard CTA stronger than soft in BulkBar", () => {
    expect(COMMUNITY_POST_ENTITY_ACTION_POLICY.hardDeleteAvailable).toBe(true);
    const bar = read("components/admin/management/AdminManagementBulkBar.tsx");
    expect(bar).toContain("CRITICAL_DANGER");
    expect(bar).toContain("ring-2 ring-sam-danger");
    expect(terminologyDisplay("HARD_DELETE", "ko")).toBe("DB 영구 삭제");
    expect(terminologyDisplay("SOFT_DELETE", "ko")).toBe("삭제(상태)");
  });

  it("R11–R12 Chat terminology aligned to hide-list vs permanent DB delete", () => {
    const catalog = read("lib/i18n/catalog/admin.ts");
    expect(catalog).toMatch(/admin_chat_remove_list_only:\s*"관리 목록에서만? 숨김/);
    expect(catalog).toMatch(/admin_chat_delete_from_db:\s*"DB 영구 삭제"/);
    const chats = read("components/admin/chats/AdminChatListPage.tsx");
    expect(chats).toContain('data-admin-mgmt-hard-delete="1"');
    // R1-A: 확인 문구는 정책 상수(CHAT_ROOM_HARD_DELETE_CONFIRM_TEXT = "DELETE") — 옛 채팅 기록은 시트 S6 (L3 재입력).
    // 최종 감사 C7: 목록 화면의 옛 confirmAdminAction 삭제 경로(다른 모드 전용)는 지움 — 재입력은 시트가 한다.
    expect(chats).toContain("AdminChatHardDeleteSheet");
    expect(read("components/admin/chats/AdminChatSheets.tsx")).toContain("retypeValue={CHAT_ROOM_HARD_DELETE_CONFIRM_TEXT}");
  });

  it("R14 Domain reset entry prefills domain on Data Reset SSOT", () => {
    expect(buildAdminPrelaunchResetHref(DOMAIN_RESET_SCOPE_PRESETS.trade)).toBe(
      "/admin/system/data-reset?domain=market"
    );
    expect(buildAdminPrelaunchResetHref(DOMAIN_RESET_SCOPE_PRESETS.community)).toContain(
      "domain=community"
    );
    expect(buildAdminPrelaunchResetHref(DOMAIN_RESET_SCOPE_PRESETS.chat)).toContain("domain=chat");
    expect(read("app/admin/system/data-reset/page.tsx")).toContain("AdminDataResetPage");
  });
});
