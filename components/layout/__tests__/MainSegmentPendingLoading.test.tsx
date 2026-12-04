import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

let mockPath = "/stores/abc/info";
vi.mock("next/navigation", () => ({ usePathname: () => mockPath }));

import { MainSegmentPendingLoading } from "@/components/layout/MainSegmentPendingLoading";

/** loading-spinner 설계 W1 — 하위 화면만 대기 스피너, 허브 첫 화면 = 하단 탭 뼈대, 통화 화면은 비움 */
describe("MainSegmentPendingLoading", () => {
  it("하위 화면 = DIBAY 대기 스피너", () => {
    mockPath = "/stores/abc/info";
    expect(renderToStaticMarkup(<MainSegmentPendingLoading />)).toContain('data-dibay-pending-spinner="page"');
    mockPath = "/community-messenger/contacts";
    expect(renderToStaticMarkup(<MainSegmentPendingLoading />)).toContain("data-dibay-pending-spinner");
  });
  /** 설계 app-resume-nav-flicker 2-1 — 허브 첫 화면은 비우지 않고 하단 탭 뼈대와 같은 뼈대 */
  it.each([
    ["/stores", "delivery"],
    ["/market", "trade"],
    ["/community-messenger", "chat"],
    ["/my", "mypage"],
    ["/philife", "community"],
  ])("허브 첫 화면 %s = 하단 탭 뼈대(%s)", (p, hub) => {
    mockPath = p;
    const html = renderToStaticMarkup(<MainSegmentPendingLoading />);
    expect(html).toContain(`data-bottom-nav-hub-skeleton="${hub}"`);
    expect(html).not.toContain("data-dibay-pending-spinner");
  });
  it.each(["/community-messenger/calls-v4/abc", "/community-messenger/calls/abc", "/community-messenger/calls-v3/abc"])(
    "통화 화면 %s = 비움(통화 규정)",
    (p) => {
      mockPath = p;
      expect(renderToStaticMarkup(<MainSegmentPendingLoading />)).toBe("");
    }
  );
});
