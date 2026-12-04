import { describe, expect, it } from "vitest";
import { isPlatformPopupDeleteSafeDraftRow } from "@/lib/platform-popup/admin-campaign-delete-draft";

/**
 * 마무리 R1: 일괄 삭제 함수(adminBulkDeletePlatformPopupDraftCampaigns)는 지운 route 만 써서 삭제 — 그 시험 삭제.
 * 1건 삭제(adminDeletePlatformPopupDraftCampaign)는 admin-campaign-delete-draft.test.ts 가 본다.
 */
describe("isPlatformPopupDeleteSafeDraftRow", () => {
  it("isPlatformPopupDeleteSafeDraftRow gates active", () => {
    expect(
      isPlatformPopupDeleteSafeDraftRow({
        status: "draft",
        owner_store_id: null,
        owner_request_id: null,
      })
    ).toBe(true);
    expect(
      isPlatformPopupDeleteSafeDraftRow({
        status: "active",
        owner_store_id: null,
        owner_request_id: null,
      })
    ).toBe(false);
    expect(
      isPlatformPopupDeleteSafeDraftRow({
        status: "draft",
        owner_store_id: "store-1",
        owner_request_id: null,
      })
    ).toBe(false);
  });
});
