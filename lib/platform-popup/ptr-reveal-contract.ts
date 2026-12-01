/**
 * PTR Reveal Banner SSOT — 당겨서 새로고침 슬롯 뒤에 드러나는 띠(band) 광고.
 *
 * 프레젠테이션: Platform Popup 비간섭 타입 `ptr_reveal` (승인·기간·우선순위·CTA·감사로그·이벤트 재사용).
 * 소재: creative_mode `ptr_band`, 변형 `default`(휴대폰 띠, 필수) · `tablet`(태블릿 띠, 선택) · `logo`(선택).
 *
 * 렌더 규칙 (슬롯 높이·기기 폭 — computePtrBandLayout 단일 권위; 앱·관리자 미리보기 공유)
 * - 슬롯 높이: 당김 0~106px, 새로고침 유지 58~106px(놓은 위치에 따라). **106 confirmed** (DIBAY_PTR_MAX_PX).
 * - 띠 렌더 박스 높이 = 슬롯 최대 106px, 세로 중앙 정렬 → 슬롯이 낮으면 위·아래가 대칭으로 가려짐.
 * - 휴대폰(폭 < 600): 4:1 띠를 폭에 맞춰 cover — 360~424px 은 좌우 일부 잘림, 424px 초과는 세로 소폭 확대.
 *   · Samsung SM-M156S 실측 CSS≈384 → image 424×106, L/R crop ≈4.7% each (layout 함수).
 * - 태블릿(폭 ≥ 600): 8:1 띠를 높이 106px 고정 — 848px 보다 좁으면 좌우 잘림, 넓으면 좌우는 슬롯 배경색.
 *   · Xiaomi 24076RP19G 실측 CSS≈601 → image 848×106, L/R crop ≈14.6% each (layout 함수).
 * - 소스 픽셀 **1280×320 (phone) / 2560×320 (tablet)** — 측정과 모순 없음 → confirmed (임의 변경 금지).
 * - 태블릿 띠가 없으면 태블릿 폭에서는 광고 미노출(휴대폰 띠 확대 금지 — 화질·세로 잘림).
 * - 광고 설계 v4 §3-7·§4 (Owner 「권장안대로 승인」 2026-12-01): **필수 = 태블릿 띠(8:1) + 로고**, 휴대폰 띠(4:1)는 선택.
 *   휴대폰 띠가 없으면 휴대폰 폭에서도 8:1 띠를 태블릿 배치(높이 106 고정)로 그리되, **가운데가 아니라 태블릿 띠의
 *   문구 안전영역(0.16~0.40) 시작 바로 앞에 맞춰** 잘라 쓴다 — 가운데 자르기(0.27~0.73)는 390px 에서 문구 약 46% 가 잘렸다.
 *   「광고」 표기·로고·버튼과 새로고침 표시 자리는 휴대폰 띠와 같은 화면 위치(`ptrBandAppZonesPx`).
 *   (`pickPtrBandForDevice` 단일 판정 — 앱·어드민 미리보기·조회 캐시 공용). 서버 그림 처리 없음.
 * - iPhone/iPad 런타임 대조: 이 세션 미연결 → NOT_PROVEN (USB만으로 PASS 금지).
 */

import { DIBAY_PTR_MAX_PX, DIBAY_PTR_THRESHOLD_PX } from "@/lib/ui/ptr/dibay-ptr-ssot";

export const PTR_REVEAL_PRESENTATION = "ptr_reveal" as const;
export const PTR_BAND_CREATIVE_MODE = "ptr_band" as const;

export const PTR_BAND_VARIANTS = ["default", "tablet", "logo"] as const;
export type PtrBandVariant = (typeof PTR_BAND_VARIANTS)[number];
export type PtrBandDeviceVariant = Exclude<PtrBandVariant, "logo">;

export function isPtrBandVariant(value: string): value is PtrBandVariant {
  return (PTR_BAND_VARIANTS as readonly string[]).includes(value);
}

export function normalizePtrBandVariant(value: string | null | undefined): PtrBandVariant {
  const v = String(value ?? "").trim().toLowerCase();
  return isPtrBandVariant(v) ? v : "default";
}

export type PtrBandZone = { x0: number; x1: number; y0: number; y1: number };

export type PtrBandSpec = {
  variant: PtrBandVariant;
  /** 서버 재인코딩 결과 표준 픽셀 */
  width: number;
  height: number;
  /** DB aspect 토큰 */
  aspectW: number;
  aspectH: number;
  /** 업로드 최소 원본 해상도 (이보다 작으면 거부 — 업스케일 흐림 방지) */
  minSourceWidth: number;
  minSourceHeight: number;
  labelKo: string;
  labelEn: string;
  /** 핵심 문구 안전영역(원본 비율 0~1) — 모든 대상 기기에서 보이고 앱 표시물이 덮지 않는 영역 */
  safeZones: readonly PtrBandZone[];
  /** 새로고침 상태(스피너·문구) 가 덮는 영역 — 핵심 콘텐츠 배치 금지 */
  statusZone: PtrBandZone | null;
  /** 앱 표시물(「광고」 표기·광고주 로고·CTA 버튼) 영역 — 소재는 배경만, 핵심 문구 배치 금지 */
  chromeZone: PtrBandZone | null;
};

/** 최소 유지 높이(58)/렌더 높이(106) — 새로고침 중 항상 보이는 세로 중앙 띠 */
const HOLD_Y0 = round3((1 - DIBAY_PTR_THRESHOLD_PX / DIBAY_PTR_MAX_PX) / 2);
const HOLD_Y1 = round3(1 - HOLD_Y0);

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export const PTR_BAND_SPECS: Record<PtrBandVariant, PtrBandSpec> = {
  default: {
    variant: "default",
    width: 1280,
    height: 320,
    aspectW: 4,
    aspectH: 1,
    minSourceWidth: 960,
    minSourceHeight: 240,
    labelKo: "휴대폰 띠",
    labelEn: "Phone band",
    // 360px 폭에서 좌우 각 7.5% 잘림 → 바깥 10% 비움 / 가운데 36% 상태 표시 / 오른쪽은 광고 표기·로고·CTA
    safeZones: [{ x0: 0.1, x1: 0.32, y0: HOLD_Y0, y1: HOLD_Y1 }],
    statusZone: { x0: 0.32, x1: 0.68, y0: HOLD_Y0, y1: HOLD_Y1 },
    chromeZone: { x0: 0.68, x1: 0.9, y0: HOLD_Y0, y1: HOLD_Y1 },
  },
  tablet: {
    variant: "tablet",
    width: 2560,
    height: 320,
    aspectW: 8,
    aspectH: 1,
    minSourceWidth: 1920,
    minSourceHeight: 240,
    labelKo: "태블릿 띠",
    labelEn: "Tablet band",
    // 600px 폭에서 좌우 각 14.6% 잘림 → 바깥 16% 비움 / 오른쪽은 광고 표기·로고·CTA
    safeZones: [{ x0: 0.16, x1: 0.4, y0: HOLD_Y0, y1: HOLD_Y1 }],
    statusZone: { x0: 0.4, x1: 0.6, y0: HOLD_Y0, y1: HOLD_Y1 },
    chromeZone: { x0: 0.6, x1: 0.84, y0: HOLD_Y0, y1: HOLD_Y1 },
  },
  logo: {
    variant: "logo",
    width: 256,
    height: 256,
    aspectW: 1,
    aspectH: 1,
    minSourceWidth: 96,
    minSourceHeight: 96,
    labelKo: "로고",
    labelEn: "Logo",
    safeZones: [{ x0: 0.1, x1: 0.9, y0: 0.1, y1: 0.9 }],
    statusZone: null,
    chromeZone: null,
  },
};

/**
 * 기기 구분 — 이 폭 이상이면 태블릿 띠.
 * **600 confirmed** (Xiaomi 실측 CSS≈601 → tablet; Samsung 384 → phone). Android 7" 세로 600dp 기준과 일치.
 */
export const PTR_BAND_TABLET_MIN_VIEWPORT_PX = 600;

/**
 * 「광고」 표기·로고가 들어가는 최소 슬롯 높이 — 광고 감사 PT-05 (2026-11-26):
 * 이보다 낮으면 띠 그림도 그리지 않는다(예전: 2px 부터 그림만 보이고 「광고」 표기는 24px 부터 — 마스터 SSOT §3 「광고」 표기 위반).
 * 띠(`DibayPtrRevealBand`)·슬롯(`DibayPtrSlot`)·어드민 미리보기가 같은 값.
 */
export const PTR_BAND_CHROME_MIN_PX = 24;

export function resolvePtrBandVariantForViewport(viewportWidth: number): PtrBandDeviceVariant {
  return viewportWidth >= PTR_BAND_TABLET_MIN_VIEWPORT_PX ? "tablet" : "default";
}

/** v4 §3-7: 등록 필수 변형 — 태블릿 띠 + 로고 (휴대폰 띠는 선택) */
export const PTR_BAND_REQUIRED_VARIANTS: readonly PtrBandVariant[] = ["tablet", "logo"];
export const PTR_BAND_OPTIONAL_VARIANTS: readonly PtrBandVariant[] = ["default"];

/** 올라와 있는 변형 목록 → 빠진 필수 변형 (빈 배열 = 등록 완료) */
export function ptrBandMissingRequiredVariants(present: Iterable<string | null | undefined>): PtrBandVariant[] {
  const have = new Set<string>();
  for (const v of present) if (v != null) have.add(normalizePtrBandVariant(v));
  return PTR_BAND_REQUIRED_VARIANTS.filter((v) => !have.has(v));
}

/**
 * 노출 자격 판정용 대표 띠 — 휴대폰 띠가 있으면 그것(옛 소재 그대로), 없으면 태블릿 띠.
 * 둘 다 없으면 null(노출 안 함).
 */
export function ptrBandRepresentativeVariant(
  present: Iterable<string | null | undefined>
): PtrBandDeviceVariant | null {
  const have = new Set<string>();
  for (const v of present) if (v != null) have.add(normalizePtrBandVariant(v));
  if (have.has("default")) return "default";
  if (have.has("tablet")) return "tablet";
  return null;
}

/**
 * 기기 → 그릴 띠·배치 (v4 §3-7 단일 판정).
 * - 태블릿 폭: 태블릿 띠만 (없으면 null — 휴대폰 띠 확대 금지, 기존 그대로)
 * - 휴대폰 폭: 휴대폰 띠, 없으면 태블릿 띠를 태블릿 배치로(문구 안전영역 앞에 맞춰 잘림) — `phoneFallback: true`
 *   배치는 `computePtrBandLayout({ …, phoneFallback: true })` 로 그린다.
 */
export function pickPtrBandForDevice<T>(
  bands: { default?: T | null; tablet?: T | null } | null | undefined,
  deviceVariant: PtrBandDeviceVariant
): { band: T; layoutVariant: PtrBandDeviceVariant; phoneFallback: boolean } | null {
  if (!bands) return null;
  if (deviceVariant === "tablet") {
    return bands.tablet ? { band: bands.tablet, layoutVariant: "tablet", phoneFallback: false } : null;
  }
  if (bands.default) return { band: bands.default, layoutVariant: "default", phoneFallback: false };
  if (bands.tablet) return { band: bands.tablet, layoutVariant: "tablet", phoneFallback: true };
  return null;
}

/** 띠 렌더 박스 높이 (= 슬롯 최대) */
export const PTR_BAND_RENDER_HEIGHT_PX = DIBAY_PTR_MAX_PX;

/** 소스 업로드 최대(재인코딩 전) — 팝업 소재와 동일 */
export const PTR_BAND_SOURCE_MAX_BYTES = 8 * 1024 * 1024;
export const PTR_BAND_ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"] as const;

export const PTR_BAND_RATIO_TOLERANCE = 0.01;

/** DB 토큰이 ptr_band 변형 중 하나와 일치 */
export function isPtrBandAspectTokenKnown(aspectW: number, aspectH: number): boolean {
  return PTR_BAND_VARIANTS.some(
    (v) => PTR_BAND_SPECS[v].aspectW === aspectW && PTR_BAND_SPECS[v].aspectH === aspectH
  );
}

export function isPtrBandAspectValidForVariant(
  aspectW: number,
  aspectH: number,
  variant: string | null | undefined
): boolean {
  const spec = PTR_BAND_SPECS[normalizePtrBandVariant(variant)];
  return aspectW === spec.aspectW && aspectH === spec.aspectH;
}

export function isPtrBandPixelRatioOk(width: number, height: number, variant: PtrBandVariant): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  const spec = PTR_BAND_SPECS[variant];
  const target = spec.aspectW / spec.aspectH;
  return Math.abs(width / height - target) <= PTR_BAND_RATIO_TOLERANCE * target;
}

export type PtrBandSourceCheck =
  | { ok: true; ratioOk: boolean }
  | { ok: false; error: "type_invalid" | "too_large" | "too_small" };

/** 업로드 전 검증 (클라이언트·서버 공용) — 비율 불일치는 가운데 자르기 확인 대상(ok:true, ratioOk:false) */
export function checkPtrBandSource(input: {
  variant: PtrBandVariant;
  mime: string;
  bytes: number;
  width: number;
  height: number;
}): PtrBandSourceCheck {
  if (!(PTR_BAND_ALLOWED_MIME as readonly string[]).includes(input.mime)) {
    return { ok: false, error: "type_invalid" };
  }
  if (input.bytes > PTR_BAND_SOURCE_MAX_BYTES) return { ok: false, error: "too_large" };
  const spec = PTR_BAND_SPECS[input.variant];
  const crop = centerCropBoxToPtrBand(input.width, input.height, input.variant);
  if (crop.width < spec.minSourceWidth || crop.height < spec.minSourceHeight) {
    return { ok: false, error: "too_small" };
  }
  return { ok: true, ratioOk: isPtrBandPixelRatioOk(input.width, input.height, input.variant) };
}

export function centerCropBoxToPtrBand(
  width: number,
  height: number,
  variant: PtrBandVariant
): { left: number; top: number; width: number; height: number } {
  const spec = PTR_BAND_SPECS[variant];
  const target = spec.aspectW / spec.aspectH;
  const current = width / height;
  if (current > target) {
    const cropW = Math.round(height * target);
    return { left: Math.floor((width - cropW) / 2), top: 0, width: cropW, height };
  }
  const cropH = Math.round(width / target);
  return { left: 0, top: Math.floor((height - cropH) / 2), width, height: cropH };
}

export type PtrBandLayout = {
  /** 렌더된 띠 이미지 크기(px) */
  imageWidthPx: number;
  imageHeightPx: number;
  /** 슬롯 기준 이미지 좌상단 오프셋(px) — 음수면 잘림 */
  offsetLeftPx: number;
  offsetTopPx: number;
  /** 원본 기준 보이는 영역(0~1) */
  visible: PtrBandZone;
  /** 좌우 배경색 채움(px, 한쪽) */
  sideFillPx: number;
};

/** 휴대폰에서 태블릿 띠를 대신 그릴 때 문구 안전영역 왼쪽에 남기는 여백(px) */
export const PTR_BAND_PHONE_FALLBACK_LEAD_PX = 8;

/**
 * 프레임 폭·슬롯 높이에서 띠의 실제 배치 — 앱 런타임과 관리자 미리보기가 같은 함수를 쓴다.
 * `phoneFallback` (휴대폰 폭 + 태블릿 띠): 보이는 창을 왼쪽으로 옮겨 태블릿 문구 안전영역이 처음부터 끝까지 보이게 한다
 * (창 시작 = 안전영역 시작 − 8px, 띠 안으로 제한). 띠가 화면보다 좁으면 기존 가운데 배치 그대로.
 */
export function computePtrBandLayout(input: {
  variant: PtrBandDeviceVariant;
  frameWidthPx: number;
  slotHeightPx: number;
  phoneFallback?: boolean;
}): PtrBandLayout {
  const spec = PTR_BAND_SPECS[input.variant];
  const ratio = spec.aspectW / spec.aspectH;
  const boxH = PTR_BAND_RENDER_HEIGHT_PX;
  let imageHeight = boxH;
  let imageWidth = boxH * ratio;
  if (input.variant === "default" && imageWidth < input.frameWidthPx) {
    // 휴대폰 cover — 폭 우선
    imageWidth = input.frameWidthPx;
    imageHeight = imageWidth / ratio;
  }
  const slotH = Math.max(0, Math.min(boxH, input.slotHeightPx));
  let offsetLeft = (input.frameWidthPx - imageWidth) / 2;
  if (input.phoneFallback && input.variant === "tablet" && imageWidth > input.frameWidthPx) {
    const safeX0 = Math.min(...spec.safeZones.map((z) => z.x0));
    const maxShift = imageWidth - input.frameWidthPx;
    const shift = Math.max(0, Math.min(maxShift, safeX0 * imageWidth - PTR_BAND_PHONE_FALLBACK_LEAD_PX));
    offsetLeft = -shift;
  }
  const offsetTop = (slotH - imageHeight) / 2;
  const visX0 = Math.max(0, -offsetLeft) / imageWidth;
  const visX1 = Math.min(imageWidth, input.frameWidthPx - offsetLeft) / imageWidth;
  const visY0 = Math.max(0, -offsetTop) / imageHeight;
  return {
    imageWidthPx: imageWidth,
    imageHeightPx: imageHeight,
    offsetLeftPx: offsetLeft,
    offsetTopPx: offsetTop,
    visible: { x0: visX0, x1: visX1, y0: visY0, y1: 1 - visY0 },
    sideFillPx: Math.max(0, offsetLeft),
  };
}

/**
 * 앱 표시물 자리(화면 px) — 새로고침 표시(statusZone)·「광고」 표기·로고·버튼(chromeZone).
 * 휴대폰에서 태블릿 띠를 대신 그릴 때는 휴대폰 띠와 같은 화면 위치를 쓴다(태블릿 chromeZone 은 화면 밖으로 밀려남).
 */
export function ptrBandAppZonesPx(input: {
  variant: PtrBandDeviceVariant;
  frameWidthPx: number;
  slotHeightPx: number;
  phoneFallback?: boolean;
}): {
  status: { leftPx: number; widthPx: number; zone: PtrBandZone; layout: PtrBandLayout } | null;
  chrome: { leftPx: number; widthPx: number; zone: PtrBandZone; layout: PtrBandLayout } | null;
} {
  const zoneVariant: PtrBandDeviceVariant = input.phoneFallback ? "default" : input.variant;
  const spec = PTR_BAND_SPECS[zoneVariant];
  const layout = computePtrBandLayout({
    variant: zoneVariant,
    frameWidthPx: input.frameWidthPx,
    slotHeightPx: input.slotHeightPx,
  });
  const map = (z: PtrBandZone | null) =>
    z
      ? {
          leftPx: layout.offsetLeftPx + z.x0 * layout.imageWidthPx,
          widthPx: (z.x1 - z.x0) * layout.imageWidthPx,
          zone: z,
          layout,
        }
      : null;
  return { status: map(spec.statusZone), chrome: map(spec.chromeZone) };
}
