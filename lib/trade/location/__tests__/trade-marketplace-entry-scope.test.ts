// @vitest-environment jsdom
/**
 * 하드락 CUT ENTRY-SCOPE (감사 2026-12-03 A1·A5) — 마켓 진입 주소 선결정.
 * 고치기 전: 라운지 마켓 진입이 늘 동네 없는 `/market` → 동네 확인이 같은 동네로 다시 이동(두 번 이동).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  invalidateAddressDefaultsSnapshotCache,
  seedAddressDefaultsSnapshotCache,
} from "@/lib/addresses/fetch-address-defaults-client";
import { resetAppBootStore, setAppBootAnonymous } from "@/lib/app-boot/app-boot-store";
import { resetGuestAuthStateForTests } from "@/lib/auth/guest-auth-state";
import {
  buildTradeMarketplaceEntryHref,
  consumeTradeMarketplaceEntryScopeVerification,
  noteTradeMarketplaceEntryNavigation,
  peekTradeMarketplaceEntryScopeSync,
  resetTradeMarketplaceEntryScopeForTests,
} from "@/lib/trade/location/trade-marketplace-entry-scope";
import { loungeServiceEntryHref } from "@/lib/lounge/lounge-service-nav";
import { PASAY_MASTER } from "./fixtures/trade-entry-scope-masters";
import { rememberTradeListReturnHref } from "@/lib/trade/location/trade-list-return-href";
import {
  markTradeMarketplaceMemberBrowseReseed,
  resetTradeMarketplaceAuthTransitionBrowseForTests,
} from "@/lib/trade/location/trade-marketplace-auth-transition-browse";



function seedMember(master: unknown) {
  seedAddressDefaultsSnapshotCache({
    ok: true,
    status: 200,
    defaults: { master } as never,
    neighborhoodFromLife: null,
  });
}

beforeEach(() => {
  resetAppBootStore();
  resetGuestAuthStateForTests();
  invalidateAddressDefaultsSnapshotCache();
  resetTradeMarketplaceEntryScopeForTests();
  resetTradeMarketplaceAuthTransitionBrowseForTests();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("진입 동네 — 동네 확인과 같은 규칙, 요청 없음", () => {
  it("회원 master(표로 바로 바뀜) → CITY 주소로 한 번에 (고치기 전: /market)", () => {
    seedMember(PASAY_MASTER);
    expect(peekTradeMarketplaceEntryScopeSync()).toEqual({
      mode: "city",
      lguId: "pasay",
      canonicalId: "1381100000",
      radiusKm: null,
    });
    const href = buildTradeMarketplaceEntryHref();
    const sp = new URLSearchParams(href.split("?")[1] ?? "");
    expect(href.startsWith("/market?")).toBe(true);
    expect(sp.get("location")).toBe("city");
    expect(sp.get("lgu")).toBe("pasay");
  });

  it("주소록 TTL(20초)이 지나도 이번 실행에 받은 값이면 그대로 쓴다", () => {
    vi.useFakeTimers();
    seedMember(PASAY_MASTER);
    vi.advanceTimersByTime(10 * 60_000);
    expect(peekTradeMarketplaceEntryScopeSync()?.mode).toBe("city");
  });

  it("master 없음 → ALL", () => {
    seedMember(null);
    expect(peekTradeMarketplaceEntryScopeSync()).toEqual({ mode: "all" });
    expect(buildTradeMarketplaceEntryHref()).toBe("/market?location=all");
  });

  it("주소록 없음 + 로그인 확인 중 → 모름(/market, 동네 확인이 정함)", () => {
    expect(peekTradeMarketplaceEntryScopeSync()).toBeNull();
    expect(buildTradeMarketplaceEntryHref()).toBe("/market");
  });

  it("주소록 없음 + 확인된 비회원 → ALL", () => {
    setAppBootAnonymous();
    expect(peekTradeMarketplaceEntryScopeSync()).toEqual({ mode: "all" });
  });

  it("로그인 직후 재설정이 남아 있으면 모름(옛 주소록으로 정하지 않음)", () => {
    seedMember(PASAY_MASTER);
    markTradeMarketplaceMemberBrowseReseed();
    expect(peekTradeMarketplaceEntryScopeSync()).toBeNull();
  });

  it("로그아웃·계정 동기화(주소록 비움) 뒤에는 옛 계정 동네를 쓰지 않는다", () => {
    seedMember(PASAY_MASTER);
    invalidateAddressDefaultsSnapshotCache();
    expect(peekTradeMarketplaceEntryScopeSync()).toBeNull();
  });

  it("진입 주소로 실제 이동한 동네만 동네 확인이 1회 다시 확인한다", () => {
    seedMember(PASAY_MASTER);
    const href = buildTradeMarketplaceEntryHref();
    const scope = peekTradeMarketplaceEntryScopeSync()!;
    noteTradeMarketplaceEntryNavigation(href);
    expect(consumeTradeMarketplaceEntryScopeVerification(scope)).toBe(true);
    expect(consumeTradeMarketplaceEntryScopeVerification(scope)).toBe(false);
  });

  it("링크 주소 계산(렌더)만 하고 이동하지 않았으면 확인 대상이 아니다 — 나중에 사용자가 고른 같은 동네를 바꾸지 않음 (재감사)", () => {
    seedMember(PASAY_MASTER);
    buildTradeMarketplaceEntryHref();
    expect(consumeTradeMarketplaceEntryScopeVerification(peekTradeMarketplaceEntryScopeSync()!)).toBe(false);
  });

  it("기본 진입 주소가 아닌 이동(검색·정렬 붙은 목록 주소)은 기록하지 않는다", () => {
    seedMember(PASAY_MASTER);
    noteTradeMarketplaceEntryNavigation(`${buildTradeMarketplaceEntryHref()}&sort=popular`);
    expect(consumeTradeMarketplaceEntryScopeVerification(peekTradeMarketplaceEntryScopeSync()!)).toBe(false);
  });

  it("다음 마켓 화면이 다른 동네로 열리면 기록은 지워진다 · 로그아웃(주소록 비움) 때도 지워진다", () => {
    seedMember(PASAY_MASTER);
    const scope = peekTradeMarketplaceEntryScopeSync()!;
    noteTradeMarketplaceEntryNavigation(buildTradeMarketplaceEntryHref());
    expect(consumeTradeMarketplaceEntryScopeVerification({ mode: "all" })).toBe(false);
    expect(consumeTradeMarketplaceEntryScopeVerification(scope)).toBe(false);
    noteTradeMarketplaceEntryNavigation(buildTradeMarketplaceEntryHref());
    invalidateAddressDefaultsSnapshotCache();
    seedMember(PASAY_MASTER);
    expect(consumeTradeMarketplaceEntryScopeVerification(scope)).toBe(false);
  });
});

describe("라운지 마켓 진입 주소", () => {
  it("이번 실행에 본 목록 주소가 있으면 그것(기존 규칙)", () => {
    seedMember(PASAY_MASTER);
    rememberTradeListReturnHref("/market?location=all&sort=popular");
    expect(loungeServiceEntryHref("trade")).toBe("/market?location=all&sort=popular");
  });

  it("없으면 지금 아는 동네 주소 (고치기 전: /market)", () => {
    seedMember(PASAY_MASTER);
    expect(loungeServiceEntryHref("trade")).toContain("location=city");
  });
});
