/**
 * S24 (2026-12-05) — 어드민 배달 메뉴: 데이터가 없어 앱에서 빠지는 연결 칸에 「앱에 안 나옴(데이터 없음)」 + 이유.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 (C3)
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ language: "ko", t: (key: string) => key, safeT: (key: string) => key, tt: (x: string) => x }),
}));
vi.mock("@/components/admin/access/use-admin-route-access", () => ({
  useAdminRouteAction: () => ({ allowed: true, loading: false, reason: null }),
}));

import { DeliveryMenuLinkHiddenMark } from "../delivery-menus/AdminDeliveryMenusPage";

describe("S24 DeliveryMenuLinkHiddenMark", () => {
  it("상품권몰 대상 · 판매 상품권 0 → 빨간 표시 + 이유", () => {
    const html = renderToStaticMarkup(
      <DeliveryMenuLinkHiddenMark ko target="gift_mall" availability={{ gift_mall: false }} />
    );
    expect(html).toContain('data-admin-delivery-menu-hidden-no-data="1"');
    expect(html).toContain("앱에 안 나옴(데이터 없음)");
    expect(html).toContain("판매 중인 상품권이 없습니다");
  });

  it("이벤트 대상 · 진행 0 → 이벤트 이유", () => {
    const html = renderToStaticMarkup(<DeliveryMenuLinkHiddenMark ko target="events" availability={{ events: false }} />);
    expect(html).toContain("진행 중인 이벤트가 없습니다");
  });

  it("데이터 있음 · 개인 화면 · 값 없음 → 표시 없음", () => {
    expect(renderToStaticMarkup(<DeliveryMenuLinkHiddenMark ko target="gift_mall" availability={{ gift_mall: true }} />)).toBe("");
    expect(renderToStaticMarkup(<DeliveryMenuLinkHiddenMark ko target="gift_owned" availability={{ gift_mall: false }} />)).toBe("");
    expect(renderToStaticMarkup(<DeliveryMenuLinkHiddenMark ko target="gift_mall" availability={null} />)).toBe("");
  });
});
