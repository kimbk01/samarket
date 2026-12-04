/**
 * 홈·내정보 첫 화면 대기 그림 (전체 감사 H1~H9·C7·M1~M5 · Owner 「승인, 구현」 2026-12-05)
 * — 기억 모양 해석, 반복 애니메이션 없음, 대기 그림이 실제 클래스 틀 안에 있는지.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultHomeFirstFoldShape, parseHomeFirstFoldShape } from "@/lib/home/home-first-fold-memory";
import { cmsBannerPxForCondition, parseMypageFirstFoldShape } from "@/lib/mypage/mypage-first-fold-memory";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("home first-fold memory", () => {
  it("parses a stored shape — my = slot (member · section on) even with no kinds (판 2 §2-E-5)", () => {
    const s = parseHomeFirstFoldShape({
      banner: true, services: true, telring: false, info: true, my: true, myKinds: [],
      address: true, member: true, tiles: 6,
    });
    expect(s?.my).toBe(true);
    expect(s?.myKinds).toEqual([]);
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
  it("default shape = all sections on, 8 tiles, my-activity slot only for members", () => {
    expect(defaultHomeFirstFoldShape(false)).toMatchObject({ banner: true, services: true, telring: true, info: true, my: false, tiles: 8, member: false });
    expect(defaultHomeFirstFoldShape(true).my).toBe(true);
  });
});

describe("mypage first-fold memory (판 2: CMS 배너 높이만 · 조건 키별)", () => {
  it("parses and rejects", () => {
    expect(parseMypageFirstFoldShape({ cmsBannerPxByCondition: { "s|ko|16|3": 96 } })).toEqual({
      cmsBannerPxByCondition: { "s|ko|16|3": 96 },
    });
    expect(parseMypageFirstFoldShape({ cmsBannerPxByCondition: { "s|ko|16|3": -1 } })).toBeNull();
    // 예전 형식(아이디 줄·필수 정보 행·손님 카드 px)은 읽지 않는다
    expect(parseMypageFirstFoldShape({ handle: false, required: null, cmsBannerPx: 96, guestLoginPx: 0 })).toBeNull();
  });
  it("uses the remembered banner height only for the same condition", () => {
    const shape = { cmsBannerPxByCondition: { "s|ko|16|3": 96 } };
    expect(cmsBannerPxForCondition(shape, "s|ko|16|3")).toBe(96);
    expect(cmsBannerPxForCondition(shape, "s|en|16|3")).toBe(0);
    expect(cmsBannerPxForCondition(shape, "t|ko|16|2")).toBe(0);
    expect(cmsBannerPxForCondition(null, "s|ko|16|3")).toBe(0);
    expect(cmsBannerPxForCondition(shape, null)).toBe(0);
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

/** 구조 확인(소스 문자열) — 높이 주장은 `home-first-fold-same-source-2026-12-05.test.tsx` 의 렌더 시험이 맡는다 */
describe("구조 확인: placeholders live inside the real containers", () => {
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
