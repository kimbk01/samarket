/**
 * Priority 5 — Admin Action Queue + decision-first detail (presentation only).
 * 어드민 감사 9단계 L4 (2026-12-04): 화면 부품(AdminDeliveryAdsControlPlane·AdminDeliveryAdActionQueuePanel·
 * AdminDeliveryAdDetailWorkspace)은 쓰는 화면이 없어 삭제 — 처리 대기 서버 판정·결정 표시 함수·운영 대화 부품 계약만 본다.
 */

import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  adminActionRequiresReason,
  ADMIN_DELIVERY_AD_ACTIONS,
} from "@/lib/stores/advertising/admin-delivery-ad-contract";
import {
  getAdminDeliveryAdRequiredDecisionPresentation,
  adminDeliveryAdOpsCaseStatusLabelKey,
} from "@/lib/stores/advertising/delivery-ad-admin-required-decision";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import { DELIVERY_AD_LIFECYCLE_STATUSES } from "@/lib/stores/advertising/delivery-ad-lifecycle";

const root = process.cwd();
const read = (rel: string) => withCatalogCopy(readFileSync(join(root, rel), "utf8"));

const queueAuthSrc = () =>
  read("lib/stores/advertising/delivery-ad-operations-action-queue.ts");
const opsPanelSrc = () =>
  read("components/stores/advertising/DeliveryAdOperationsPanel.tsx");
const previewSrc = () =>
  read("components/stores/advertising/DeliveryAdCampaignPlacementPreviews.tsx");

describe("Priority 5 Admin Action Queue + decision-first detail", () => {
  it("T2/T3/T4/T5/T6 — Action Queue still uses CUT 3 WAITING_ADMIN-only authority", () => {
    const aq = queueAuthSrc();
    expect(aq).toContain("listDeliveryAdAdminActionQueue");
    expect(aq).toContain("countDeliveryAdAdminActionQueue");
    expect(aq).toContain('eq("status", "WAITING_ADMIN")');
    expect(aq).not.toContain('WAITING_OWNER"');
    expect(aq).not.toMatch(/\.eq\("status", "RESOLVED"\)/);
    expect(aq).toContain("DELIVERY_AD_OPERATIONS_CASE_TABLE");
    // R7 — 정렬(updated_at DESC, id DESC)·결제 필터·페이지는 DB RPC 안
    expect(aq).toContain("admin_delivery_ad_action_queue_page");
    // one case → one queue item (push once per caseId)
    expect(aq).toContain("caseId");
    expect(aq).toContain("items.push");
  });

  it("T7/T8 — case status label keys are human labels", () => {
    expect(adminDeliveryAdOpsCaseStatusLabelKey("WAITING_ADMIN")).toBe(
      "admin_delivery_ads_case_waiting_admin"
    );
  });

  it("T9 — queue destination uses existing Admin campaign detail route", () => {
    expect(queueAuthSrc()).toContain("DELIVERY_AD_ADMIN_ROUTES.detail");
    expect(DELIVERY_AD_ADMIN_ROUTES.detail("camp-x", "banner")).toContain("camp-x");
  });

  it("T11 — states without required Admin action do not fabricate one", () => {
    for (const status of ["ACTIVE", "CHANGES_REQUESTED", "REJECTED", "DRAFT"] as const) {
      const d = getAdminDeliveryAdRequiredDecisionPresentation(status);
      expect(d.decisionRequired).toBe(false);
    }
    expect(getAdminDeliveryAdRequiredDecisionPresentation("SUBMITTED").decisionRequired).toBe(
      true
    );
    expect(
      getAdminDeliveryAdRequiredDecisionPresentation("UNDER_REVIEW").decisionRequired
    ).toBe(true);
  });

  it("T12/T13/T14 — request_changes ≠ reject; reason preserved", () => {
    expect(adminActionRequiresReason("request_changes")).toBe(true);
    expect(adminActionRequiresReason("reject")).toBe(true);
    expect(ADMIN_DELIVERY_AD_ACTIONS).toContain("request_changes");
    expect(ADMIN_DELIVERY_AD_ACTIONS).toContain("reject");
    const under = getAdminDeliveryAdRequiredDecisionPresentation("UNDER_REVIEW");
    expect(under.primaryReviewActions).toContain("request_changes");
    expect(under.primaryReviewActions).toContain("reject");
    expect(under.primaryReviewActions).toContain("approve");
  });

  it("T15/T16 — Owner communication panel: messaging ≠ lifecycle write", () => {
    expect(opsPanelSrc()).toContain("DeliveryAdOperationsComposer");
    expect(opsPanelSrc()).not.toMatch(/adminActionAllowed|request_changes|lifecycleStatus/);
  });

  it("T17/T18 — canonical customer preview telemetry-free", () => {
    expect(previewSrc()).not.toContain("DeliveryAdSponsoredBeacon");
  });

  it("T19 — Action Queue remains distinct from unread", () => {
    expect(queueAuthSrc()).not.toMatch(/unread|last_read/);
  });

  it("exhaustive lifecycle mapping does not invent required decisions outside review", () => {
    for (const status of DELIVERY_AD_LIFECYCLE_STATUSES) {
      const d = getAdminDeliveryAdRequiredDecisionPresentation(status);
      if (status === "SUBMITTED" || status === "UNDER_REVIEW") {
        expect(d.decisionRequired).toBe(true);
      } else {
        expect(d.decisionRequired).toBe(false);
      }
    }
  });
});
