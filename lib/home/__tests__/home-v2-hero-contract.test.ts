import { describe, expect, it } from "vitest";
import { DEFAULT_HOME_LAYOUT, normalizeHomeLayout, validateHomeLayoutPayload } from "@/lib/home/home-layout-contract";
import {
  cloneHomeV2Hero,
  defaultHomeV2Hero,
  HOME_V2_BG_COLORS,
  HOME_V2_BG_MOTIONS,
  HOME_V2_HEADER_AUTO,
  homeDesignShowsV2,
  homeV2HeaderColor,
  homeV2HeaderInk,
  isoToPhtInput,
  phtInputToIso,
  normalizeHomeV2Hero,
  resolveHomeV2PresetId,
  splitHomeV2Highlight,
  validateHomeV2HeroPayload,
} from "@/lib/home/home-v2-hero-contract";

const safe = (u: string) => u.startsWith("/images/");

describe("홈 디자인 v1/v2", () => {
  it("저장값에 design 이 없으면 v1 (지금 홈 그대로)", () => {
    expect(DEFAULT_HOME_LAYOUT.design).toBe("v1");
    expect(normalizeHomeLayout({}).design).toBe("v1");
    expect(normalizeHomeLayout({ schemaVersion: 2, design: "v9" }).design).toBe("v1");
    expect(normalizeHomeLayout({ schemaVersion: 2, design: "v2" }).design).toBe("v2");
    expect(normalizeHomeLayout({ schemaVersion: 2, design: "v2_admin" }).design).toBe("v2_admin");
  });
  it("v2_admin 은 관리자에게만 v2, v2 는 모두, v1 은 아무에게도", () => {
    expect(homeDesignShowsV2("v2_admin", true)).toBe(true);
    expect(homeDesignShowsV2("v2_admin", false)).toBe(false);
    expect(homeDesignShowsV2("v2", false)).toBe(true);
    expect(homeDesignShowsV2("v1", true)).toBe(false);
  });
  it("v2 값이 없거나 깨져도 기본 꾸미기로 채운다", () => {
    expect(normalizeHomeV2Hero(null)).toEqual(defaultHomeV2Hero());
    const n = normalizeHomeV2Hero({ activePreset: "xx", presets: { base: { backgroundMotion: "storm", iconMotion: "pulse", motionAmount: "huge", headerColor: "red" } } });
    expect(n.activePreset).toBe("base");
    expect(n.presets.base.backgroundMotion).toBe("icons");
    expect(n.presets.base.iconMotion).toBe("pulse");
    expect(n.presets.base.motionAmount).toBe("mid");
    expect(n.presets.base.headerColor).toBe("");
  });
  it("배경 13가지(색 12 + 사진) · 움직임 13가지 · 양 · 머리줄 색을 저장값 그대로 읽는다", () => {
    expect(HOME_V2_BG_COLORS).toHaveLength(12);
    expect(HOME_V2_BG_MOTIONS).toHaveLength(13);
    const n = normalizeHomeV2Hero({
      presets: { base: { background: { kind: "color", color: "night" }, backgroundMotion: "fireworks", motionAmount: "high", headerColor: "#ffffff" } },
    });
    expect(n.presets.base.background).toEqual({ kind: "color", color: "night" });
    expect(n.presets.base.backgroundMotion).toBe("fireworks");
    expect(n.presets.base.motionAmount).toBe("high");
    expect(n.presets.base.headerColor).toBe("#FFFFFF");
  });
  it("사진 배경인데 주소가 없으면 색 배경으로 돌린다 · 올린 그림 팔기 탭도 같다", () => {
    const n = normalizeHomeV2Hero({ presets: { base: { background: { kind: "photo", url: "" }, sellTab: { image: "custom", imageUrl: "" } } } });
    expect(n.presets.base.background.kind).toBe("color");
    expect(n.presets.base.sellTab.image).toBe("none");
  });
  it("복사본은 원본과 따로 바뀐다", () => {
    const a = defaultHomeV2Hero();
    const b = cloneHomeV2Hero(a);
    b.presets.base.iconImages.trade = "/images/x.png";
    expect(a.presets.base.iconImages.trade).toBe("");
  });
});

describe("머리줄 색", () => {
  it("비우면 배경 맨 위 색(자동), 고르면 그 색", () => {
    const base = defaultHomeV2Hero().presets.base;
    expect(homeV2HeaderColor(base)).toBe(HOME_V2_HEADER_AUTO.green);
    expect(homeV2HeaderColor({ ...base, background: { kind: "color", color: "xmas" } })).toBe("#5E0A18");
    expect(homeV2HeaderColor({ ...base, background: { kind: "color", color: "white" } })).toBe("#0B421A");
    expect(homeV2HeaderColor({ ...base, background: { kind: "photo", url: "/images/a.jpg" } })).toBe("#1B1F24");
    expect(homeV2HeaderColor({ ...base, headerColor: "#123456" })).toBe("#123456");
  });
  it("밝은 머리줄은 검정 글자, 어두우면 흰 글자", () => {
    expect(homeV2HeaderInk("#FFFFFF")).toBe("dark");
    expect(homeV2HeaderInk("#0B421A")).toBe("light");
    expect(homeV2HeaderInk("oops")).toBe("light");
    // 대비 경계(L≈0.179) — 벚꽃 #C05A7B 는 흰 글자 대비 약 4.2 < 4.5 → 검정, 자동 머리줄 색 중 벚꽃만 검정
    expect(homeV2HeaderInk("#C05A7B")).toBe("dark");
    for (const k of Object.keys(HOME_V2_HEADER_AUTO) as (keyof typeof HOME_V2_HEADER_AUTO)[]) {
      if (k !== "blossom") expect(homeV2HeaderInk(HOME_V2_HEADER_AUTO[k])).toBe("light");
    }
  });
});

describe("저장 검사", () => {
  it("허용 밖 그림 주소·빈 사진·잘못된 기간은 오류 코드", () => {
    expect(validateHomeV2HeroPayload({ presets: { base: { personImageUrl: "https://evil.example/a.png" } } }, safe)).toBe("invalid_v2_image");
    expect(validateHomeV2HeroPayload({ presets: { base: { background: { kind: "photo", url: "" } } } }, safe)).toBe("v2_photo_required");
    expect(validateHomeV2HeroPayload({ presets: { xmas: { sellTab: { image: "custom" } } } }, safe)).toBe("v2_sell_image_required");
    expect(
      validateHomeV2HeroPayload({ schedule: [{ preset: "xmas", startsAt: "2026-12-26T00:00:00Z", endsAt: "2026-12-20T00:00:00Z" }] }, safe)
    ).toBe("invalid_v2_schedule");
    expect(validateHomeV2HeroPayload({ presets: { base: { personImageUrl: "/images/home-v2/hero-default.webp" } } }, safe)).toBeNull();
    expect(validateHomeV2HeroPayload(undefined, safe)).toBeNull();
    expect(validateHomeV2HeroPayload({ presets: { base: { headerColor: "blue" } } }, safe)).toBe("invalid_v2_header_color");
    expect(validateHomeV2HeroPayload({ presets: { base: { headerColor: "#0B421A" } } }, safe)).toBeNull();
  });
  it("홈 구성 저장 검사가 v2 값도 본다", () => {
    const body = { ...normalizeHomeLayout({}), v2Hero: { presets: { base: { personImageUrl: "javascript:alert(1)" } } } };
    expect(validateHomeLayoutPayload(body)).toEqual({ ok: false, error: "invalid_v2_image" });
  });
});

describe("기간 예약 (필리핀 시간)", () => {
  const hero = {
    ...defaultHomeV2Hero(),
    schedule: [{ id: "xmas", preset: "xmas" as const, startsAt: phtInputToIso("2026-12-20T00:00"), endsAt: phtInputToIso("2026-12-26T00:00") }],
  };
  it("시작 시각부터 끝 시각 전까지만 그 묶음, 밖이면 기본", () => {
    expect(resolveHomeV2PresetId(hero, Date.parse("2026-12-19T15:59:59Z"))).toBe("base");
    expect(resolveHomeV2PresetId(hero, Date.parse("2026-12-19T16:00:00Z"))).toBe("xmas");
    expect(resolveHomeV2PresetId(hero, Date.parse("2026-12-25T15:59:59Z"))).toBe("xmas");
    expect(resolveHomeV2PresetId(hero, Date.parse("2026-12-25T16:00:00Z"))).toBe("base");
  });
  it("어드민 달력 값은 필리핀 시간으로 적고 읽는다", () => {
    expect(phtInputToIso("2026-12-20T00:00")).toBe("2026-12-19T16:00:00.000Z");
    expect(isoToPhtInput("2026-12-19T16:00:00.000Z")).toBe("2026-12-20T00:00");
    expect(phtInputToIso("2026-12-20")).toBe("");
  });
});

describe("문구 강조", () => {
  it("{ } 안만 강조 조각", () => {
    expect(splitHomeV2Highlight("앱 하나로, 모든 정보가 {한곳에}")).toEqual([
      { text: "앱 하나로, 모든 정보가 ", hi: false },
      { text: "한곳에", hi: true },
    ]);
    expect(splitHomeV2Highlight("강조 없음")).toEqual([{ text: "강조 없음", hi: false }]);
  });
});
