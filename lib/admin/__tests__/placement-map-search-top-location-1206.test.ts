/**
 * 디픽 재감사 2026-12-06 D21 — 노출 위치 안내가 지운 `DeliverySearchResults`(옛 /stores/search 화면)를 가리켰다.
 * 시험: 어드민 노출 위치 표(read model 함수 결과)와 미리보기 계약이 지금 그리는 곳(통합 검색 배달 구역)을 가리킨다.
 */
import { describe, expect, it } from "vitest";
import "@/lib/i18n/admin-catalog";
import { listDeliveryPlacementMapRows } from "@/lib/admin/placement-map-read-model";
import { DELIVERY_AD_PLACEMENT_PREVIEW_CONTRACT } from "@/lib/stores/advertising/delivery-ad-placement-preview";

describe("D21 검색 상단 배너 노출 위치 안내", () => {
  it("어드민 노출 위치 표 — 통합 검색 배달 구역 · 지운 화면 이름 없음", () => {
    const row = listDeliveryPlacementMapRows().find((r) => r.placementId === "STORES_SEARCH_TOP");
    expect(row).toBeDefined();
    expect(row!.runtimeConsumer).toContain("GlobalSearchView");
    expect(row!.runtimeConsumer).toContain("DeliverySearchTopBanner");
    expect(row!.runtimeConsumer).not.toContain("DeliverySearchResults");
    expect(row!.runtimeRouteHint).toContain("/search?domain=delivery");
  });

  it("미리보기 계약 — 검색 상단 자리가 통합 검색 배달 구역", () => {
    expect(DELIVERY_AD_PLACEMENT_PREVIEW_CONTRACT.searchDomPosition).toContain("GlobalSearchView");
    expect(DELIVERY_AD_PLACEMENT_PREVIEW_CONTRACT.searchDomPosition).not.toContain("DeliverySearchResults");
  });
});
