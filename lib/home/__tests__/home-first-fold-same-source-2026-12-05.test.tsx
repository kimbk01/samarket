// @vitest-environment jsdom
/**
 * HOME 첫 화면 자리 = 실제 홈과 같은 출처 (남은 위험 설계 판 2 §2-E-1·E-3·E-5·§7-2-5 · Owner 승인 2026-12-05).
 * - 칸 켬/끔·서비스 칸 수·주소 알약: 공개 설정 묶음의 홈 구성(DB)으로 실제 홈과 같은 함수 → 기기 기억이 낡아도 같은 값.
 * - 「내 진행 중」: 회원이면 받기 전·0건·n건 모두 칸이 있다(0건 = 「없음」 한 줄).
 * - 환율·날씨 칸·내 진행 중 줄 칸: 고정 높이 CSS (jsdom 은 높이를 계산하지 않음 → CSS 규칙은 「구조 확인」).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

import { HomeHubFirstFold, resolveHomeHubFirstFoldPresence } from "@/components/home-hub/HomeHubFirstFold";
import { HomeMyActivity } from "@/components/home-hub/HomeMyActivity";
import { HomeInfoStripPending } from "@/components/home-hub/HomeFirstFoldParts";
import { resolveHomeFirstFoldPresence } from "@/lib/home/home-first-fold-shape";
import { resolveHomeTopAreas } from "@/lib/home/home-top-areas";
import { cloneHomeLayout, DEFAULT_HOME_LAYOUT, type HomeLayoutConfig } from "@/lib/home/home-layout-contract";
import { __resetHubPublicConfigForTest } from "@/lib/hub/hub-public-config.client";
import { safeTranslate } from "@/lib/i18n/safe-translate";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HUB_KEY = "dibay:hub-public-config:v1";
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};

function layout(mut: (c: HomeLayoutConfig) => void = () => undefined): HomeLayoutConfig {
  const c = cloneHomeLayout(DEFAULT_HOME_LAYOUT);
  mut(c);
  return c;
}
const sectionOff = (c: HomeLayoutConfig, key: string) => {
  for (const s of c.sections) if (s.key === key) s.visible = false;
};

/** 낡은 기기 기억 — 모든 칸 켬 · 8칸 (어드민이 그 뒤 바꾼 상황) */
const STALE_MEMORY = {
  banner: true, services: true, telring: true, info: true, my: true, myKinds: [] as never[],
  address: true, member: true, tiles: 8,
};

const LAYOUTS: Record<string, HomeLayoutConfig> = {
  default: layout(),
  noTelring: layout((c) => sectionOff(c, "telring")),
  noServicesNoInfo: layout((c) => {
    sectionOff(c, "services");
    sectionOff(c, "infoStrip");
  }),
  threeServices: layout((c) => {
    c.services.forEach((s, i) => (s.visible = i < 3));
  }),
  noAddressNoMy: layout((c) => {
    c.header.showAddress = false;
    sectionOff(c, "myActivity");
  }),
  memberOnlyBanners: layout((c) => {
    c.banners.forEach((b) => (b.audience = "member"));
  }),
};

describe("first-fold presence = real home presence (same function, memory ignored when config known)", () => {
  for (const [name, cfg] of Object.entries(LAYOUTS)) {
    for (const member of [true, false]) {
      it(`${name} · ${member ? "member" : "guest"}`, () => {
        const real = resolveHomeFirstFoldPresence(cfg, member);
        const ph = resolveHomeHubFirstFoldPresence({ source: "db", config: cfg }, STALE_MEMORY, member);
        expect(ph).toEqual(real);
        expect(resolveHomeTopAreas(ph)).toEqual(resolveHomeTopAreas(real));
      });
    }
  }
  it("guests never get the my-activity slot; members always do when the section is on", () => {
    expect(resolveHomeFirstFoldPresence(LAYOUTS.default!, false).my).toBe(false);
    expect(resolveHomeFirstFoldPresence(LAYOUTS.default!, true).my).toBe(true);
    expect(resolveHomeFirstFoldPresence(LAYOUTS.noAddressNoMy!, true).my).toBe(false);
  });
  it("error default (source=default) is 'unknown' → falls back to device memory", () => {
    const ph = resolveHomeHubFirstFoldPresence({ source: "default", config: LAYOUTS.noTelring! }, STALE_MEMORY, true);
    expect(ph.telring).toBe(true);
    expect(ph.tiles).toBe(8);
  });
  it("tablet two-row layout (ring | info + my) is the same for placeholder and real", () => {
    const real = resolveHomeFirstFoldPresence(LAYOUTS.default!, true);
    expect(resolveHomeTopAreas(real)?.areas).toBe('"banner svc" "rule rule" "ring info" "ring my"');
  });
});

describe("render", () => {
  let host: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn();
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    localStorage.clear();
    __resetHubPublicConfigForTest();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.cookie = "sb-test-auth-token=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    vi.unstubAllGlobals();
  });

  it("HomeHubFirstFold uses the stored hub config (not the stale memory): telring off · 3 services · member my slot", async () => {
    document.cookie = "sb-test-auth-token=x";
    const cfg = layout((c) => {
      sectionOff(c, "telring");
      c.services.forEach((s, i) => (s.visible = i < 3));
    });
    localStorage.setItem(
      HUB_KEY,
      JSON.stringify({ at: 1, home: { source: "db", revision: "r1", config: cfg }, deliveryLaunchMode: null, eventHero: null, login: null, philifeNeighborStrip: null })
    );
    localStorage.setItem("dibay:home-first-fold:v1", JSON.stringify({ guest: { at: 1, shape: STALE_MEMORY } }));
    await act(async () => root.render(<HomeHubFirstFold />));
    const real = resolveHomeFirstFoldPresence(cfg, true);
    expect(host.querySelector(".home-r3-cell--ring")).toBeNull();
    expect(host.querySelectorAll(".home-svc-tile")).toHaveLength(real.tiles);
    expect(host.querySelector(".home-r3-cell--my [data-home-my-pending]")).not.toBeNull();
    const top = host.querySelector<HTMLElement>(".home-r3-top")!;
    expect(top.style.getPropertyValue("--home-areas")).toBe(resolveHomeTopAreas(real)!.areas);
    /** 회원 머리줄 = 종 자리 · 로그인 버튼 없음 */
    expect(host.querySelector("[data-home-bell-pending]")).not.toBeNull();
    expect(host.querySelector(".home-r3-login")).toBeNull();
  });

  it("HomeHubFirstFold guest (no login cookie): no my slot, sign-in button", async () => {
    await act(async () => root.render(<HomeHubFirstFold />));
    expect(host.querySelector(".home-r3-cell--my")).toBeNull();
    expect(host.querySelector(".home-r3-login")).not.toBeNull();
  });

  it("HomeMyActivity: pending row before data, then one empty line when nothing is in progress (slot never disappears)", async () => {
    let resolve: (v: unknown) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise((r) => (resolve = r)));
    await act(async () => root.render(<HomeMyActivity refreshSeq={0} />));
    expect(host.querySelector("[data-home-my-pending] .home-my-list li")).not.toBeNull();
    expect(host.querySelectorAll(".home-my-list li")).toHaveLength(1);
    resolve({ ok: true, json: async () => ({ ok: true, trade: null, order: null }) });
    await flush();
    const empty = host.querySelector("[data-home-my-activity] [data-home-my-empty]");
    expect(empty).not.toBeNull();
    expect([safeTranslate("ko", "home_my_activity_empty"), safeTranslate("en", "home_my_activity_empty")]).toContain(
      empty!.textContent
    );
    expect(host.querySelectorAll(".home-my-list li")).toHaveLength(1);
  });

  it("HomeMyActivity: fetch failure also keeps the slot with the empty line", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    await act(async () => root.render(<HomeMyActivity refreshSeq={0} />));
    await flush();
    expect(host.querySelector("[data-home-my-empty]")).not.toBeNull();
  });

  it("HomeMyActivity: rows replace the empty line inside the same list", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, trade: { count: 2, title: "x", href: "/t" }, order: null }),
    });
    await act(async () => root.render(<HomeMyActivity refreshSeq={0} reserveKinds={["trade"]} />));
    await flush();
    expect(host.querySelector("[data-home-my-empty]")).toBeNull();
    expect(host.querySelectorAll(".home-my-list li")).toHaveLength(1);
    expect(host.querySelector('[data-home-my-row="trade"]')).not.toBeNull();
  });

  it("info strip placeholder uses the same cell classes as the real strip", async () => {
    await act(async () => root.render(<HomeInfoStripPending />));
    expect(host.querySelector(".home-info .home-info-cell.home-info-rate")).not.toBeNull();
    expect(host.querySelector(".home-info .home-info-cell.home-info-weather")).not.toBeNull();
  });
});

describe("i18n — empty line in both languages", () => {
  it("ko·en keys exist and are short", () => {
    const ko = safeTranslate("ko", "home_my_activity_empty");
    const en = safeTranslate("en", "home_my_activity_empty");
    expect(ko).toBe("진행 중인 거래·주문이 없어요");
    expect(en).toBe("No active trades or orders");
  });
});

/** 구조 확인 — jsdom 은 높이를 계산하지 않는다. 실제 높이 대조는 로컬 Playwright(설계 H) 몫 */
describe("구조 확인: fixed-height CSS (info cells · my-activity list)", () => {
  const css = readFileSync(join(process.cwd(), "app/home-hub.css"), "utf8");
  const ruleAt = (sel: string, from = 0) => {
    const i = css.indexOf(`${sel} {`, from);
    expect(i).toBeGreaterThanOrEqual(0);
    return { body: css.slice(i, css.indexOf("}", i)), at: i };
  };
  const tabletAt = css.indexOf("@container homer3 (min-width: 600px) {\n  .home-info {");
  it("phone .home-info-cell = height 54px, overflow hidden, no min-height", () => {
    const { body } = ruleAt(".home-info-cell");
    expect(body).toMatch(/\n\s*height:\s*54px/);
    expect(body).toMatch(/overflow:\s*hidden/);
    expect(body).not.toMatch(/min-height/);
  });
  it("tablet .home-info-cell = height 104px (all states)", () => {
    expect(tabletAt).toBeGreaterThan(0);
    expect(ruleAt("  .home-info-cell", tabletAt).body).toMatch(/height:\s*104px/);
  });
  it("my-activity list fixed: phone 44px · tablet 117px (2 rows)", () => {
    expect(ruleAt(".home-my-list").body).toMatch(/height:\s*44px/);
    const tabletMy = css.indexOf("@container homer3 (min-width: 600px) {\n  .home-my {");
    expect(ruleAt("  .home-my-list", tabletMy).body).toMatch(/height:\s*117px/);
  });
});
