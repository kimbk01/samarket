import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(`${ROOT}/${path}`, "utf8");

describe("admin direct unified flow contract", () => {
  // 어드민 감사 9단계 L4: 안 쓰던 상품 선택 허브 부품(AdminAdsDirectRegisterHub) 삭제 — 그 시험 삭제

  it("CUT R2 — Community/Trade restore AdminFeedAdCreatePage with upload+preview+confirm", () => {
    const feed = read("components/admin/ads/AdminFeedAdCreatePage.tsx");
    expect(feed).toContain("/api/admin/feed-ads/upload");
    expect(feed).toContain("FeedAdFramePreview");
    expect(feed).toContain("data-admin-feed-creative-spec");
    expect(feed).toContain("data-admin-feed-image-picker");
    // R2 — 확인 경로 단일화: confirmAdminAction (등록 확인 유지)
    expect(feed).toContain("confirmAdminAction");
    expect(feed).toContain("adsCreateConfirmCopy");
    expect(feed).toContain('router.push("/admin/advertising/ads")'); // 어드민 재감사 v2 §7: 옛 운영 주소(이동) 대신 전체 광고
    expect(feed).not.toContain('router.push("/admin/feed-ads")');
  });

  it("CUT R2 — Delivery/Popup direct create reuse existing writers/preview", () => {
    // 직접 등록(배달)은 `/admin/delivery-ads/first-party/new` 로 리다이렉트 — 미사용 AdminAdsDirectDeliveryCreateView 삭제(광고 정리 4)
    expect(existsSync(`${ROOT}/components/admin/ads/AdminAdsDirectDeliveryCreateView.tsx`)).toBe(false);

    // 어드민 감사 9단계 L4: 아무 화면도 쓰지 않던 팝업 직접 만들기 부품(AdminAdsDirectPopupCreateView) 삭제
    expect(existsSync(`${ROOT}/components/admin/ads/AdminAdsDirectPopupCreateView.tsx`)).toBe(false);
  });
});
