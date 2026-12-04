import { describe, expect, it } from "vitest";
import { DEFAULT_HOME_LAYOUT, normalizeHomeLayout, validateHomeLayoutPayload } from "@/lib/home/home-layout-contract";
import {
  cloneHomeV2Hero,
  defaultHomeV2Hero,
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
  });
  it("v2 값이 없거나 깨져도 기본 꾸미기로 채운다", () => {
    expect(normalizeHomeV2Hero(null)).toEqual(defaultHomeV2Hero());
    const n = normalizeHomeV2Hero({ activePreset: "xx", presets: { base: { backgroundMotion: "rain", iconMotion: "pulse" } } });
    expect(n.activePreset).toBe("base");
    expect(n.presets.base.backgroundMotion).toBe("icons");
    expect(n.presets.base.iconMotion).toBe("pulse");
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
