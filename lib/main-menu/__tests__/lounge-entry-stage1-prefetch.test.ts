// @vitest-environment jsdom
/**
 * 감사 2026-12-03 (lounge-entry-full-audit) 1단계 — 하단 탭 미리받기.
 * A2: 누름 순간 떠나는 홈 탭이 /home 을 미리 받던 결함 · A3: 마켓 데이터 미리 받기가 쿼리를 떼서 한 번도 안 돌던 결함 ·
 * A4: 한 번 누름에 router.prefetch 5번 · B2: 상품 카드가 주소 구독으로 주소 바뀔 때마다 전부 다시 그려지던 결함.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const trade = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@/lib/main-menu/bottom-nav-tap-prewarm-trade", () => ({
  prewarmBottomNavMarketTab: (href: string) => {
    trade.calls.push(href);
  },
}));

import {
  forgetHubRetentionInstance,
  noteHubRetentionHeldEntries,
} from "@/lib/layout/hub-retention-state";
import { shouldPrefetchMainBottomNavTabLink } from "@/lib/main-menu/main-bottom-nav-link-prefetch-eligibility";
import { prewarmBottomNavTapTargetClientCache } from "@/lib/main-menu/bottom-nav-tap-prewarm-data";

afterEach(() => {
  forgetHubRetentionInstance(9001);
  trade.calls.length = 0;
});

describe("A2 — 링크 미리받기: 지금 경로 기준 · 보관된 허브 제외", () => {
  it("보관대가 든 홈은 안 보는 탭이 되어도 미리 받지 않는다 (고치기 전: true → /home 2건)", () => {
    noteHubRetentionHeldEntries(9001, ["home"]);
    expect(shouldPrefetchMainBottomNavTabLink("/home", false)).toBe(false);
  });
  it("보관하지 않는 화면(채팅)·아직 안 연 허브는 그대로 미리 받는다", () => {
    noteHubRetentionHeldEntries(9001, ["home"]);
    expect(shouldPrefetchMainBottomNavTabLink("/community-messenger?section=chats&from=community", false)).toBe(true);
    expect(shouldPrefetchMainBottomNavTabLink("/market?location=city&lgu=pasay", false)).toBe(true);
  });
  it("지금 보고 있는 탭은 미리 받지 않는다 · 보관대가 사라지면 다시 대상", () => {
    expect(shouldPrefetchMainBottomNavTabLink("/home", true)).toBe(false);
    noteHubRetentionHeldEntries(9001, ["home"]);
    forgetHubRetentionInstance(9001);
    expect(shouldPrefetchMainBottomNavTabLink("/home", false)).toBe(true);
  });
});

describe("A3 — 마켓 데이터 미리 받기는 주소 쿼리를 그대로 넘긴다", () => {
  it("동네가 붙은 주소 → 쿼리 포함 (고치기 전: /market 만 넘겨 「동네 없음」으로 끝)", async () => {
    prewarmBottomNavTapTargetClientCache("/market?location=city&lgu=pasay", { source: "pointer_intent" });
    await vi.waitFor(() => expect(trade.calls.length).toBe(1));
    expect(trade.calls[0]).toBe("/market?location=city&lgu=pasay");
  });
});

describe("A2·A4·B2 구조 확인", () => {
  const nav = readFileSync("components/layout/BottomNav.tsx", "utf8");
  it("하단 탭 누름 의도에서 router.prefetch 를 부르지 않는다 · 누름 시작(pointerdown) 1곳에서만 데이터 준비", () => {
    expect(nav).not.toContain("maybeApkPrefetchBottomNavRoute");
    expect(nav.match(/warmBottomNavTabIntent\(effectiveHref\)/g)?.length).toBe(1);
    expect(nav).not.toMatch(/onPointerEnter=\{\(\) => \{\s*if \(!isActive\) warmBottomNavTabIntent/);
  });
  it("링크 미리받기 판정은 선택 표시(isActive)가 아닌 지금 경로(routeActive)", () => {
    expect(nav.match(/shouldPrefetchMainBottomNavTabLink\((effectiveHref|storesTabHref), routeActive\)/g)?.length).toBe(3);
  });
  it("상품 카드는 주소를 구독하지 않는다", () => {
    const card = readFileSync("components/post/PostCard.tsx", "utf8");
    expect(card).not.toMatch(/usePathname\(|useSearchParams\(/);
  });
});
