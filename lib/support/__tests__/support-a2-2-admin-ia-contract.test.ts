import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { adminMenu } from "@/components/admin/admin-menu";
import { requireAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";

function read(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8");
}

describe("A2-2 admin support IA / badge SSOT", () => {
  it("(구조 확인) menu exposes Support Center + archive; store-inquiries not primary (ARO-OPS-UX-002-B7)", () => {
    // CUT J: Support is top-level workspace (not nested cp-support under Customer Platform).
    // B7: legacy /admin/store-inquiries route KEEP, primary nav HIDE.
    const support = requireAdminMenuByKey(adminMenu, "support");
    const paths = (support.children ?? []).flatMap(function walk(n): string[] {
      const own = n.path ? [n.path] : [];
      return [...own, ...(n.children ?? []).flatMap(walk)];
    });
    expect(paths).toContain("/admin/support");
    expect(paths).toContain("/admin/support/archive");
    expect(paths).not.toContain("/admin/store-inquiries");
    expect(paths).not.toContain("/admin/member-notes?kind=inquiry");
    expect(paths).not.toContain("/admin/member-notes?kind=inbox");
    expect(paths).not.toContain("/admin/platform-inquiries");
  });

  it("(구조 확인) actionable badge authority exists — 화면 호출처 0 이던 summary API 는 제거(최종 감사 L12, 벨 숫자와 중복)", () => {
    expect(existsSync(join(process.cwd(), "app/api/admin/support/summary/route.ts"))).toBe(false);
    const svc = read("lib/support/support-case-service.ts");
    expect(svc).not.toContain("getAdminSupportSummary");
    const sidebar = read("components/admin/sidebar/AdminSidebarItem.tsx");
    expect(sidebar).toContain("sumAdminQueueCountsForMenuKey(item.key, queueCategories)");
    const registry = read("lib/admin/admin-action-queue-registry.ts");
    expect(registry).toMatch(/key: "support_actionable"[\s\S]*?sidebarMenuKeys: \["cp-support-center"\]/);
    expect(registry).not.toContain('"cp-member-inquiry"');
  });

  it("(구조 확인) AdminSupportPage wires assign and priority UI", () => {
    const page = read("components/admin/support/AdminSupportPage.tsx");
    expect(page).toContain('action: "assign"');
    expect(page).toContain('action: "priority"');
    expect(page).toContain("data-admin-support-assign-self");
    expect(page).toContain("data-admin-support-priority");
    expect(page).toContain("상담 종료");
    expect(page).toContain("INTERNAL_NOTE");
    expect(page).toContain('data-admin-support-console="3col"');
    expect(page).toContain("data-admin-support-queue");
    expect(page).toContain("data-admin-support-center");
    expect(page).toContain("data-admin-support-context");
    expect(page).toContain("data-admin-support-composer");
    // Console redesign (Owner-approved 2026-10-05): queue | conversation, info panel on toggle.
    expect(page).toContain("lg:grid-cols-[320px_minmax(0,1fr)]");
    expect(page).toContain("lg:grid-cols-[320px_minmax(0,1fr)_300px]");
  });

  it("(구조 확인) legacy admin writers return 410", () => {
    expect(read("app/api/admin/member-notes/route.ts")).toContain("legacy_writer_disabled");
    expect(read("app/api/admin/member-notes/[threadId]/route.ts")).toContain(
      "legacy_writer_disabled"
    );
    // 어드민 재감사 v2 §7 (2026-12-04): platform-inquiries/[id] 는 410 만 돌려주던 route 라 삭제
    expect(() => read("app/api/admin/platform-inquiries/[id]/route.ts")).toThrow();
  });

  it("(구조 확인) action queue counts support_actionable not legacy Care/platform", () => {
    // R8: 고객지원 화면과 같은 탭 필터(applySupportCaseTabFilter "ACTIONABLE" = OPEN·WAITING_ADMIN)
    const q = read("lib/admin/admin-action-queue.ts");
    const types = read("lib/support/support-case-types.ts");
    expect(q).toContain("support_actionable");
    expect(q).toMatch(/applySupportCaseTabFilter\([^;]*"ACTIONABLE"\)/);
    expect(types).toContain('ACTIONABLE: ["OPEN", "WAITING_ADMIN"]');
    expect(q).toMatch(/member_inquiry_open: LEGACY_ZERO/);
    expect(q).toMatch(/platform_inquiry_open: LEGACY_ZERO/);
  });
});
