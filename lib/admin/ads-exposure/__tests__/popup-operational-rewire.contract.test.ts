import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n/messages";

const read = (path: string) => withCatalogCopy(readFileSync(`${process.cwd()}/${path}`, "utf8"));

describe("popup operational rewire source contracts", () => {
  it("requires a hub name and no longer posts an untitled fallback", () => {
    const route = read("app/api/admin/platform-popup-campaigns/route.ts");
    expect(route).not.toContain('"Untitled popup"');
  });

  it("creates draft first and approves only after creative readiness", () => {
    const source = read("lib/platform-popup/admin-direct-complete-create.ts");
    const createAt = source.indexOf("createPlatformPopupAdminCampaign");
    const creativeAt = source.indexOf("replacePlatformPopupReadyCreative", createAt);
    const approveAt = source.indexOf("adminApprovePlatformPopupCampaign", creativeAt);
    expect(createAt).toBeGreaterThan(-1);
    expect(creativeAt).toBeGreaterThan(createAt);
    expect(approveAt).toBeGreaterThan(creativeAt);
    expect(source).toContain('status: "draft"');
    expect(source).toContain("incomplete: true");
  });

  // 어드민 감사 9단계 L4: 안 쓰던 옛 광고 작업 화면 부품(AdminAdvertisingWorkspace) 삭제 — 그 시험 삭제
});
