import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import {
  formatActualPlacement,
  formatRequestedPlacement,
} from "@/lib/admin/ads-exposure/canonical-location-period";
import { adsLiveRouteHref, adsBoostExactTargetHref, adsLiveLinkLabel } from "@/lib/admin/ads-exposure/live-route";

// 마무리 R1: 운영 주 버튼 판정(operations-primary-cta)은 9단계에서 지운 광고 작업 화면만 써서 삭제 — 그 시험 삭제

describe("CUT R4 placement / labels / live links", () => {
  it("Delivery Hero actual uses Slide N not Slot", () => {
    const act = formatActualPlacement({
      kind: "delivery_banner",
      ko: true,
      inventoryKey: "STORES_HOME_HERO",
      slotIndex: 2,
    });
    expect(act).toContain("Slide 2");
    expect(act).not.toMatch(/Slot/);
  });

  it("Delivery without inventory → 아직 배정되지 않음", () => {
    expect(
      formatActualPlacement({
        kind: "delivery_banner",
        ko: true,
        inventoryKey: null,
        slotIndex: null,
      })
    ).toBe("아직 배정되지 않음");
  });

  it("Feed banner uses human home feed labels", () => {
    expect(
      formatRequestedPlacement({
        kind: "feed_banner",
        ko: true,
        inventoryKey: "COMMUNITY_HOME",
        feedDomain: "community",
      })
    ).toContain("정보 공유");
    expect(
      formatRequestedPlacement({
        kind: "feed_banner",
        ko: true,
        inventoryKey: "TRADE_HOME",
        feedDomain: "trade",
      })
    ).toMatch(/마켓/);
  });

  // 마무리 R1: 옛 광고 작업 화면 행 투영(shell-row)은 9단계에서 지운 화면만 써서 삭제 — 그 행 투영 시험 삭제

  it("boost domains do not claim domain-root as exact live href", () => {
    expect(
      adsLiveRouteHref({ productKind: "boost", domain: "community_promote", placementKey: null })
    ).toBeNull();
    expect(
      adsLiveRouteHref({ productKind: "boost", domain: "trade_promote", placementKey: null })
    ).toBeNull();
  });

  it("boost exact post target is labeled 실제 노출 보기", () => {
    const href = adsBoostExactTargetHref({ domain: "trade_promote", targetId: "post-1" });
    expect(href).toBe("/post/post-1");
    const label = adsLiveLinkLabel({ href, domain: "trade_promote", ko: true });
    expect(label?.exact).toBe(true);
    expect(label?.labelKo).toBe("실제 노출 보기");
  });

  it("boost domain root must not use 실제 노출 보기 label", () => {
    const label = adsLiveLinkLabel({ href: "/philife", domain: "community_promote", ko: true });
    expect(label?.exact).toBe(false);
    expect(label?.labelKo).not.toBe("실제 노출 보기");
  });
});
