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
    const commitAt = hook.indexOf("commitScopeToUrl(next, scope);\n        /**");
    expect(commitAt).toBeGreaterThan(0);
    expect(hook.slice(commitAt, commitAt + 900)).toContain('if (next.mode === "city") {');
    expect(hook).toContain("forgetLastConfirmedTradeCity();\n      void runHydrate();");
  });
  it("동네 미확정 중 미리 보기는 기기 저장 목록만(요청 없음) · 확정 전 흰 스피너 대신 목록", () => {
    expect(list).toContain("const boot = peekCachedPostsForHome(marketplaceBrowseStateToGetPostsForHomeOptions(state));");
    expect(list).toContain("(listState === \"loading\" || (!unsetPreviewVisible && (locationUnresolved || locationUnset)))");
    const unsetBranch = list.slice(list.indexOf("    if (locationUnset) {\n      if (unsetPreview) {"), list.indexOf("      setListState(\"loading\");\n      return;\n    }\n\n    if (initialHomeTradeFeed"));
    expect(unsetBranch).not.toMatch(/load\(|getPostsForHome\(/);
    expect(unsetBranch).toContain("browseIdentityPrevRef.current = unsetPreview.identityKey;");
  });
  it("제목은 첫 렌더 「…」, 마운트 뒤 저장 동네 이름", () => {
    expect(header).toContain('? unsetSavedLabel ?? "…"');
  });
});
