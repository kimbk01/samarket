import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("admin popup ops CTA wiring", () => {
  // 어드민 감사 9단계 L4: 연결된 화면이 없던 옛 광고 작업 화면(AdminAdvertisingWorkspace) 삭제 — 그 화면 검사 정리

  it("drawer actions allow popup draft delete", () => {
    const src = read("lib/admin/advertising-workspace/resolve-drawer-actions.ts");
    expect(src).toContain('bucket === "draft"');
    expect(src).toContain('"delete_safe_draft"');
    expect(src).toContain("filterWorkspaceActionsByMode");
  });

  it("workspace action route wires popup draft delete writer", () => {
    const src = read("app/api/admin/advertising-workspace/action/route.ts");
    expect(src).toContain("adminDeletePlatformPopupDraftCampaign");
    expect(src).toContain('action === "delete_safe_draft"');
  });

  it("Admin Direct detail hides human review CTA and exposes delete", () => {
    const src = read("components/admin/platform-popup/AdminPlatformPopupDetailWorkspace.tsx");
    expect(src).toContain("isAdminDirect");
    expect(src).toContain("data-admin-popup-delete-draft");
    expect(src).toContain("data-admin-popup-pause");
    expect(src).toContain("!isAdminDirect");
    expect(src).toContain("admin_platform_popup_action_submit_review");
  });

  it("authority matrix allows platform_popup DELETE_DRAFT", () => {
    const src = read("lib/ads/admin-authority-matrix.ts");
    expect(src).toMatch(/platform_popup:\s*\{[\s\S]*DELETE_DRAFT:\s*"Y"/);
  });
});
