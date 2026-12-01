/**
 * 그림 1장 업로드(+넓은 화면 안전 띠) 부품의 계산 — 광고 설계 v4 §4 (Owner 「권장안대로 승인」 2026-12-01).
 * 화면 없이 시험할 수 있게 부품(`SingleImageWithSafeBand.tsx`)에서 떼어 둔다. 서버 전용 모듈 금지(회원·어드민 공용).
 *
 * - 정보공유 피드 배너(uploadPath "feed-ad"): 필수 2:1 · 안전 띠 3.6:1(위/가운데/아래) · 선택 넓은 그림 3.6:1.
 *   미리보기 칸 크기·그림 고르기는 고객 화면과 같은 함수(`feedAdCommunityPreviewCells` · `feedAdCommunityImageForCell`).
 * - 당겨서 새로고침(uploadPath "ptr"): 필수 태블릿 띠 8:1 · 휴대폰 4:1 은 선택(없으면 휴대폰은 8:1 띠를 문구 안전영역 앞에 맞춰 자름).
 *   배치는 앱과 같은 함수(`computePtrBandLayout` · `pickPtrBandForDevice`).
 */
import {
  FEED_AD_COMMUNITY_CREATIVE_SPECS,
  feedAdCommunityImageForCell,
  feedAdCommunityPreviewCells,
  feedAdSafeBandBox,
  normalizeFeedAdWideAnchor,
  type FeedAdCommunityCellImage,
  type FeedAdWideAnchor,
} from "@/lib/ads/feed-ad-community-card";
import {
  computePtrBandLayout,
  pickPtrBandForDevice,
  PTR_BAND_RENDER_HEIGHT_PX,
  PTR_BAND_SPECS,
  resolvePtrBandVariantForViewport,
  type PtrBandDeviceVariant,
  type PtrBandLayout,
} from "@/lib/platform-popup/ptr-reveal-contract";

export type SingleImageSpec = {
  /** 없으면 비율 자유 — 비율 검사·안전 띠 없음, 미리보기는 그림 자기 비율 (인트로·내정보 배너) */
  ratio?: [number, number];
  minWidth: number;
  minHeight: number;
  /** 선택 — 긴 변 최소 픽셀 (인트로: 1080) */
  minLongSide?: number;
  safeBand?: { ratio: [number, number] };
};

export type SingleImageValue = {
  mainUrl: string | null;
  wideUrl?: string | null;
  wideAnchor?: FeedAdWideAnchor;
};

export type SingleImageUploadPath = "feed-ad" | "ptr" | "generic";

/** 정보공유 피드 배너 규격 (v4 §4) — 어드민 등록·회원 신청이 같은 값을 쓴다 */
export const FEED_AD_SINGLE_IMAGE_SPEC: SingleImageSpec & { ratio: [number, number] } = {
  ratio: [FEED_AD_COMMUNITY_CREATIVE_SPECS.mobile.aspectW, FEED_AD_COMMUNITY_CREATIVE_SPECS.mobile.aspectH],
  minWidth: FEED_AD_COMMUNITY_CREATIVE_SPECS.mobile.minWidth,
  minHeight: FEED_AD_COMMUNITY_CREATIVE_SPECS.mobile.minHeight,
  safeBand: {
    ratio: [FEED_AD_COMMUNITY_CREATIVE_SPECS.wide.aspectW, FEED_AD_COMMUNITY_CREATIVE_SPECS.wide.aspectH],
  },
};

/** 당겨서 새로고침 규격 (v4 §3-7) — 필수 태블릿 띠 8:1 · 휴대폰 4:1 띠는 선택 (안내 상자는 `ptrStripUploadGuide`) */
export const PTR_SINGLE_IMAGE_SPEC: SingleImageSpec & { ratio: [number, number] } = {
  ratio: [PTR_BAND_SPECS.tablet.aspectW, PTR_BAND_SPECS.tablet.aspectH],
  minWidth: PTR_BAND_SPECS.tablet.minSourceWidth,
  minHeight: PTR_BAND_SPECS.tablet.minSourceHeight,
  safeBand: { ratio: [PTR_BAND_SPECS.default.aspectW, PTR_BAND_SPECS.default.aspectH] },
};

/** 인트로 — 긴 변 1080 이상, 비율 자유 (설계 v4 §3-8 「비율 고정 없음」) */
export const INTRO_IMAGE_SPEC: SingleImageSpec = { minWidth: 0, minHeight: 0, minLongSide: 1080 };

/** 내정보 배너 — 넓은 카드(화면 높이 최소 72), 폭 640 이상, 비율 자유 */
export const MY_BANNER_IMAGE_SPEC: SingleImageSpec = { minWidth: 640, minHeight: 0 };

/** 비율이 정해져 있는가 */
export function hasFixedRatio(spec: Pick<SingleImageSpec, "ratio">): spec is { ratio: [number, number] } {
  return Boolean(spec.ratio && spec.ratio[0] > 0 && spec.ratio[1] > 0);
}

export function ratioOf(r: readonly [number, number] | undefined | null): number {
  return r && r[1] > 0 ? r[0] / r[1] : 0;
}

/** 「2:1」「3.6:1」 같은 표시 (비율 없음 = 빈 값) */
export function ratioLabel(r: readonly [number, number] | undefined | null): string {
  const v = ratioOf(r);
  if (!(v > 0)) return "";
  const rounded = Math.round(v * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded}:1`;
}

/**
 * 안전 띠 모양 — vertical = 띠가 그림보다 납작(가로 전체·세로 일부 → 위/가운데/아래 고르기),
 * horizontal = 띠가 그림보다 좁음(세로 전체·가로 가운데 고정), none = 띠 없음.
 */
export function safeBandKind(spec: SingleImageSpec): "vertical" | "horizontal" | "none" {
  if (!spec.safeBand || !hasFixedRatio(spec)) return "none";
  const img = ratioOf(spec.ratio);
  const band = ratioOf(spec.safeBand.ratio);
  if (!(img > 0) || !(band > 0) || Math.abs(img - band) < 0.0001) return "none";
  return band > img ? "vertical" : "horizontal";
}

/** 그림 위 점선 띠 상자(0~1) — 가로 띠는 위치를 고를 수 없어 항상 가운데 */
export function safeBandOverlayBox(
  spec: SingleImageSpec,
  anchor: FeedAdWideAnchor | undefined
): { left: number; top: number; width: number; height: number } | null {
  const kind = safeBandKind(spec);
  if (kind === "none" || !spec.safeBand) return null;
  return feedAdSafeBandBox(
    ratioOf(spec.ratio),
    ratioOf(spec.safeBand.ratio),
    kind === "vertical" ? normalizeFeedAdWideAnchor(anchor) : "center"
  );
}

/** 선택 그림(넓은 그림 · 휴대폰 띠)의 규격 */
export function optionalImageSpec(
  spec: SingleImageSpec,
  uploadPath: SingleImageUploadPath
): { ratio: [number, number]; minWidth: number; minHeight: number } | null {
  if (!spec.safeBand || !hasFixedRatio(spec)) return null;
  if (uploadPath === "feed-ad") {
    const w = FEED_AD_COMMUNITY_CREATIVE_SPECS.wide;
    return { ratio: [w.aspectW, w.aspectH], minWidth: w.minWidth, minHeight: w.minHeight };
  }
  if (uploadPath === "ptr") {
    const p = PTR_BAND_SPECS.default;
    return { ratio: [p.aspectW, p.aspectH], minWidth: p.minSourceWidth, minHeight: p.minSourceHeight };
  }
  // 그 밖: 띠 비율 · 최소 크기는 필수 그림에서 띠만큼 잘라 낸 크기
  const box = feedAdSafeBandBox(ratioOf(spec.ratio), ratioOf(spec.safeBand.ratio));
  return {
    ratio: spec.safeBand.ratio,
    minWidth: Math.round(spec.minWidth * box.width),
    minHeight: Math.round(spec.minHeight * box.height),
  };
}

export type SingleImageCheckError = "invalid_type" | "ratio" | "too_small" | "too_small_long_side";

const ALLOWED_MIME = ["image/jpeg", "image/jpg", "image/png", "image/webp"];

/**
 * 올리기 전 검사 (서버도 다시 검사한다). 비율 허용 = 피드 배너 서버와 같은 8%, 당김 띠 = 서버와 같은 1%.
 */
export function checkSingleImageCandidate(
  input: { mime: string; width: number; height: number },
  target: { ratio?: readonly [number, number]; minWidth: number; minHeight: number; minLongSide?: number },
  uploadPath: SingleImageUploadPath
): { ok: true } | { ok: false; error: SingleImageCheckError } {
  if (!ALLOWED_MIME.includes(String(input.mime ?? "").toLowerCase())) return { ok: false, error: "invalid_type" };
  if (!(input.width > 0) || !(input.height > 0)) return { ok: false, error: "ratio" };
  // 비율이 없는 규격(인트로·내정보 배너)은 비율 검사를 하지 않는다
  const expected = ratioOf(target.ratio);
  if (expected > 0) {
    const tolerance = uploadPath === "ptr" ? 0.01 : 0.08;
    if (Math.abs(input.width / input.height - expected) / expected > tolerance) return { ok: false, error: "ratio" };
  }
  if (input.width < target.minWidth || input.height < target.minHeight) return { ok: false, error: "too_small" };
  if (target.minLongSide && Math.max(input.width, input.height) < target.minLongSide) {
    return { ok: false, error: "too_small_long_side" };
  }
  return { ok: true };
}

export type SingleImageUploadRequest = { url: string; fields: Record<string, string> };

/**
 * 올리기 주소 — 오늘 쓰는 업로드 API 그대로 (새 저장 경로 없음).
 * - feed-ad: 어드민 `/api/admin/feed-ads/upload` · 회원 `/api/me/feed-ad-requests/upload` (creativeKind mobile|wide — 서버가 비율 검사)
 * - ptr: 광고 id 가 있으면 `/api/admin/platform-popup-campaigns/{id}/creative` (ptr_band · tablet|default — 서버가 표준 크기로 다시 저장),
 *   없으면(새 등록 화면에서 광고 저장 전) generic 과 같다.
 * - generic: 어드민 `/api/admin/feed-ads/upload` purpose=mypage_banner (서버 비율 검사 없음 — 화면 검사만).
 */
export function resolveSingleImageUploadRequest(input: {
  uploadPath: SingleImageUploadPath;
  slot: "main" | "optional";
  uploader: "admin" | "member";
  ptrCampaignId?: string | null;
}): SingleImageUploadRequest {
  const { uploadPath, slot, uploader } = input;
  if (uploadPath === "feed-ad") {
    const creativeKind = slot === "main" ? "mobile" : "wide";
    return uploader === "member"
      ? { url: "/api/me/feed-ad-requests/upload", fields: { creativeKind } }
      : { url: "/api/admin/feed-ads/upload", fields: { creativeKind, purpose: "feed_ad" } };
  }
  const campaignId = String(input.ptrCampaignId ?? "").trim();
  if (uploadPath === "ptr" && campaignId && uploader === "admin") {
    return {
      url: `/api/admin/platform-popup-campaigns/${encodeURIComponent(campaignId)}/creative`,
      fields: { creativeMode: "ptr_band", variant: slot === "main" ? "tablet" : "default" },
    };
  }
  return uploader === "member"
    ? { url: "/api/me/feed-ad-requests/upload", fields: {} }
    : { url: "/api/admin/feed-ads/upload", fields: { purpose: "mypage_banner" } };
}

/** 미리보기 3개 — v4 §4 「휴대폰 · 태블릿 가로 · 태블릿 세로」 */
export type SingleImagePreviewId = "phone" | "tablet_landscape" | "tablet_portrait";
export const SINGLE_IMAGE_PREVIEW_IDS: readonly SingleImagePreviewId[] = ["phone", "tablet_landscape", "tablet_portrait"];

/** 피드 배너 미리보기에 쓰는 실제 기기(설계 §2 실측표의 줄) */
const FEED_PREVIEW_DEVICE: Record<SingleImagePreviewId, string> = {
  phone: "phone-375",
  tablet_landscape: "ipad-air-landscape-1180",
  tablet_portrait: "ipad-portrait-820",
};

export type FeedAdSinglePreview = {
  id: SingleImagePreviewId;
  cellWidth: number;
  cellHeight: number;
  image: FeedAdCommunityCellImage;
};

/** 피드 배너 미리보기 칸 — 고객 화면과 같은 칸 크기 · 같은 그림 고르기 */
export function feedAdSingleImagePreviews(value: SingleImageValue): FeedAdSinglePreview[] {
  const cells = feedAdCommunityPreviewCells();
  return SINGLE_IMAGE_PREVIEW_IDS.map((id) => {
    const cell = cells.find((c) => c.id === FEED_PREVIEW_DEVICE[id])!;
    return {
      id,
      cellWidth: cell.cellWidth,
      cellHeight: cell.cellHeight,
      image: feedAdCommunityImageForCell(
        { imageUrl: value.mainUrl ?? "", imageUrlWide: value.wideUrl ?? "", wideAnchor: value.wideAnchor },
        cell.cellWidth,
        cell.cellHeight
      ),
    };
  });
}

/** 당김 띠 안내에서 「휴대폰에 보이는 곳」을 그리는 화면 폭 — 지원하는 가장 좁은 휴대폰(360). 더 넓은 휴대폰은 이보다 더 보인다 */
export const PTR_PHONE_GUIDE_FRAME_PX = 360;

/**
 * 8:1 띠 위 안내 상자(0~1) — 휴대폰 띠를 따로 올리지 않았을 때 휴대폰에 보이는 곳(앱과 같은 배치 함수)과
 * 글씨 자리(태블릿 띠 문구 안전영역). 글씨 자리는 늘 휴대폰에 보이는 곳 안에 있다.
 */
export function ptrStripUploadGuide(frameWidthPx: number = PTR_PHONE_GUIDE_FRAME_PX): {
  phoneWindow: { left: number; top: number; width: number; height: number };
  textZone: { left: number; top: number; width: number; height: number };
} {
  const layout = computePtrBandLayout({
    variant: "tablet",
    frameWidthPx,
    slotHeightPx: PTR_BAND_RENDER_HEIGHT_PX,
    phoneFallback: true,
  });
  const z = PTR_BAND_SPECS.tablet.safeZones[0];
  return {
    phoneWindow: {
      left: layout.visible.x0,
      top: layout.visible.y0,
      width: layout.visible.x1 - layout.visible.x0,
      height: layout.visible.y1 - layout.visible.y0,
    },
    textZone: { left: z.x0, top: z.y0, width: z.x1 - z.x0, height: z.y1 - z.y0 },
  };
}

/** 당김 띠 미리보기 화면 폭 — 휴대폰 = Samsung 실측 384, 태블릿 = iPad 세로 820 · 가로 1180 */
const PTR_PREVIEW_FRAME: Record<SingleImagePreviewId, number> = {
  phone: 384,
  tablet_landscape: 1180,
  tablet_portrait: 820,
};

export type PtrSinglePreview = {
  id: SingleImagePreviewId;
  frameWidth: number;
  frameHeight: number;
  deviceVariant: PtrBandDeviceVariant;
  /** 그릴 그림 — 없으면 null */
  imageUrl: string | null;
  layout: PtrBandLayout;
  phoneFallback: boolean;
};

/** 당김 띠 미리보기 — 앱과 같은 띠 고르기·배치 (슬롯 최대 높이 기준) */
export function ptrSingleImagePreviews(value: SingleImageValue): PtrSinglePreview[] {
  const tablet = String(value.mainUrl ?? "").trim() || null;
  const phone = String(value.wideUrl ?? "").trim() || null;
  return SINGLE_IMAGE_PREVIEW_IDS.map((id) => {
    const frameWidth = PTR_PREVIEW_FRAME[id];
    const deviceVariant = resolvePtrBandVariantForViewport(frameWidth);
    const picked = pickPtrBandForDevice({ default: phone, tablet }, deviceVariant);
    const layoutVariant = picked?.layoutVariant ?? deviceVariant;
    const phoneFallback = picked?.phoneFallback ?? false;
    return {
      id,
      frameWidth,
      frameHeight: PTR_BAND_RENDER_HEIGHT_PX,
      deviceVariant,
      imageUrl: picked?.band ?? null,
      layout: computePtrBandLayout({
        variant: layoutVariant,
        frameWidthPx: frameWidth,
        slotHeightPx: PTR_BAND_RENDER_HEIGHT_PX,
        phoneFallback,
      }),
      phoneFallback,
    };
  });
}

/**
 * 규격 안내 문구 고르기 — 비율 있음 「2:1 · 1200×600 이상」 / 긴 변 「긴 변 1080 이상 · 비율 자유」 / 폭 「폭 640 이상 · 비율 자유」.
 * 화면은 key 를 i18n 으로 바꿔 쓴다.
 */
export function singleImageSpecText(
  spec: SingleImageSpec
):
  | { key: "ads_v4_d_spec"; vars: { ratio: string; w: number; h: number } }
  | { key: "ads_v4_d_spec_free_long"; vars: { n: number } }
  | { key: "ads_v4_d_spec_free_width"; vars: { w: number } } {
  if (hasFixedRatio(spec)) {
    return { key: "ads_v4_d_spec", vars: { ratio: ratioLabel(spec.ratio), w: spec.minWidth, h: spec.minHeight } };
  }
  if (spec.minLongSide && spec.minLongSide > 0) return { key: "ads_v4_d_spec_free_long", vars: { n: spec.minLongSide } };
  return { key: "ads_v4_d_spec_free_width", vars: { w: spec.minWidth } };
}

/** 필수 그림 칸의 비율 — 정해진 비율, 없으면 올린 그림 자기 비율(모르면 16:9 자리) */
export function singleImageBoxAspect(
  spec: SingleImageSpec,
  natural: { width: number; height: number } | null
): string {
  if (hasFixedRatio(spec)) return `${spec.ratio[0]} / ${spec.ratio[1]}`;
  if (natural && natural.width > 0 && natural.height > 0) return `${natural.width} / ${natural.height}`;
  return "16 / 9";
}
