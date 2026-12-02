import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/messages";
import { summarizeAdminSettingsBundleForAudit } from "@/lib/admin/audit/admin-settings-bundle-audit";
import { maskAuthProviderForAudit } from "@/lib/auth/auth-provider-audit";
import {
  campaignSendConfirmMatchLabel,
  campaignSendConfirmMatchText,
} from "@/lib/admin/notification-campaigns/campaign-send-typed-confirm";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

// 감사 v3 (Owner 2026-12-02): V3-08 내부 도구 24 는 화면·API 코드까지 삭제 — 남은 공용 감사 요약 함수만 고정
describe("V3-08 admin settings bundle audit summary", () => {
  it("internal tool pages and APIs stay deleted", () => {
    for (const rel of ["app/admin/ops-board/page.tsx", "app/api/admin/ops-board/route.ts", "app/api/admin/usage-ops/route.ts"]) {
      expect(existsSync(path.join(ROOT, rel)), rel).toBe(false);
    }
  });

  it("summarizeAdminSettingsBundleForAudit keeps only size and top-level shape", () => {
    const s = summarizeAdminSettingsBundleForAudit({ version: 1, items: [1, 2, 3], meta: { a: 1 }, name: "n" });
    expect(s).toEqual({
      bytes: expect.any(Number),
      shape: { version: "1", items: 3, meta: "object", name: "string" },
    });
  });
});

describe("V3-09 auth settings — settings permission + masked audit", () => {
  it.each(["app/api/admin/auth-settings/route.ts", "app/api/admin/auth-providers/route.ts"])(
    "%s uses requireAdminPermission(\"settings\") everywhere",
    (rel) => {
      const src = read(rel);
      expect(src).not.toMatch(/requireAdminApiUser/);
      expect(src.match(/requireAdminPermission\("settings"\)/g)?.length).toBe(2);
      expect(src).toContain("appendAdminRouteAudit(admin.sb, req,");
    }
  );

  it("maskAuthProviderForAudit never carries the client secret", () => {
    const masked = maskAuthProviderForAudit({
      provider: "google",
      enabled: true,
      client_id: "cid",
      client_secret: "super-secret-value",
      redirect_uri: "https://x/cb",
      scope: "email",
      sort_order: 1,
    });
    expect(JSON.stringify(masked)).not.toContain("super-secret-value");
    expect(masked.client_secret).toBe("***");
    expect(maskAuthProviderForAudit({ ...masked, client_secret: "" } as never).client_secret).toBe("");
  });

  it("settings UI confirms before saving login methods", () => {
    const src = read("components/admin/settings/AuthLoginSettingsForm.tsx");
    expect(src).toContain("confirmAdminAction(");
    expect(src).toContain('t("admin_settings_auth_save_confirm_description")');
    expect(translate("ko", "admin_settings_auth_save_confirm_description")).toContain("전체 회원 로그인에 영향");
    expect(src).not.toMatch(/onClick=\{\(\) => void saveProvider\(/);
    expect(src).not.toMatch(/onClick=\{\(\) => void savePolicy\(/);
  });
});

describe("V3-10 campaign send typed recipient count", () => {
  const facts = { targetCount: 1234, channelLabel: "push", timeLabel: "now" };
  it("send/resend require the exact recipient count", () => {
    expect(campaignSendConfirmMatchText("send", facts, "ko")).toBe("1234");
    expect(campaignSendConfirmMatchText("resend", facts, "en")).toBe("1234");
    expect(campaignSendConfirmMatchLabel("1234", facts, "ko")).toContain("1234");
  });
  it("unknown count falls back to a fixed word (no bypass)", () => {
    expect(campaignSendConfirmMatchText("send", { ...facts, targetCount: null }, "ko")).toBe("발송");
  });
  it("non-send actions are unchanged", () => {
    expect(campaignSendConfirmMatchText("archive", facts, "ko")).toBeUndefined();
    expect(campaignSendConfirmMatchText(null, facts, "ko")).toBeUndefined();
  });
});
