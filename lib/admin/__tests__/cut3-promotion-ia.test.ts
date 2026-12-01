/**
 * @vitest-environment node
 * CUT 3 — Admin Promotion IA / action / status contracts.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { adminMenu, filterMenuForPublicSidebar } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import {
  listAdminWorkspaces,
  resolveActiveWorkspace,
  resolveAdminBreadcrumb,
} from "@/lib/admin/admin-workspace-routing";
import {
  assertApproveIsNotPublishOrSend,
  assertSaveIsNotSend,
  PROMOTION_ADMIN_ACTION_META,
} from "@/lib/admin/promotion-operation-actions";
import {
  notificationDeliveryLabel,
  promotionOperatorStatusLabel,
  resolveDistributionOperatorStatus,
  resolveEventOperatorStatus,
  resolveNotificationOperatorView,
  resolveOwnerRequestOperatorStatus,
  resolvePopupOperatorStatus,
} from "@/lib/admin/promotion-operation-status";
import { VARIANT_CLASS_PROBE } from "./cut3-admin-action-button-probe";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("CUT3 Promotion IA navigation", () => {
  it("exposes promotion workspace with home + 6 children + Startup group (intro burned R15 ZERO)", () => {
    const promo = findAdminMenuByKey(adminMenu, "promotion");
    expect(promo).toBeTruthy();
    const keys = (promo?.children ?? []).map((c) => c.key);
    // J-AMD-5: 「플랫폼 운영」 — top leaves, then 앱 화면 구성 · 추천 · 공통 콘텐츠 sections.
    // The 「알림」 link-hub leaf is removed (notifications workspace owns the URL via matchPaths).
    // Admin IA R1 (2026-10-30 Owner 권장안 승인): 캠페인성 leaf 5개는 「프로모션」 섹션 안 (key·경로 불변).
    expect(keys).toEqual([
      "promotion-home",
      "promotion-section-campaigns",
      // 광고 어드민 통합 (2026-12-01): 앱 진입(한눈에 보기 · OS 시작 화면)은 광고가 아니라 플랫폼 운영
      "ads-section-startup",
      "settings-startup",
      // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 추천은 메뉴 숨김(sidebarPublic false · 앱 미연결) · 카테고리·분류 별칭 묶음 삭제
      "growth-rec",
      "cp-content",
    ]);
    expect(
      (findAdminMenuByKey(adminMenu, "promotion-section-campaigns")?.children ?? []).map((c) => c.key)
    ).toEqual([
      "promotion-events",
      "promotion-owner-requests",
      // 광고 어드민 통합 (2026-12-01): 쿠폰 운영·상품권·기획 프로모션(광고 아님 · 원래 메뉴 · DIPICK 중복 제거) · 광고 링크 하나(전체 광고 `?domain=common`)
      "store-coupon-control-center",
      "gift-certificates",
      "store-promo-control",
    ]);
    expect(keys).not.toContain("promotion-intro");
    // Startup group: build-time OS start screen + runtime launch Intro (separate systems).
    expect(
      (findAdminMenuByKey(adminMenu, "settings-startup")?.children ?? []).map((c) => c.key)
    ).toEqual([
      // 앱 진입 어드민 v3 (2026-11-17): OS 시작 화면·인트로·앱 첫 진입 화면 → 광고·배너 › 앱 진입
      "menu-main-bottom-nav",
      "menu-home-layout",
      // 내정보 배너(광고 종류)는 광고·배너 › 전체 광고 (2026-12-01)
      "my-sections",
      "my-services",
    ]);
    const publicAds = filterMenuForPublicSidebar(
      findAdminMenuByKey(adminMenu, "ads")?.children ?? []
    ).map((c) => c.key);
    expect(publicAds).not.toContain("ads-platform-events");
    expect(publicAds).not.toContain("ads-platform-popup");
    expect(listAdminWorkspaces("master").some((w) => w.id === "promotion")).toBe(true);
    expect(listAdminWorkspaces("master").some((w) => w.id === "ads")).toBe(true);
  });

  it("routes resolve under promotion (not ads)", () => {
    expect(resolveActiveWorkspace("/admin/platform-events", "master").id).toBe("promotion");
    // 광고 어드민 통합 (2026-12-01): 팝업 = 광고 종류 (편집 상세는 광고·배너)
    expect(resolveActiveWorkspace("/admin/platform-popup/abc", "master").id).toBe("ads");
    expect(resolveActiveWorkspace("/admin/platform-promotion/banners", "master").id).toBe(
      "promotion"
    );
    // J-AMD-5: link hub URL kept; highlighted under notifications › 푸시·알림 발송.
    expect(resolveActiveWorkspace("/admin/platform-promotion/notifications", "master").id).toBe(
      "notifications"
    );
    expect(resolveActiveWorkspace("/admin/platform-event-owner-requests", "master").id).toBe(
      "promotion"
    );
    // 광고 어드민 통합 (2026-12-01): OS 시작 화면(광고 아님)은 플랫폼 운영 › 앱 진입
    expect(resolveActiveWorkspace("/admin/platform-promotion/os-start", "master").id).toBe("promotion");
    expect(resolveActiveWorkspace("/admin/advertising", "master").id).toBe("ads");
    expect(resolveActiveWorkspace("/admin/advertising/placements", "master").id).toBe("ads");
  });

  it("breadcrumbs start with promotion", () => {
    const ws = resolveActiveWorkspace("/admin/platform-events", "master");
    const crumbs = resolveAdminBreadcrumb("/admin/platform-events", ws);
    expect(crumbs[0]?.key).toBe("promotion");
    expect(crumbs.some((c) => c.key === "promotion-events")).toBe(true);
  });
});

describe("CUT3 status + action SSOT", () => {
  it("maps event edge cases deterministically", () => {
    const now = Date.parse("2026-06-15T12:00:00+08:00");
    expect(resolveEventOperatorStatus({ status: "draft" }, now)).toBe("DRAFT");
    expect(
      resolveEventOperatorStatus(
        { status: "published", startsAt: "2026-07-01T00:00:00+08:00" },
        now
      )
    ).toBe("SCHEDULED");
    expect(
      resolveEventOperatorStatus(
        {
          status: "published",
          startsAt: "2026-01-01T00:00:00+08:00",
          endsAt: "2026-12-01T00:00:00+08:00",
        },
        now
      )
    ).toBe("ACTIVE");
    expect(resolveEventOperatorStatus({ status: "unpublished" }, now)).toBe("PAUSED");
    expect(
      resolveEventOperatorStatus(
        { status: "published", endsAt: "2026-01-01T00:00:00+08:00" },
        now
      )
    ).toBe("ENDED");
    expect(promotionOperatorStatusLabel("ACTIVE", "ko")).toBe("노출 중");
  });

  it("maps popup / distribution / notification / owner adapters", () => {
    expect(resolvePopupOperatorStatus({ status: "paused" })).toBe("PAUSED");
    // G-13: 기간이 끝난 일시정지는 「종료」
    expect(
      resolvePopupOperatorStatus({ status: "paused", endsAt: "2026-01-01T00:00:00.000Z" }, Date.parse("2026-11-03T00:00:00.000Z"))
    ).toBe("ENDED");
    expect(
      resolvePopupOperatorStatus({ status: "paused", endsAt: "2027-01-01T00:00:00.000Z" }, Date.parse("2026-11-03T00:00:00.000Z"))
    ).toBe("PAUSED");
    expect(resolvePopupOperatorStatus({ status: "active" })).toBe("ACTIVE");
    expect(resolveDistributionOperatorStatus({ status: "disabled", enabled: false })).toBe(
      "PAUSED"
    );
    expect(resolveDistributionOperatorStatus({ status: "active", enabled: true })).toBe("ACTIVE");
    const notif = resolveNotificationOperatorView({ status: "sent", sentAt: "2026-01-01" });
    expect(notif).toEqual({ kind: "delivery", delivery: "sent" });
    expect(notificationDeliveryLabel("sent", "ko")).toBe("발송됨");
    expect(resolveOwnerRequestOperatorStatus("under_review")).toBe("UNDER_REVIEW");
    expect(resolveOwnerRequestOperatorStatus("approved")).toBe("APPROVED");
  });

  it("SAVE ≠ SEND and APPROVE ≠ PUBLISH/SEND", () => {
    expect(assertSaveIsNotSend()).toBe(true);
    expect(assertApproveIsNotPublishOrSend()).toBe(true);
    expect(PROMOTION_ADMIN_ACTION_META.SEND_PUSH.confirm).toBe(true);
    expect(PROMOTION_ADMIN_ACTION_META.APPROVE.customerVisible).toBe(false);
  });
});

describe("CUT3 button contrast contract + no new writer", () => {
  it("AdminActionButton locks primary fg/bg tokens (not bare sam-primary)", () => {
    const src = read("components/admin/ui/AdminActionButton.tsx");
    expect(src).toContain("--admin-action-primary-bg");
    expect(src).toContain("--admin-action-primary-fg");
    expect(src).not.toMatch(/\bbg-sam-primary\b/);
    expect(src).toContain('"quiet"');
    expect(VARIANT_CLASS_PROBE.primaryFgLocked).toBe(true);
  });

  it("banner list API is GET-only; no customer runtime host changes in this CUT", () => {
    const api = read("app/api/admin/platform-promotion/banners/route.ts");
    expect(api).toContain("export async function GET");
    expect(api).not.toMatch(/export async function (POST|PUT|PATCH|DELETE)/);
    const feed = read("components/community/CommunityFeed.tsx");
    expect(feed).toContain("EventPromotionHeroBanner");
    const hero = read("components/platform-events/EventPromotionHeroBanner.tsx");
    expect(hero).toContain('data-paid-side-effect="0"');
  });

  it("popup list → 전체 광고(종류 팝업) — 광고 어드민 통합 2026-12-01", () => {
    const page = read("app/admin/platform-popup/page.tsx");
    expect(page).not.toContain("advertising/operations");
    expect(page).toContain('adsConsoleLegacyRedirectHref("/admin/platform-popup"');
  });
});
