// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  LOUNGE_LAST_SERVICE_KEY,
  loungeServiceAxis,
  loungeServiceEntryHref,
  peekLastLoungeService,
  LOUNGE_SERVICE_ORDER,
  rememberLoungeService,
  resolveLoungeBottomNavEntryHref,
  resolveLoungeServiceForPath,
} from "@/lib/lounge/lounge-service-nav";
import { resolveTradeSwipeTarget } from "@/lib/trade/swipe/resolve-trade-swipe-target";
import { buildTradeSortTabHref } from "@/lib/trade/tabs/trade-sort-tab-href";
import { resolveHubRetentionId, HUB_RETENTION_HUB_IDS } from "@/lib/layout/hub-retention-state";
import { resolveMainTabKeepAliveHub } from "@/lib/layout/resolve-main-surface";
import { peekMoimHomeCategory, rememberMoimHomeCategory } from "@/lib/moim/moim-home-category-memory";

/** 라운지 머리글 5판 (Owner 「5판대로 구현」 2026-11-28) — 진입 단일 규칙 */
describe("LOUNGE 2차 메뉴 진입 규칙", () => {
  beforeEach(() => sessionStorage.clear());

  it("메뉴 경로 판정 — 목록 화면만", () => {
    expect(resolveLoungeServiceForPath("/philife")).toBe("community");
    expect(resolveLoungeServiceForPath("/market?sort=near")).toBe("trade");
    expect(resolveLoungeServiceForPath("/moim")).toBe("moim");
    expect(resolveLoungeServiceForPath("/market/sell")).toBeNull();
    expect(resolveLoungeServiceForPath("/moim/abc")).toBeNull();
  });

  it("들어오는 방향 = 메뉴 순서 (오른쪽 메뉴로 우→좌, 왼쪽 메뉴로 좌→우)", () => {
    expect(loungeServiceAxis("community", "trade")).toBe("rtl");
    expect(loungeServiceAxis("trade", "moim")).toBe("rtl");
    expect(loungeServiceAxis("community", "moim")).toBe("rtl");
    expect(loungeServiceAxis("moim", "trade")).toBe("ltr");
    expect(loungeServiceAxis("trade", "community")).toBe("ltr");
    expect(loungeServiceAxis("moim", "community")).toBe("ltr");
    expect(loungeServiceAxis(null, "moim")).toBeNull();
  });

  it("하단 LOUNGE = 마지막 라운지 메뉴", () => {
    expect(peekLastLoungeService()).toBeNull();
    // 이번 실행에 본 라운지 메뉴가 없으면 마켓 먼저 (메뉴 순서는 그대로 · Owner 지시 2026-12-01)
    expect(resolveLoungeBottomNavEntryHref("/philife", { fromPathname: "/stores" })).toBe(loungeServiceEntryHref("trade"));
    expect(LOUNGE_SERVICE_ORDER).toEqual(["community", "trade", "moim"]);
    rememberLoungeService("community");
    expect(resolveLoungeBottomNavEntryHref("/philife", { fromPathname: "/stores" })).toBe("/philife");
    rememberLoungeService("moim");
    expect(sessionStorage.getItem(LOUNGE_LAST_SERVICE_KEY)).toBe("moim");
    expect(resolveLoungeBottomNavEntryHref("/philife", { fromPathname: "/stores" })).toBe("/moim");
    rememberLoungeService("trade");
    expect(resolveLoungeBottomNavEntryHref("/philife", { fromPathname: "/home" })).toBe(loungeServiceEntryHref("trade"));
  });

  it("라운지 메뉴 화면에서 LOUNGE 누름 = 그 화면 그대로(맨 위로만)", () => {
    rememberLoungeService("community");
    expect(resolveLoungeBottomNavEntryHref("/philife", { fromPathname: "/market" })).toBe("/market");
    expect(resolveLoungeBottomNavEntryHref("/philife", { fromPathname: "/moim" })).toBe("/moim");
  });

  it("LOUNGE 가 아닌 탭 주소·조건 붙은 주소는 손대지 않음", () => {
    rememberLoungeService("moim");
    expect(resolveLoungeBottomNavEntryHref("/stores", { fromPathname: "/home" })).toBe("/stores");
    expect(resolveLoungeBottomNavEntryHref("/philife?nav=all&sort=latest", { fromPathname: "/home" })).toBe(
      "/philife?nav=all&sort=latest"
    );
  });

  it("모임 카테고리 기억", () => {
    expect(peekMoimHomeCategory()).toBeNull();
    rememberMoimHomeCategory("cat-1");
    expect(peekMoimHomeCategory()).toBe("cat-1");
    rememberMoimHomeCategory(null);
    expect(peekMoimHomeCategory()).toBeNull();
  });
});

describe("마켓 옆으로 밀기 — 둘러보기 ↔ 지역, 끝은 모임·정보 공유", () => {
  beforeEach(() => sessionStorage.clear());

  it("다음: 둘러보기 → 지역 → 모임", () => {
    expect(resolveTradeSwipeTarget("category=x", "next")).toEqual({ kind: "sort", href: "/market?category=x&sort=near" });
    expect(resolveTradeSwipeTarget("category=x&sort=near", "next")).toEqual({ kind: "service", service: "moim", href: "/moim" });
  });

  it("이전: 지역 → 둘러보기 → 정보 공유", () => {
    expect(resolveTradeSwipeTarget("sort=near", "prev")).toEqual({ kind: "sort", href: "/market" });
    expect(resolveTradeSwipeTarget("", "prev")).toEqual({ kind: "service", service: "community", href: "/philife" });
  });

  it("정렬만 바꾸고 조건은 유지 (탭 누름과 같은 주소)", () => {
    expect(buildTradeSortTabHref("q=bike&sort=near&page=2", "latest")).toBe("/market?q=bike");
  });
});

describe("모임 화면 보관 — 보관대에서만, 하단 탭 허브 판정은 그대로", () => {
  it("보관 id", () => {
    expect(resolveHubRetentionId("/moim")).toBe("moim");
    expect(resolveHubRetentionId("/moim/abc")).toBeNull();
    expect(resolveHubRetentionId("/market")).toBe("trade");
    expect(HUB_RETENTION_HUB_IDS.has("moim")).toBe(true);
    expect(resolveMainTabKeepAliveHub("/moim")).toBeNull();
  });
});
