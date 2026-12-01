/**
 * @vitest-environment node
 * CUT 4 — Admin Platform Popup Control Center contracts (targeted).
 */
import { MESSAGES } from "@/lib/i18n/messages";
import { adminMenu } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  validatePlatformPopupCampaignForApproval,
  platformPopupMaterialEditRequiresReview,
} from "@/lib/platform-popup/admin-campaign-authority";
import {
  assertPlatformPopupActivationAllowed,
  canSetPlatformPopupApproval,
  canTransitionPlatformPopupStatus,
} from "@/lib/platform-popup/campaign-lifecycle";
import { validatePlatformPopupCta } from "@/lib/platform-popup/cta";
import { PLATFORM_POPUP_TARGET_SURFACES } from "@/lib/platform-popup/types";

const ROOT = process.cwd();
function readRepo(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

const validSnap = {
  name: "QA",
  status: "pending_review" as const,
  approvalStatus: "pending_review" as const,
  priority: 1,
  startAt: "2026-01-01T00:00:00.000Z",
  endAt: "2026-12-31T00:00:00.000Z",
  timezone: "Asia/Manila",
  suppressionMode: "TODAY" as const,
  suppressionDurationSeconds: null,
  ctaType: "internal_page" as const,
  ctaTarget: "/market",
  externalUrl: null,
  surfaces: ["GLOBAL"] as const,
  creative: {
    id: "cr",
    status: "ready",
    aspectW: 36,
    aspectH: 25,
    assetPath: "campaigns/x/a.webp",
    assetUrl: "https://example.com/a.webp",
  },
};

describe("CUT4 Admin routes + preview authority", () => {
  it("admin pages exist under /admin/platform-popup", () => {
    // 광고 어드민 통합 (2026-12-01 · 설계 v3 §4): 목록은 전체 광고(종류 팝업)로 넘김 · 상세(편집) 주소는 그대로
    const hub = readRepo("app/admin/platform-popup/page.tsx");
    expect(hub).toContain('adsConsoleLegacyRedirectHref("/admin/platform-popup"');
    expect(hub).not.toContain("/admin/advertising/operations");
    // 설계 v3 (2026-12-01): 팝업 상세는 옛 편집 화면 그대로(형태 선택·그림 전체형 — #755 에서 막은 것을 되돌림)
    const detail = readRepo("app/admin/platform-popup/[campaignId]/page.tsx");
    expect(detail).toContain("AdminPlatformPopupDetailWorkspace");
    expect(detail).not.toContain("redirect(");
  });

  it("팝업 편집 상세는 광고·배너 › 전체 광고가 강조 (광고 어드민 통합 2026-12-01)", () => {
    expect(findAdminMenuByKey(adminMenu, "ads-console-all")?.matchPaths).toContain("/admin/platform-popup/");
    expect(findAdminMenuByKey(adminMenu, "promotion-popup")).toBeUndefined();
  });

  it("preview imports exact DibayPopupAd and does not emit analytics", () => {
    const preview = readRepo("components/admin/platform-popup/AdminPlatformPopupPreview.tsx");
    expect(preview).toContain('from "@/components/platform-popup/DibayPopupAd"');
    expect(preview).toContain("embedded");
    expect(preview).toContain("onImpression={() => {");
    expect(preview).not.toContain("recordPlatformPopupEvent");
    expect(preview).not.toContain("AdminBannerPreview");
  });

  it("no separate admin popup renderer component", () => {
    expect(() =>
      readRepo("components/admin/platform-popup/AdminPopupMock.tsx")
    ).toThrow();
  });
});

describe("CUT4 validation before approval", () => {
  it("passes complete campaign", () => {
    expect(validatePlatformPopupCampaignForApproval(validSnap).ok).toBe(true);
  });

  it("blocks missing creative", () => {
    const r = validatePlatformPopupCampaignForApproval({ ...validSnap, creative: null });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain("creative_required");
  });

  it("blocks missing surface", () => {
    const r = validatePlatformPopupCampaignForApproval({ ...validSnap, surfaces: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain("surface_required");
  });

  it("blocks invalid schedule", () => {
    const r = validatePlatformPopupCampaignForApproval({
      ...validSnap,
      startAt: "2026-12-01T00:00:00.000Z",
      endAt: "2026-01-01T00:00:00.000Z",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain("schedule_invalid");
  });

  it("blocks invalid CTA", () => {
    const r = validatePlatformPopupCampaignForApproval({
      ...validSnap,
      ctaType: "internal_page",
      ctaTarget: "/admin/secret",
    });
    expect(r.ok).toBe(false);
  });

  it("blocks DURATION without seconds", () => {
    const r = validatePlatformPopupCampaignForApproval({
      ...validSnap,
      suppressionMode: "DURATION",
      suppressionDurationSeconds: null,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain("suppression_duration_required");
  });

  it("wrong Card aspect blocked; Artwork intrinsic aspect allowed", () => {
    const cardBad = validatePlatformPopupCampaignForApproval({
      ...validSnap,
      creative: { ...validSnap.creative!, aspectW: 16, aspectH: 9, creativeMode: "card" },
    });
    expect(cardBad.ok).toBe(false);
    if (!cardBad.ok) expect(cardBad.errors).toContain("creative_aspect_invalid");

    const artworkOk = validatePlatformPopupCampaignForApproval({
      ...validSnap,
      creative: {
        ...validSnap.creative!,
        aspectW: 716,
        aspectH: 681,
        creativeMode: "artwork",
      },
    });
    expect(artworkOk.ok).toBe(true);
  });
});

describe("CUT4 lifecycle + payment/owner hard rules", () => {
  it("payment cannot activate", () => {
    const r = assertPlatformPopupActivationAllowed({
      actor: "payment",
      nextStatus: "active",
      nextApproval: "approved",
    });
    expect(r.ok).toBe(false);
  });

  it("owner cannot approve", () => {
    expect(canSetPlatformPopupApproval("pending_review", "approved", "owner")).toBe(false);
  });

  it("draft cannot go active directly", () => {
    expect(canTransitionPlatformPopupStatus("draft", "active", "admin")).toBe(false);
  });

  it("pending_review can approve then active", () => {
    expect(canTransitionPlatformPopupStatus("pending_review", "approved", "admin")).toBe(true);
    expect(canTransitionPlatformPopupStatus("approved", "active", "admin")).toBe(true);
  });

  it("material edit on active requires review", () => {
    expect(platformPopupMaterialEditRequiresReview("active")).toBe(true);
    expect(platformPopupMaterialEditRequiresReview("scheduled")).toBe(true);
    expect(platformPopupMaterialEditRequiresReview("draft")).toBe(false);
  });
});

describe("CUT4 surfaces + CTA + TODAY semantic", () => {
  it("exposes only advertising target surfaces", () => {
    expect([...PLATFORM_POPUP_TARGET_SURFACES]).toEqual([
      "GLOBAL",
      "HOME",
      "COMMUNITY",
      "MOIM",
      "TRADE",
      "DELIVERY",
      "TELRING",
      "DELIVERY_OWNER",
      "ADMIN",
      "MYPAGE",
    ]);
  });

  it("CTA fail-closed for admin paths", () => {
    expect(
      validatePlatformPopupCta({ ctaType: "internal_page", ctaTarget: "/admin" }).ok
    ).toBe(false);
  });

  it("detail UI documents TODAY != 24h", () => {
    // F-3: 안내문 정본 = 공용 함수(popupFrequencyOperatorDescription) — 상세 화면은 그 함수를 쓴다
    const detail = readRepo(
      "components/admin/platform-popup/AdminPlatformPopupDetailWorkspace.tsx"
    );
    expect(detail).toContain("popupFrequencyOperatorDescription(frequencyMode");
    const canon = readRepo("lib/admin/promotion-ownership-visibility.ts");
    /** 언어 SSOT B4: 안내문은 카탈로그 키 — 키 + 카탈로그 값으로 확인 */
    expect(canon).toContain('"admin_promotion_dismiss_day"');
    expect(MESSAGES.ko.admin_promotion_dismiss_day).toMatch(/24시간이 아님/);
    expect(MESSAGES.ko.admin_promotion_dismiss_day).toMatch(/그날 끝/);
    expect(MESSAGES.en.admin_promotion_dismiss_day).toMatch(/not 24 hours/i);
    expect(MESSAGES.en.admin_promotion_dismiss_day).toMatch(/end of that day/i);
  });
});

describe("CUT4 API authority files", () => {
  it("CRUD + creative + transition routes exist", () => {
    expect(readRepo("app/api/admin/platform-popup-campaigns/route.ts")).toContain("POST");
    expect(readRepo("app/api/admin/platform-popup-campaigns/[campaignId]/route.ts")).toContain(
      "PATCH"
    );
    expect(
      readRepo("app/api/admin/platform-popup-campaigns/[campaignId]/creative/route.ts")
    ).toContain("platform-popup-creatives");
    expect(
      readRepo("app/api/admin/platform-popup-campaigns/[campaignId]/transition/route.ts")
      // G-18 (Owner 승인 2026-10-30): 팝업 캠페인 상태 전환 = ads 키 (예전: requireAdminApiUser)
    ).toContain('requireAdminPermission("ads")');
  });

  it("approval path loads validation gate", () => {
    const t = readRepo("lib/platform-popup/admin-transitions.ts");
    expect(t).toContain("validatePlatformPopupCampaignForApproval");
  });
});
