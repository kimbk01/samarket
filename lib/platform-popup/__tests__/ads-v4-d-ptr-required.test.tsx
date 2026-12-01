// @vitest-environment jsdom
/**
 * 광고 설계 v4 §3-7·§4 (Owner 「권장안대로 승인」 2026-12-01) — 작업자 D 후속.
 * 당김 광고: 필수 = 태블릿 띠 + 로고 · 휴대폰 띠 선택(승인 검사·삭제 보호·대표 소재·어드민 미리보기).
 * 정보공유 배너: 넓은 화면용 칸 필수 표시 없음 · 오류 문구 = 「2:1 그림을 먼저」.
 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { makeFakeSb } from "@/lib/ads/__tests__/helpers/fake-supabase-1104f";
import type { PtrRevealAd } from "@/lib/platform-popup/ptr-reveal-payload";

vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: vi.fn(async () => undefined) }));
vi.mock("@/lib/layout/main-app-scroll-root", () => ({
  getMainAppScrollRootCached: () => null,
  getMainAppScrollTop: () => 0,
  invalidateMainAppScrollRootCache: () => {},
}));
vi.mock("@/lib/layout/subscribe-app-shell-scroll", () => ({ subscribeAppShellScroll: () => () => {} }));
vi.mock("@/lib/platform-popup/record-popup-event-client", () => ({ recordPlatformPopupEvent: () => Promise.resolve() }));
vi.mock("@/lib/platform-popup/ptr-reveal-client", () => ({
  ensurePtrRevealAd: () => {},
  finishPtrRevealExposure: () => {},
  getPtrRevealAdsVersion: () => 0,
  notePtrRevealIdentity: () => {},
  readPtrRevealAd: () => null,
  subscribePtrRevealAds: () => () => {},
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/philife", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth/client-instance-id", () => ({ ensureClientInstanceId: () => "dev-1" }));
vi.mock("@/hooks/use-client-membership-state", () => ({ useClientMembershipState: () => ({ status: "anonymous" }) }));
vi.mock("@/lib/platform-promotion-lifecycle/client-record-content-visit", () => ({
  recordPromotionContentVisitClient: () => {},
  notePromotionDeviceStateWrite: () => {},
}));
vi.mock("@/lib/destination/open-destination", () => ({ openDestination: () => true, notifyDestinationOpenFailed: () => {} }));

import {
  validatePlatformPopupCampaignForApproval,
  type PlatformPopupAdminCampaignSnapshot,
} from "@/lib/platform-popup/admin-campaign-authority";
import { loadSnapshotForApproval, removePlatformPopupPtrBandVariant } from "@/lib/platform-popup/admin-campaign-writer";
import { formatPlatformPopupAdminError } from "@/lib/platform-popup/format-platform-popup-admin-error";
import { translateBy } from "@/lib/i18n/translate-by";
import { AdminPtrRevealPreview } from "@/components/admin/ptr-reveal/AdminPtrRevealPreview";
import { FeedAdCommunityCreativeFields } from "@/components/ads/FeedAdCommunityCreativeEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FUTURE = new Date(Date.now() + 5 * 86_400_000).toISOString();
const NOW_ISO = new Date().toISOString();

function ptrSnap(variants: string[], creative: PlatformPopupAdminCampaignSnapshot["creative"]): PlatformPopupAdminCampaignSnapshot {
  return {
    name: "당김",
    status: "draft",
    approvalStatus: "pending_review",
    priority: 0,
    startAt: NOW_ISO,
    endAt: FUTURE,
    timezone: "Asia/Manila",
    suppressionMode: "NONE",
    suppressionDurationSeconds: null,
    ctaType: "internal_page",
    ctaTarget: "/market",
    externalUrl: null,
    surfaces: ["GLOBAL"],
    presentationType: "ptr_reveal",
    ptrBandVariants: variants,
    creative,
  } as unknown as PlatformPopupAdminCampaignSnapshot;
}
const band = (id: string, w: number) => ({
  id,
  status: "ready",
  aspectW: w,
  aspectH: 1,
  creativeMode: "ptr_band",
  assetPath: `p/${id}.webp`,
  assetUrl: null,
});

describe("당김 승인 검사 — 태블릿 띠 + 로고 필수 · 휴대폰 띠 선택", () => {
  it("태블릿 띠 + 로고만 있어도 통과 (휴대폰 띠 없음)", () => {
    const r = validatePlatformPopupCampaignForApproval(ptrSnap(["tablet", "logo"], band("t1", 8)));
    expect(r.ok ? [] : r.errors.filter((e) => e.startsWith("ptr_band") || e.startsWith("creative"))).toEqual([]);
  });

  it("휴대폰 띠만 있으면 태블릿 띠·로고 없음으로 막음 · 문구는 코드 대신 안내", () => {
    const r = validatePlatformPopupCampaignForApproval(ptrSnap(["default"], band("p1", 4)));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(expect.arrayContaining(["ptr_band_required:tablet", "ptr_band_required:logo"]));
    expect(formatPlatformPopupAdminError("approval_validation_failed:ptr_band_required:tablet", "ko")).toBe(
      translateBy("ko", "ads_v4_d_ptr_required_missing")
    );
  });

  it("아무 띠도 없으면 막음", () => {
    const r = validatePlatformPopupCampaignForApproval(ptrSnap([], null));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(expect.arrayContaining(["ptr_band_required:tablet", "ptr_band_required:logo"]));
  });
});

describe("당김 대표 소재 · 삭제 보호 (서버)", () => {
  const campaign = { id: "c1", name: "당김", status: "active", approval_status: "approved", presentation_type: "ptr_reveal", timezone: "Asia/Manila", suppression_mode: "NONE", cta_type: "internal_page", cta_target: "/market" };
  const creative = (id: string, variant: string, w: number) => ({ id, campaign_id: "c1", status: "ready", variant, aspect_w: w, aspect_h: 1, creative_mode: "ptr_band", asset_path: `p/${id}`, asset_url: null });

  it("휴대폰 띠가 없으면 대표 소재 = 태블릿 띠 (승인 스냅샷)", async () => {
    const fake = makeFakeSb({
      platform_popup_campaigns: [campaign],
      platform_popup_creatives: [creative("l1", "logo", 1), creative("t1", "tablet", 8)],
      platform_popup_campaign_surfaces: [{ campaign_id: "c1", surface: "GLOBAL" }],
    });
    const snap = await loadSnapshotForApproval(fake.sb, "c1");
    expect(snap?.creative?.id).toBe("t1");
    expect([...(snap?.ptrBandVariants ?? [])].sort()).toEqual(["logo", "tablet"]);
  });

  it("노출 중: 태블릿 띠·로고 삭제 = 409 · 휴대폰 띠 삭제 = 허용(다시 검토)", async () => {
    for (const v of ["tablet", "logo"]) {
      const fake = makeFakeSb({ platform_popup_campaigns: [campaign], platform_popup_creatives: [creative("t1", "tablet", 8), creative("l1", "logo", 1)] });
      const r = await removePlatformPopupPtrBandVariant(fake.sb, { campaignId: "c1", adminUserId: "a1", variant: v });
      expect(r).toMatchObject({ ok: false, error: "ptr_band_required_live", httpStatus: 409 });
    }
    const fake = makeFakeSb({
      platform_popup_campaigns: [campaign],
      platform_popup_creatives: [creative("p1", "default", 4), creative("t1", "tablet", 8), creative("l1", "logo", 1)],
    });
    const ok = await removePlatformPopupPtrBandVariant(fake.sb, { campaignId: "c1", adminUserId: "a1", variant: "default" });
    expect(ok).toMatchObject({ ok: true, revertedToReview: true });
    expect(formatPlatformPopupAdminError("ptr_band_required_live", "ko")).toBe(translateBy("ko", "ads_v4_d_ptr_required_live"));
  });
});

describe("어드민 당김 미리보기 — 휴대폰 띠 없으면 태블릿 띠를 문구 안전영역 앞에 맞춰 자르기", () => {
  it("삼성 384 화면에 태블릿 띠(태블릿 배치)를 그린다", () => {
    const ad: PtrRevealAd = {
      campaignId: "c1",
      surface: "TRADE",
      href: "/market",
      ctaLabel: null,
      title: null,
      frequencyMode: "once_per_session",
      suppressionDurationSeconds: null,
      timezone: "Asia/Manila",
      bands: { default: null, tablet: { creativeId: "t1", imageUrl: "https://x/tablet.webp", altText: "" }, logo: null },
    };
    // jsdom 은 배치를 하지 않는다 — 미리보기 기기 폭(삼성 384)을 그대로 읽게 한다
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 384 });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<AdminPtrRevealPreview ad={ad} lang="ko" />));
    if (desc) Object.defineProperty(HTMLElement.prototype, "clientWidth", desc);
    const bandEl = host.querySelector('[data-ptr-reveal-band="tablet"]');
    expect(bandEl).not.toBeNull();
    const img = bandEl!.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("https://x/tablet.webp");
    expect(img.style.width).toBe("848px");
    // G2: 가운데(-232px)가 아니라 문구 안전영역(0.16) 시작 8px 앞에 맞춤 → 0.16×848 − 8 = 127.68
    expect(img.style.left).toBe("-127.68px");
    expect(host.querySelector("[data-ptr-reveal-phone-fallback]")).not.toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});

describe("정보공유 배너 옛 2칸 입력 — 넓은 화면용은 선택", () => {
  it("필수 표시(*)는 2:1 칸에만", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() =>
      root.render(
        <FeedAdCommunityCreativeFields mobileUrl="" wideUrl="" onPick={() => {}} uploadingKind={null} idPrefix="t" />
      )
    );
    const star = (kind: string) =>
      host.querySelector(`[data-feed-ad-creative-kind="${kind}"] .text-sam-danger`)?.textContent ?? null;
    expect(star("mobile")).toBe("*");
    expect(star("wide")).toBeNull();
    act(() => root.unmount());
  });

  it("오류 문구 = 2:1 그림을 먼저 (「모두 필요」 아님)", () => {
    for (const lang of ["ko", "en"] as const) {
      for (const key of ["admin_feed_err_community_creative_pair_required", "ads_lounge_banner_pair_required_member"] as const) {
        const msg = translateBy(lang, key);
        expect(msg).toContain("2:1");
        expect(msg).not.toMatch(/모두|both/i);
      }
    }
  });
});
