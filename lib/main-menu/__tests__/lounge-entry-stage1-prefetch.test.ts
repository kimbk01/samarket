// @vitest-environment jsdom
/**
 * 감사 2026-12-03 (lounge-entry-full-audit) 1단계 — 하단 탭 미리받기.
 * A2: 누름 순간 떠나는 홈 탭이 /home 을 미리 받던 결함(판정을 지금 경로 기준으로) · A3: 마켓 데이터 미리 받기가 쿼리를 떼서 한 번도 안 돌던 결함 ·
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

import { prewarmBottomNavTapTargetClientCache } from "@/lib/main-menu/bottom-nav-tap-prewarm-data";

afterEach(() => {
  trade.calls.length = 0;
});

describe("A3 — 마켓 데이터 미리 받기는 주소 쿼리를 그대로 넘긴다", () => {
  it("이동 확정 뒤(route_commit) 동네가 붙은 주소 → 쿼리 포함 (고치기 전: /market 만 넘겨 「동네 없음」으로 끝)", async () => {
    prewarmBottomNavTapTargetClientCache("/market?location=city&lgu=pasay", { source: "route_commit" });
    await vi.waitFor(() => expect(trade.calls.length).toBe(1));
    expect(trade.calls[0]).toBe("/market?location=city&lgu=pasay");
  });
  it("손만 댄 순간(pointer_intent)에는 목록을 받지 않는다 — 이동 없는 손 댐에 새 요청 없음 (재감사)", async () => {
    prewarmBottomNavTapTargetClientCache("/market?location=city&lgu=pasay", { source: "pointer_intent" });
    await new Promise((r) => setTimeout(r, 30));
    expect(trade.calls.length).toBe(0);
  });
});

describe("A2·A4·B2 구조 확인", () => {
  const nav = readFileSync("components/layout/BottomNav.tsx", "utf8");
  it("하단 탭 누름 의도에서 router.prefetch 를 부르지 않는다 · 누름 시작(pointerdown) 1곳에서만 데이터 준비", () => {
    expect(nav).not.toContain("maybeApkPrefetchBottomNavRoute");
    expect(nav.match(/warmBottomNavTabIntent\(effectiveHref\)/g)?.length).toBe(1);
    expect(nav).not.toMatch(/onPointerEnter=\{\(\) => \{\s*if \(!isActive\) warmBottomNavTabIntent/);
  });
  it("링크 미리받기 판정은 선택 표시(isActive)가 아닌 지금 경로(routeActive) — 누름 순간 떠나는 탭이 미리받기로 바뀌지 않음", () => {
    expect(nav.match(/shouldPrefetchMainBottomNavHref\((effectiveHref|storesTabHref), routeActive\)/g)?.length).toBe(3);
  });
  it("상품 카드는 주소를 구독하지 않는다", () => {
    const card = readFileSync("components/post/PostCard.tsx", "utf8");
    expect(card).not.toMatch(/usePathname\(|useSearchParams\(/);
  });
});
