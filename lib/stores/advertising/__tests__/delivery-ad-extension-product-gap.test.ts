/**
 * PRODUCT GAP close — Delivery paid/compensation extension money semantics + schedule guard.
 */
import { describe, expect, it } from "vitest";
import { calculateDeliveryAdExtensionQuote } from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const policy = {
  extensionEnabled: true,
  additionalDayPriceMinor: 10000,
  currency: "PHP",
  minimumExtensionDays: 1,
  maximumExtensionDays: 30,
  extensionUnitDays: 1,
};

describe("delivery ad extension money semantics", () => {
  it("PAID quote charges days × unit price", () => {
    const q = calculateDeliveryAdExtensionQuote({
      previousEndAtIso: "2026-10-01T00:00:00.000Z",
      requestedDays: 7,
      policy,
      partnerDiscountPercent: 0,
      extensionKind: "PAID",
    });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.finalExtensionAmountMinor).toBe(70000);
    expect(q.currency).toBe("PHP");
    expect(q.daysAdded).toBe(7);
    expect(q.newEndAt).toBe("2026-10-08T00:00:00.000Z");
  });

  it("ADMIN_FREE_COMPENSATION quote is zero charge", () => {
    const q = calculateDeliveryAdExtensionQuote({
      previousEndAtIso: "2026-10-01T00:00:00.000Z",
      requestedDays: 3,
      policy,
      extensionKind: "ADMIN_FREE_COMPENSATION",
    });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.finalExtensionAmountMinor).toBe(0);
    expect(q.extensionKind).toBe("ADMIN_FREE_COMPENSATION");
  });

  it("extension writer = DB 함수 하나(차감 + 기간 + 연장 기록 + 감사 extended 한 트랜잭션 · 광고 감사 2026-12-01)", () => {
    const src = readFileSync(
      join(process.cwd(), "lib/stores/advertising/admin-delivery-ad-extension-writer.ts"),
      "utf8"
    );
    expect(src).toContain('sb.rpc("admin_delivery_ad_extend"');
    expect(src).not.toContain("debitBusinessCashForDeliveryAd");
    expect(src).toContain("ADMIN_FREE_COMPENSATION");
    expect(src).not.toContain("ADMIN_OVERRIDE");
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271202120000_delivery_ad_extend_atomic.sql"), "utf8");
    expect(sql).toContain("INSERT INTO public.business_cash_ledger");
    expect(sql).toContain("INSERT INTO public.delivery_ad_extension_snapshots");
    expect(sql).toMatch(/'extended'/);
  });

  it("schedule update blocks silent paid end_at lengthening", () => {
    const src = readFileSync(
      join(process.cwd(), "lib/stores/advertising/admin-delivery-ad-writer.ts"),
      "utf8"
    );
    expect(src).toContain("use_extension_flow");
    expect(src).toContain("nextEndMs > prevEndMs");
  });

  it("Admin Delivery UI has no hide CTA; extend route exists", () => {
    const ui = readFileSync(
      join(process.cwd(), "components/admin/stores/AdminDeliveryAdDetailWorkspace.tsx"),
      "utf8"
    );
    expect(ui).toContain("/extend");
    expect(ui).toContain("ADMIN_FREE_COMPENSATION");
    expect(ui).not.toMatch(/action:\s*[\"']hide[\"']/);
    expect(ui).not.toMatch(/act\([\"']hide[\"']\)/);
    const route = readFileSync(
      join(process.cwd(), "app/api/admin/delivery-ads/[campaignId]/extend/route.ts"),
      "utf8"
    );
    expect(route).toContain("adminExtendDeliveryAdCampaign");
  });

  it("Feed pause removes eligibility; Admin compensation extend wired", () => {
    const place = readFileSync(join(process.cwd(), "lib/ads/feed-ad-placement.ts"), "utf8");
    expect(place).toContain('if (c.status !== "active") return false');
    const route = readFileSync(
      join(process.cwd(), "app/api/admin/feed-ad-requests/[id]/route.ts"),
      "utf8"
    );
    expect(route).toContain("extend_compensation");
    // 2026-11-04: 도메인·공통 화면이 같은 단일 구현(runFeedAdAdminAction)을 부른다 — 연장 writer 는 그 모듈에 있다
    expect(route).toContain("runFeedAdAdminAction");
    const shared = readFileSync(
      join(process.cwd(), "lib/admin/advertising-workspace/feed-ad-admin-actions.ts"),
      "utf8"
    );
    expect(shared).toContain("adminCompensateExtendFeedAdCampaign");
    const renew = readFileSync(join(process.cwd(), "lib/ads/renew-feed-ad-campaign.ts"), "utf8");
    // D-01 (2026-11-07): 차감과 연장이 DB 함수 1번(member_feed_ad_renew) 안 — 「연장됐는데 차감 안 됨」이 구조상 없다
    expect(renew).toContain('rpc("member_feed_ad_renew_v2"');
  });

  // 설계 ads-admin-ssot §6 (2026-11-07): 「control plane does not coerce unavailable collision counts」 — 옛 관제 화면 삭제로 시험 대상 없음
  // (로더의 unavailable 표시는 lib/admin/ads-control-plane/load-ads-control-plane.ts 그대로)

  it("owner popup creative uses POPUP_CREATIVE_SOURCE_MAX_BYTES", () => {
    const route = readFileSync(
      join(process.cwd(), "app/api/me/platform-popup-requests/[requestId]/creative/route.ts"),
      "utf8"
    );
    expect(route).toContain("POPUP_CREATIVE_SOURCE_MAX_BYTES");
  });

  it("owner history loads before/after for extension parity", () => {
    const writer = readFileSync(
      join(process.cwd(), "lib/stores/advertising/owner-store-sponsored-writer.ts"),
      "utf8"
    );
    expect(writer).toContain("before_json, after_json");
    const detail = readFileSync(
      join(process.cwd(), "components/business/owner/ads/OwnerDeliveryAdDetailView.tsx"),
      "utf8"
    );
    expect(detail).toContain('h.action === "extended"');
  });
});

describe("delivery ad extension money semantics (contract doc)", () => {
  it("contract documents hide UNSUPPORTED and extension authorities", () => {
    const contract = readFileSync(
      join(process.cwd(), "docs/perf/admin-ads-reconstruction/ADS-PRODUCT-CONTRACT.md"),
      "utf8"
    );
    expect(contract).toContain("UNSUPPORTED");
    expect(contract).toContain("EXTEND PAID");
    expect(contract).not.toMatch(/HIDE \| maps to pause\/end/);
  });
});
