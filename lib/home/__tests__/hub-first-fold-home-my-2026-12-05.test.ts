/**
 * 홈·내정보 첫 화면 대기 그림 (전체 감사 H1~H9·C7·M1~M5 · Owner 「승인, 구현」 2026-12-05)
 * — 기억 모양 해석, 반복 애니메이션 없음, 대기 그림이 실제 클래스 틀 안에 있는지.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultHomeFirstFoldShape, parseHomeFirstFoldShape } from "@/lib/home/home-first-fold-memory";
import {
  parseMypageFirstFoldShape,
  requiredRowsToShape,
} from "@/lib/mypage/mypage-first-fold-memory";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("home first-fold memory", () => {
  it("parses a stored shape and drops my-activity when no kinds", () => {
    const s = parseHomeFirstFoldShape({
      banner: true, services: true, telring: false, info: true, my: true, myKinds: [],
      address: true, member: true, tiles: 6,
    });
    expect(s?.my).toBe(false);
    expect(s?.telring).toBe(false);
    expect(s?.tiles).toBe(6);
  });
  it("rejects broken values (tiles out of range, missing field)", () => {
    expect(parseHomeFirstFoldShape({ banner: true })).toBeNull();
    expect(
      parseHomeFirstFoldShape({
        banner: true, services: true, telring: true, info: true, my: false, myKinds: [],
        address: true, member: true, tiles: 99,
      }),
    ).toBeNull();
  });
  it("default shape = all sections on, 8 tiles, no my-activity", () => {
    expect(defaultHomeFirstFoldShape(false)).toMatchObject({ banner: true, services: true, telring: true, info: true, my: false, tiles: 8, member: false });
  });
});

describe("mypage first-fold memory", () => {
  it("parses and rejects", () => {
    expect(parseMypageFirstFoldShape({ handle: false, required: null, cmsBannerPx: 96, guestLoginPx: 0 })).toEqual({
      handle: false, required: null, cmsBannerPx: 96, guestLoginPx: 0,
    });
    expect(parseMypageFirstFoldShape({ handle: true, required: [], cmsBannerPx: 0, guestLoginPx: 0 })).toBeNull();
  });
  it("required rows → shape (complete rows have no full-width button)", () => {
    const rows = [
      { tone: "complete", ctaKey: "x" },
      { tone: "missing", ctaKey: "y" },
      { tone: "action", ctaKey: null },
    ] as never;
    expect(requiredRowsToShape(rows, [68, 120.4, 68])).toEqual([
      { tone: "complete", cta: false, px: 68 },
      { tone: "missing", cta: true, px: 120 },
      { tone: "action", cta: false, px: 68 },
    ]);
    expect(requiredRowsToShape(rows, [68, 10, 68])).toBeNull();
  });
});

describe("no repeating animation on hub first screen (home)", () => {
  const css = read("app/home-hub.css");
  const rule = (sel: string) => {
    const i = css.indexOf(`${sel} {`);
    expect(i).toBeGreaterThanOrEqual(0);
    return css.slice(i, css.indexOf("}", i));
  };
  it(".home-skel / .home-ph have no animation", () => {
    expect(rule(".home-skel")).not.toMatch(/animation/);
    expect(rule(".home-ph")).not.toMatch(/animation/);
  });
  it("telRING empty state is 3 rows tall (156px)", () => {
    expect(rule(".home-tel-empty")).toMatch(/min-height:\s*156px/);
  });
  it("banner pending uses a class, not `invisible`", () => {
    const banner = read("components/home-hub/HomeBanner.tsx");
    expect(banner).toContain("home-hero--pending");
    expect(banner).not.toMatch(/["'\s]invisible["'\s]/);
  });
});

describe("placeholders live inside the real containers", () => {
  it("home placeholder = .home-r3 + header + .home-r3-wrap > .home-r3-top", () => {
    const src = read("components/home-hub/HomeHubFirstFold.tsx");
    expect(src).toContain("home-r3 home-r3--ph");
    expect(src).toContain("home-r3-wrap");
    expect(src).toContain("home-r3-top");
    expect(src).not.toMatch(/className=[^\n]*animate-pulse/);
  });
  it("mypage placeholder uses the real body + wide flow classes and no pulse", () => {
    const src = read("components/mypage/MypageHubFirstFold.tsx");
    expect(src).toContain("MYPAGE_HOME_BODY_CLASS");
    expect(src).toContain("MYPAGE_HOME_WIDE_FLOW_CLASS");
    expect(src).toContain("MypageRequiredInfoPendingCard");
    for (const f of [
      "components/mypage/MypageHubFirstFold.tsx",
      "components/mypage/home/MypageHomePendingParts.tsx",
      "components/mypage/home/MypageRequiredInfoSummary.tsx",
      "components/mypage/home/MypageProfileSummary.tsx",
    ]) {
      expect(read(f)).not.toMatch(/className=[^\n]*animate-pulse/);
    }
  });
});
