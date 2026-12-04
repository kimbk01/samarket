import { afterEach, describe, expect, it } from "vitest";
import {
  __resetHubSurfaceAliasForTest,
  noteHubSurfacePath,
  resolveHubSurfaceAliasHref,
} from "@/lib/main-menu/hub-surface-alias";
import {
  __resetBottomNavControllerForTest,
  beginBottomNavShowing,
  bottomNavTargetHrefForPath,
  settleBottomNavForLocation,
} from "@/lib/main-menu/bottom-nav-controller";

/** 전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` H8·C2 */
describe("HOME·MY 같은 화면 주소 (H8)", () => {
  afterEach(() => __resetHubSurfaceAliasForTest());

  it("콜드 실행(`/`) 뒤 HOME 탭은 `/home` 대신 `/` 로 간다 — 보관 화면·맨 위로가 맞게", () => {
    noteHubSurfacePath("/");
    noteHubSurfacePath("/stores");
    expect(resolveHubSurfaceAliasHref("/home")).toBe("/");
  });

  it("마지막으로 `/home` 을 봤으면 `/home`", () => {
    noteHubSurfacePath("/home");
    noteHubSurfacePath("/philife");
    expect(resolveHubSurfaceAliasHref("/home")).toBe("/home");
  });

  it("MY 는 마지막으로 본 `/my`·`/mypage`, 기본 `/mypage`", () => {
    expect(resolveHubSurfaceAliasHref("/mypage")).toBe("/mypage");
    noteHubSurfacePath("/my");
    expect(resolveHubSurfaceAliasHref("/mypage")).toBe("/my");
  });

  it("다른 주소·쿼리 붙은 주소는 그대로", () => {
    expect(resolveHubSurfaceAliasHref("/market")).toBe("/market");
    expect(resolveHubSurfaceAliasHref("/home?x=1")).toBe("/home?x=1");
  });
});

describe("loading 단계 뼈대가 받는 목표 주소 (C2)", () => {
  afterEach(() => __resetBottomNavControllerForTest());

  it("마지막 하단 탭 목표와 같은 경로면 검색값까지", () => {
    __resetBottomNavControllerForTest({ documentNavigate: () => {} });
    beginBottomNavShowing({ tabId: "chat", href: "/community-messenger?section=friends", fromPath: "/stores" });
    expect(bottomNavTargetHrefForPath("/community-messenger")).toBe("/community-messenger?section=friends");
  });

  it("다른 경로면 경로만", () => {
    __resetBottomNavControllerForTest({ documentNavigate: () => {} });
    beginBottomNavShowing({ tabId: "chat", href: "/community-messenger?section=friends", fromPath: "/stores" });
    expect(bottomNavTargetHrefForPath("/market")).toBe("/market");
    expect(bottomNavTargetHrefForPath(null)).toBeNull();
  });

  it("목표 경로를 떠나면 지난 탭 검색값을 버린다 — 나중에 다른 링크로 같은 경로에 와도 경로만", () => {
    __resetBottomNavControllerForTest({ documentNavigate: () => {} });
    beginBottomNavShowing({ tabId: "chat", href: "/community-messenger?section=friends", fromPath: "/stores" });
    settleBottomNavForLocation("/community-messenger");
    expect(bottomNavTargetHrefForPath("/community-messenger")).toBe("/community-messenger?section=friends");
    settleBottomNavForLocation("/stores");
    expect(bottomNavTargetHrefForPath("/community-messenger")).toBe("/community-messenger");
  });
});
