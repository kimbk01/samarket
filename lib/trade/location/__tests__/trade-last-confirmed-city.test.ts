// @vitest-environment jsdom
/**
 * PR C — 마지막 확정 동네 (설계 docs/audit/resume-network-recovery-audit-2026-12-03.md §5-2 D8 · 하드락 CUT LOC-PREVIEW).
 * 저장소는 동작 시험, 화면·훅 연결은 구조 확인(코드 문자열 — 화면을 그리지 않음).
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import {
  TRADE_LAST_CONFIRMED_CITY_KEY,
  fillLastConfirmedTradeCityLabel,
  forgetLastConfirmedTradeCity,
  peekLastConfirmedTradeCity,
  rememberLastConfirmedTradeCity,
} from "@/lib/trade/location/trade-last-confirmed-city";

const CITY = { mode: "city" as const, lguId: "lgu-1", canonicalId: "manila", radiusKm: null };

beforeEach(() => window.localStorage.clear());

describe("저장소", () => {
  it("회원 동네만 저장 · 같은 회원·회원 모름이면 읽힘 · 다른 회원이면 버림", () => {
    rememberLastConfirmedTradeCity({ userId: "u1", scope: CITY, label: "Manila City", now: 5 });
    expect(peekLastConfirmedTradeCity("u1")).toEqual({ userId: "u1", scope: CITY, label: "Manila City", savedAt: 5 });
    expect(peekLastConfirmedTradeCity(undefined)?.scope).toEqual(CITY);
    expect(peekLastConfirmedTradeCity("u2")).toBeNull();
  });
  it("비회원(회원 ID 없음)·전체·동네 없음은 저장하지 않음", () => {
    rememberLastConfirmedTradeCity({ userId: null, scope: CITY, label: "x" });
    rememberLastConfirmedTradeCity({ userId: "u1", scope: { mode: "all" }, label: "x" });
    expect(window.localStorage.getItem(TRADE_LAST_CONFIRMED_CITY_KEY)).toBeNull();
  });
  it("깨진 값은 무시 · 지우기", () => {
    window.localStorage.setItem(TRADE_LAST_CONFIRMED_CITY_KEY, "{bad");
    expect(peekLastConfirmedTradeCity("u1")).toBeNull();
    rememberLastConfirmedTradeCity({ userId: "u1", scope: CITY, label: null });
    forgetLastConfirmedTradeCity();
    expect(peekLastConfirmedTradeCity("u1")).toBeNull();
  });
  it("이름을 몰랐으면 같은 동네 이름이 올 때 채움 · 다른 동네 이름은 무시", () => {
    rememberLastConfirmedTradeCity({ userId: "u1", scope: CITY, label: null });
    fillLastConfirmedTradeCityLabel("pasay", "Pasay City");
    expect(peekLastConfirmedTradeCity("u1")?.label).toBeNull();
    fillLastConfirmedTradeCityLabel("manila", "Manila City");
    expect(peekLastConfirmedTradeCity("u1")?.label).toBe("Manila City");
  });
});

describe("구조 확인 — 저장·지움·그리기 연결", () => {
  const hook = readFileSync("lib/trade/location/use-trade-marketplace-location-hydrate.ts", "utf8");
  const list = readFileSync("components/home/HomeProductList.tsx", "utf8");
  const header = readFileSync("components/trade/TradeHeaderLocationPinButton.tsx", "utf8");
  it("hydrate 확정(commit) 직후 회원 동네만 저장 · 주소 변경 때 지움", () => {
    const commitAt = hook.indexOf("const committedToUrl = commitScopeToUrl(next, scope);");
    expect(commitAt).toBeGreaterThan(0);
    expect(hook.slice(commitAt, commitAt + 900)).toContain("recordConfirmedTradeCityForPreview(next);");
    const helper = hook.slice(hook.indexOf("function recordConfirmedTradeCityForPreview("));
    expect(helper.slice(0, 500)).toContain('if (next.mode === "city") {');
    expect(hook).toContain("forgetLastConfirmedTradeCity();\n      void runHydrate();");
  });
  it("동네 미확정 중 미리 보기는 기기 저장 목록만(요청 없음) · 확정 전 흰 스피너 대신 목록", () => {
    const preview = readFileSync("lib/trade/location/trade-unset-preview.ts", "utf8");
    expect(preview).toContain("const boot = peekCachedPostsForHome(marketplaceBrowseStateToGetPostsForHomeOptions(state));");
    expect(preview).not.toMatch(/fetch\(|getPostsForHome\(/);
    expect(list).toContain("resolveTradeUnsetPreview({");
    expect(list).toContain("(listState === \"loading\" || (!unsetPreviewVisible && (locationUnresolved || locationUnset)))");
    // 실기 FAIL 12-03 18:35: 미리 보기 중 「대표주소 지역 확인 불가」 빈 화면 안내가 나오지 않게
    expect(list).toContain("(locationUnresolved && !unsetPreviewVisible) ||");
    const unsetBranch = list.slice(list.indexOf("    if (locationUnset) {\n      if (unsetPreview) {"), list.indexOf("      setListState(\"loading\");\n      return;\n    }\n\n    if (initialHomeTradeFeed"));
    expect(unsetBranch).not.toMatch(/load\(|getPostsForHome\(/);
    expect(unsetBranch).toContain("browseIdentityPrevRef.current = unsetPreview.identityKey;");
  });
  it("제목은 첫 렌더 「…」, 마운트 뒤 목록과 같은 규칙일 때만 저장 동네 이름", () => {
    expect(header).toContain('? unsetSavedLabel ?? "…"');
    expect(header).toContain("resolveTradeUnsetPreview({ pathname, search: searchKeyForPreview");
  });
  it("확인을 시작한 화면을 떠났으면 주소를 바꾸지 않음 · 전체로 확정되면 저장 동네 지움 · 미확정 중 당겨서 새로고침·표시 세션 없음", () => {
    expect(hook).toContain("if (!hookMountedRef.current || livePathnameRef.current !== pathname || liveSearchKeyRef.current !== searchKey) {");
    // 1회용 전환 표시는 주소를 실제로 고쳤을 때만 쓴다(하드락 회원 동네 누출 정리)
    expect(hook).toContain("if (commitScopeToUrl(next, scope)) consumeTradeMarketplaceGuestAllAfterAuthExit();");
    expect(hook).toContain("if (memberReseed && committedToUrl) consumeTradeMarketplaceMemberBrowseReseed();");
    expect(hook).toContain('} else if (next.mode === "all") {\n    forgetLastConfirmedTradeCity();');
    expect(list).toContain('if (locationUnset) return "cancelled";');
    expect(list).toContain("    if (locationUnset) return;\n    if (retainedVisibleCountRef.current != null) return;");
  });
});

describe("미리 보기 판정 — 동작 (기기 저장 목록 · 요청 없음)", () => {
  it("저장 동네 + 그 동네 기기 목록이 있을 때만 · 검색어·다른 거래 상태·동네 있음이면 없음", async () => {
    const { resolveTradeUnsetPreview } = await import("@/lib/trade/location/trade-unset-preview");
    const { getPostsForHome } = await import("@/lib/posts/getPostsForHome");
    void getPostsForHome;
    rememberLastConfirmedTradeCity({ userId: "u1", scope: CITY, label: "Manila City" });
    // 기기 목록 없음 → 없음
    expect(resolveTradeUnsetPreview({ pathname: "/market", search: "", currentUserId: "u1" })).toBeNull();
    expect(resolveTradeUnsetPreview({ pathname: "/market", search: "q=car", currentUserId: "u1" })).toBeNull();
    expect(resolveTradeUnsetPreview({ pathname: "/market", search: "location=all", currentUserId: "u1" })).toBeNull();
    expect(resolveTradeUnsetPreview({ pathname: "/market", search: "", currentUserId: "u2" })).toBeNull();
  });
});
