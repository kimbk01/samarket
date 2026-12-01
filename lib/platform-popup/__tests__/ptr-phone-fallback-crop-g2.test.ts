/**
 * 광고 설계 v4 §3-7 후속 (G2) — 휴대폰 띠 없이 태블릿 8:1 띠만 있을 때 휴대폰 화면 자르기.
 * 예전: 가운데 자르기(390px → 띠 0.27~0.73) 라 태블릿 문구 안전영역(0.16~0.40)의 약 46% 가 잘렸다.
 * 지금: 보이는 창을 안전영역 시작 바로 앞(8px)에 맞춘다 — 앱(`DibayPtrRevealBand`)·어드민 미리보기·업로드 안내가 같은 함수.
 */
import { describe, expect, it } from "vitest";
import {
  computePtrBandLayout,
  pickPtrBandForDevice,
  ptrBandAppZonesPx,
  PTR_BAND_PHONE_FALLBACK_LEAD_PX,
  PTR_BAND_RENDER_HEIGHT_PX,
  PTR_BAND_SPECS,
  resolvePtrBandVariantForViewport,
} from "@/lib/platform-popup/ptr-reveal-contract";
import { ptrSingleImagePreviews, ptrStripUploadGuide } from "@/components/ads/creative-upload/single-image-safe-band-model";

const SAFE = PTR_BAND_SPECS.tablet.safeZones[0];

function fallbackLayout(width: number) {
  const picked = pickPtrBandForDevice({ default: null, tablet: "T" }, resolvePtrBandVariantForViewport(width));
  expect(picked).toMatchObject({ layoutVariant: "tablet", phoneFallback: true });
  return computePtrBandLayout({
    variant: picked!.layoutVariant,
    frameWidthPx: width,
    slotHeightPx: PTR_BAND_RENDER_HEIGHT_PX,
    phoneFallback: picked!.phoneFallback,
  });
}

describe("휴대폰에서 태블릿 띠 대신 그리기 — 문구 안전영역 전부 보임", () => {
  for (const w of [360, 390, 430]) {
    it(`${w}px: 안전영역(0.16~0.40)이 보이는 창 안 · 창은 띠 안`, () => {
      const l = fallbackLayout(w);
      expect(l.visible.x0).toBeLessThanOrEqual(SAFE.x0);
      expect(l.visible.x1).toBeGreaterThanOrEqual(SAFE.x1);
      expect(l.visible.x0).toBeGreaterThanOrEqual(0);
      expect(l.visible.x1).toBeLessThanOrEqual(1);
      // 화면 폭 = 보이는 창 폭 (빈 곳 없음)
      expect((l.visible.x1 - l.visible.x0) * l.imageWidthPx).toBeCloseTo(w, 5);
      // 안전영역 왼쪽 끝이 화면 왼쪽에서 8px
      expect(l.offsetLeftPx + SAFE.x0 * l.imageWidthPx).toBeCloseTo(PTR_BAND_PHONE_FALLBACK_LEAD_PX, 5);
      expect(l.sideFillPx).toBe(0);
    });
  }

  it("예전 가운데 자르기면 390px 에서 안전영역이 잘렸다 (실패 재현)", () => {
    const centered = computePtrBandLayout({ variant: "tablet", frameWidthPx: 390, slotHeightPx: PTR_BAND_RENDER_HEIGHT_PX });
    expect(centered.visible.x0).toBeGreaterThan(SAFE.x0);
    const cutShare = (centered.visible.x0 - SAFE.x0) / (SAFE.x1 - SAFE.x0);
    expect(cutShare).toBeGreaterThan(0.4);
  });

  it("휴대폰 띠가 있거나 태블릿 폭이면 배치는 예전 그대로", () => {
    const tablet = computePtrBandLayout({ variant: "tablet", frameWidthPx: 601, slotHeightPx: 106 });
    const tabletFlag = computePtrBandLayout({ variant: "tablet", frameWidthPx: 601, slotHeightPx: 106, phoneFallback: false });
    expect(tabletFlag).toEqual(tablet);
    expect(tablet.visible.x0).toBeCloseTo(1 - tablet.visible.x1, 10);
    const phone = computePtrBandLayout({ variant: "default", frameWidthPx: 384, slotHeightPx: 106, phoneFallback: true });
    expect(phone).toEqual(computePtrBandLayout({ variant: "default", frameWidthPx: 384, slotHeightPx: 106 }));
    // 띠보다 넓은 화면(848 초과)은 양옆 채움 — 옮기지 않음
    const wide = computePtrBandLayout({ variant: "tablet", frameWidthPx: 900, slotHeightPx: 106, phoneFallback: true });
    expect(wide.sideFillPx).toBeGreaterThan(0);
    expect(wide.visible).toMatchObject({ x0: 0, x1: 1 });
  });

  it("「광고」 표기·로고·버튼 자리는 화면 안(휴대폰 띠와 같은 위치) — 오른쪽으로 밀려나지 않음", () => {
    for (const w of [360, 390, 430]) {
      const zones = ptrBandAppZonesPx({ variant: "tablet", frameWidthPx: w, slotHeightPx: 106, phoneFallback: true });
      const phoneZones = ptrBandAppZonesPx({ variant: "default", frameWidthPx: w, slotHeightPx: 106 });
      expect(zones.chrome).toEqual(phoneZones.chrome);
      expect(zones.chrome!.leftPx).toBeGreaterThanOrEqual(0);
      expect(zones.chrome!.leftPx + zones.chrome!.widthPx).toBeLessThanOrEqual(w);
      expect(zones.chrome!.widthPx).toBeGreaterThan(60);
    }
  });

  it("업로드 안내 · 미리보기도 같은 자르기 — 글씨 자리가 휴대폰에 보이는 곳 안", () => {
    const g = ptrStripUploadGuide();
    expect(g.phoneWindow.left).toBeLessThanOrEqual(g.textZone.left);
    expect(g.phoneWindow.left + g.phoneWindow.width).toBeGreaterThanOrEqual(g.textZone.left + g.textZone.width);
    const phone = ptrSingleImagePreviews({ mainUrl: "T", wideUrl: null }).find((p) => p.id === "phone")!;
    expect(phone.phoneFallback).toBe(true);
    expect(phone.layout.visible.x0).toBeLessThanOrEqual(SAFE.x0);
    expect(phone.layout.visible.x1).toBeGreaterThanOrEqual(SAFE.x1);
  });
});
