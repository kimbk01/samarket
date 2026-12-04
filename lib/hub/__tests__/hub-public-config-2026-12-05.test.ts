/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetHubPublicConfigForTest,
  fetchHubPublicConfig,
  patchHubPublicConfig,
  readHubPublicConfig,
  shouldSkipHubPublicConfigFetch,
} from "@/lib/hub/hub-public-config.client";
import { parseHubPublicConfig } from "@/lib/hub/hub-public-config-contract";
import { hasLoginCookieInDocument } from "@/lib/auth/login-cookie-hint";
import { parseViewportClass, readViewportClassCookie, viewportClassForWidth } from "@/lib/ui/viewport-class-cookie";
import { widthBandForPx } from "@/lib/ui/shape-memory-condition";
import { DEFAULT_HOME_LAYOUT } from "@/lib/home/home-layout-contract";
import { wipeAllExceptDevicePrefs } from "@/lib/auth/client-session-wipe";

/** 남은 위험 설계 `docs/audit/hub-entry-remaining-risks-design-2026-12-05.md` 판 2 §7-1-2·§7-2-5·§7-2-10 */
describe("허브 공개 설정 묶음 (§7-1-2)", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetHubPublicConfigForTest();
  });
  afterEach(() => vi.restoreAllMocks());

  it("통화 화면·메신저 방 경로에서는 받지 않는다 (통화 경로 시각 불변)", () => {
    expect(shouldSkipHubPublicConfigFetch("/community-messenger/calls/abc")).toBe(true);
    expect(shouldSkipHubPublicConfigFetch("/community-messenger/calls-v4/abc")).toBe(true);
    expect(shouldSkipHubPublicConfigFetch("/community-messenger/calls-v3/abc")).toBe(true);
    expect(shouldSkipHubPublicConfigFetch("/community-messenger/rooms/r1")).toBe(true);
    expect(shouldSkipHubPublicConfigFetch("/community-messenger")).toBe(false);
    expect(shouldSkipHubPublicConfigFetch("/home")).toBe(false);
    const f = vi.spyOn(globalThis, "fetch");
    expect(fetchHubPublicConfig("/community-messenger/calls-v4/x")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("받은 값을 저장하고, 60초 안에는 다시 받지 않는다 · 모르는 항목(null)은 지난 값 유지", async () => {
    const first = { ok: true, config: { at: 1, home: null, deliveryLaunchMode: "recruiting", eventHero: { COMMUNITY_HOME: true, TRADE_HOME: false }, login: { providers: ["google"], passwordEnabled: true }, philifeNeighborStrip: false } };
    const second = { ok: true, config: { ...first.config, at: 2, deliveryLaunchMode: null, philifeNeighborStrip: true } };
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(first)))
      .mockResolvedValueOnce(new Response(JSON.stringify(second)));
    await fetchHubPublicConfig("/home", 1_000_000);
    expect(readHubPublicConfig()?.deliveryLaunchMode).toBe("recruiting");
    expect(fetchHubPublicConfig("/home", 1_030_000)).toBeNull();
    await fetchHubPublicConfig("/home", 1_070_000);
    expect(f).toHaveBeenCalledTimes(2);
    expect(readHubPublicConfig()?.deliveryLaunchMode).toBe("recruiting");
    expect(readHubPublicConfig()?.philifeNeighborStrip).toBe(true);
    expect(f.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit" });
  });

  it("홈 구성: 서버 읽기 실패(null)는 지난 운영 구성 유지 · 저장값 없음(default)은 덮는다 (재감사 1·2회차)", async () => {
    const db = { source: "db", revision: "r7", config: DEFAULT_HOME_LAYOUT };
    const dflt = { source: "default", revision: null, config: DEFAULT_HOME_LAYOUT };
    const base = { deliveryLaunchMode: null, eventHero: null, login: null, philifeNeighborStrip: null };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, config: { at: 1, home: db, ...base } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, config: { at: 2, home: null, ...base } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, config: { at: 3, home: dflt, ...base } })));
    await fetchHubPublicConfig("/home", 2_000_000);
    await fetchHubPublicConfig("/home", 2_070_000);
    expect(readHubPublicConfig()?.home).toMatchObject({ source: "db", revision: "r7" });
    await fetchHubPublicConfig("/home", 2_140_000);
    expect(readHubPublicConfig()?.home).toMatchObject({ source: "default", revision: null });
  });

  it("허브 묶음 서버는 홈 구성 읽기 실패를 기본값으로 바꾸지 않는다(엄격 읽기 사용 · 구조 확인)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/hub/load-hub-public-config.server.ts", "utf8");
    expect(src).toContain("settle(loadHomeLayoutServerCachedStrict())");
    expect(src).not.toMatch(/loadHomeLayoutServerCached\(\)/);
  });

  it("로그인·로그아웃 정리 뒤에도 화면 모양 저장값은 남고, 그 밖의 값은 지워진다 (재감사 1회차 MEDIUM-2)", () => {
    const kept = [
      "dibay:hub-public-config:v1",
      "dibay:home-first-fold:v1",
      "dibay:mypage-first-fold:v2",
      "dibay:stores-home-board-height:v2",
      "lounge_event_hero_slot_v1",
      "lounge_market_topic_row_v1",
    ];
    const shared = kept.filter((k) => !k.startsWith("dibay:home-first-fold") && !k.startsWith("dibay:mypage-first-fold"));
    for (const k of [...shared, "samarket:stores-home-hero-count:v1"]) localStorage.setItem(k, "{}");
    /** 계정별 기억 — 계정 id 칸과 손님 칸 */
    const accountMap = JSON.stringify({
      "11111111-2222-3333-4444-555555555555": { at: 2, shape: { member: true, myKinds: ["trade"] } },
      guest: { at: 1, shape: { member: false, myKinds: [] } },
    });
    localStorage.setItem("dibay:home-first-fold:v1", accountMap);
    localStorage.setItem("dibay:mypage-first-fold:v2", JSON.stringify({ "11111111-2222-3333-4444-555555555555": { at: 2, shape: {} } }));
    localStorage.setItem("dibay:some-user-cache", "x");
    wipeAllExceptDevicePrefs();
    for (const k of [...shared, "samarket:stores-home-hero-count:v1"]) expect(localStorage.getItem(k)).toBe("{}");
    expect(localStorage.getItem("dibay:some-user-cache")).toBeNull();
    /** 계정 id·활동 표시는 지우고 손님 칸만 남긴다(재감사 2회차 개인 정보) */
    expect(JSON.parse(localStorage.getItem("dibay:home-first-fold:v1") ?? "null")).toEqual({
      guest: { at: 1, shape: { member: false, myKinds: [] } },
    });
    expect(localStorage.getItem("dibay:mypage-first-fold:v2")).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain("11111111-2222");
  });

  it("저장 키 이름이 각 기억 모듈의 실제 키와 같다 (구조 확인)", async () => {
    const { readFileSync } = await import("node:fs");
    const pairs: [string, string][] = [
      ["lib/hub/hub-public-config.client.ts", "dibay:hub-public-config:v1"],
      ["lib/home/home-first-fold-memory.ts", "dibay:home-first-fold:v1"],
      ["lib/mypage/mypage-first-fold-memory.ts", "dibay:mypage-first-fold:v2"],
      ["lib/stores/stores-home-first-fold-memory.ts", "dibay:stores-home-board-height:v2"],
      ["lib/lounge/lounge-first-fold-memory.ts", "lounge_event_hero_slot_v1"],
      ["lib/lounge/lounge-first-fold-memory.ts", "lounge_market_topic_row_v1"],
      ["lib/stores/stores-home-first-fold-memory.ts", "samarket:stores-home-hero-count:v1"],
      ["lib/home/account-shape-memory-keys.ts", "dibay:home-first-fold:v1"],
      ["lib/home/account-shape-memory-keys.ts", "dibay:mypage-first-fold:v2"],
    ];
    for (const [file, key] of pairs) expect(readFileSync(file, "utf8")).toContain(`"${key}"`);
  });

  it("실제 화면이 고친 값은 저장된다 · 같으면 쓰지 않는다", () => {
    patchHubPublicConfig({ deliveryLaunchMode: "open" });
    expect(readHubPublicConfig()?.deliveryLaunchMode).toBe("open");
    const raw = localStorage.getItem("dibay:hub-public-config:v1");
    patchHubPublicConfig({ deliveryLaunchMode: "open" });
    expect(localStorage.getItem("dibay:hub-public-config:v1")).toBe(raw);
  });

  it("형식이 틀린 값은 버린다", () => {
    expect(parseHubPublicConfig(null)).toBeNull();
    expect(parseHubPublicConfig({ at: "x" })).toBeNull();
    expect(parseHubPublicConfig({ at: 1, deliveryLaunchMode: "weird" })?.deliveryLaunchMode).toBeNull();
  });
});

describe("손님 판정·화면 구간 쿠키 (§7-2-5·§7-2-10)", () => {
  it("로그인 쿠키 이름(값 있음)만 회원 모양 — 코드 확인 쿠키·빈 값은 손님", () => {
    expect(hasLoginCookieInDocument("a=1; sb-ref-auth-token=xyz")).toBe(true);
    expect(hasLoginCookieInDocument("sb-ref-auth-token.0=abc")).toBe(true);
    expect(hasLoginCookieInDocument("sb-ref-auth-token-code-verifier=abc")).toBe(false);
    expect(hasLoginCookieInDocument("sb-ref-auth-token=")).toBe(false);
    expect(hasLoginCookieInDocument("")).toBe(false);
  });

  it("화면 구간 = 768 기준 split/single, 쿠키 값은 두 가지만", () => {
    expect(viewportClassForWidth(767)).toBe("single");
    expect(viewportClassForWidth(768)).toBe("split");
    expect(parseViewportClass("split")).toBe("split");
    expect(parseViewportClass("x")).toBeNull();
    expect(readViewportClassCookie("a=1; dibay_vp=split")).toBe("split");
    expect(readViewportClassCookie("a=1")).toBeNull();
  });

  it("기억 높이 폭 구간 <600·600–767·768–1023·≥1024", () => {
    expect([599, 600, 767, 768, 1023, 1024].map(widthBandForPx)).toEqual(["s", "m", "m", "t", "t", "w"]);
  });
});
