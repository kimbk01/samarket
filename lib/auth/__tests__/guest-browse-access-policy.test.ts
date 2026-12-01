import { describe, expect, it } from "vitest";
import { resolveGuestSurface } from "@/lib/auth/guest-access-contract";
import {
  isGuestPublicBrowsePath,
  shouldAllowUnauthenticatedHtmlRequest,
  shouldBlockUnauthenticatedHtmlRequest,
} from "@/lib/auth/guest-browse-access-policy";

describe("guest-browse-access-policy", () => {
  const publicPaths = [
    "/",
    "/community",
    "/community/some-post-id",
    "/philife",
    "/philife/some-post-id",
    "/market",
    "/market/trade",
    "/post/abc",
    "/products/abc",
    "/stores",
    "/stores/browse/delivery",
    "/stores/some-store",
    "/stores/some-store/menu",
    "/stores/some-store/checkout",
    "/search",
    "/business-info",
    "/mypage",
    "/mypage/account",
    "/mypage/section/trade",
    "/mypage/community-posts",
    "/community-messenger",
    "/community-messenger/trade-chats",
    /** 비회원 둘러보기 계약 2026-12-01 — 모임 목록·소개·공개 글, 이벤트 */
    "/moim",
    "/moim/0b0b0b0b-1111-2222-3333-444444444444",
    "/moim/0b0b0b0b-1111-2222-3333-444444444444/posts/1b1b1b1b-1111-2222-3333-444444444444",
    "/events",
    "/events/evt-1",
  ];

  /** 계정 자체 화면 — 화면은 열리고 소개 패널 (비회원 둘러보기 계약 2026-12-01) */
  const introPanelPaths = ["/notifications", "/orders/activity"];

  const privatePaths = [
    "/community-messenger/rooms/room-1",
    "/group-chat/room-1",
    "/orders/store/order-1/chat",
    "/mypage/store-orders/order-1/chat",
    "/my/business/store-order-chat/order-1",
    "/chats/room-1",
    "/mypage/trade/chat/room-1",
    "/stores/owner",
    "/rider",
    "/admin",
    "/my/notifications",
    "/onboarding/profile",
    "/community-messenger/calls/session-1",
    "/mypage/section/account/profile/edit",
    "/mypage/business",
    "/mypage/business/apply",
    /** 모임 하위(글·일정·설정·관리·만들기)는 회원 전용 */
    "/moim/new",
    "/moim/0b0b0b0b-1111-2222-3333-444444444444/posts/p1",
    "/moim/0b0b0b0b-1111-2222-3333-444444444444/manage",
    "/orders",
    "/orders/store/order-1",
    "/notifications/n-1",
    "/write",
  ];

  it("allows guest public browse paths", () => {
    for (const path of publicPaths) {
      expect(isGuestPublicBrowsePath(path), path).toBe(true);
      expect(shouldAllowUnauthenticatedHtmlRequest(path), path).toBe(true);
      expect(shouldBlockUnauthenticatedHtmlRequest(path), path).toBe(false);
    }
  });

  it("intro panel paths open for guests (no member data)", () => {
    for (const path of introPanelPaths) {
      expect(resolveGuestSurface(path), path).toBe("intro_panel");
      expect(shouldAllowUnauthenticatedHtmlRequest(path), path).toBe(true);
    }
  });

  it("blocks private paths for guests", () => {
    for (const path of privatePaths) {
      expect(resolveGuestSurface(path), path).toBe(null);
      expect(isGuestPublicBrowsePath(path), path).toBe(false);
      expect(shouldBlockUnauthenticatedHtmlRequest(path), path).toBe(true);
    }
  });

  it("allows auth-flow legal and account deletion public paths", () => {
    for (const path of ["/privacy", "/terms", "/account/delete", "/account/delete-request", "/login"]) {
      expect(shouldAllowUnauthenticatedHtmlRequest(path), path).toBe(true);
      expect(shouldBlockUnauthenticatedHtmlRequest(path), path).toBe(false);
    }
  });
});
