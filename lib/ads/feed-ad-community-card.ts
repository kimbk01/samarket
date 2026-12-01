/**
 * 라운지(커뮤니티) 피드 배너 = 글 카드 1칸 — 단일 정의 (Owner 「설계대로 구현」 2026-11-30).
 * 설계: docs/audit/lounge-pawn-banner-2026-11-30/report.html
 *
 * - 칸 = 글 카드와 같은 격자 칸 · 같은 겉 크기(높이 165 / 173 / 181 — 화면 폭 640 미만 / 640~767 / 768 이상).
 *   글 카드 높이 근거: `components/community/feed-list-layouts.tsx` 사진 72·80·88px(sm·md) + 카드 여백 → 실측 165·173·181.
 * - 그림 2종: 모바일형 2:1(1200×600) · 와이드형 3.6:1(2000×556, 최소 1600×444).
 *   칸 폭÷높이 가 `FEED_AD_COMMUNITY_WIDE_SWITCH_RATIO` 보다 크면 와이드형, 아니면 모바일형.
 *   기기별 칸 비율 실측 범위 1.75(폰 320) ~ 6.82(윈도우 3840 · 배율 100%).
 * - 안전 영역(글자·상품을 둘 곳): 모바일형 가운데 폭 86% × 높이 72% · 와이드형 가운데 폭 76% × 높이 53%.
 * 거래(마켓) 배너는 이 파일을 쓰지 않는다 — 3:1 한 장 그대로 (`feed-ad-geometry.ts`).
 *
 * 광고 설계 v4 §4 (Owner 「권장안대로 승인」 2026-12-01): 그림은 **2:1 한 장만 필수**.
 * - 넓은 칸(폭÷높이 > 2.75)은 ① 따로 올린 넓은 화면용 그림(3.6:1, 선택)이 있으면 그것,
 *   ② 없으면 2:1 그림에서 「넓은 화면 안전 띠」(3.6:1 · 높이 약 55%)를 고른 위치(위/가운데/아래, 기본 가운데)로 잘라 쓴다.
 *   자르기는 서버 그림 처리 없이 화면에서 object-fit cover + object-position 으로 한다.
 * - 휴대폰 칸(2.75 이하)은 그대로 2:1 그림 전체.
 */

export type FeedAdCommunityCreativeKind = "mobile" | "wide";

/**
 * 라운지 광고 1개 = 그림 1장 (Owner 2026-11-30 「1배너당 1개만」 → 「1배너 자리에 3개가 슬라이드」 정정).
 * 한 자리는 서로 다른 광고 최대 3개가 넘어간다(계약 그대로). 광고가 없으면 자리를 그리지 않는다(글 목록 그대로).
 */
export const FEED_AD_COMMUNITY_CREATIVES_PER_AD = 1;

export type FeedAdCommunityCreativeSpec = {
  kind: FeedAdCommunityCreativeKind;
  /** 비율 W:H (정수) */
  aspectW: number;
  aspectH: number;
  aspectLabel: string;
  recommendedWidth: number;
  recommendedHeight: number;
  minWidth: number;
  minHeight: number;
  /** 안전 영역 — 가운데 기준 폭·높이 비율(0~1) */
  safeWidthRatio: number;
  safeHeightRatio: number;
};

export const FEED_AD_COMMUNITY_CREATIVE_SPECS: Readonly<
  Record<FeedAdCommunityCreativeKind, FeedAdCommunityCreativeSpec>
> = {
  mobile: {
    kind: "mobile",
    aspectW: 2,
    aspectH: 1,
    aspectLabel: "2:1",
    recommendedWidth: 1200,
    recommendedHeight: 600,
    minWidth: 1200,
    minHeight: 600,
    safeWidthRatio: 0.86,
    safeHeightRatio: 0.72,
  },
  wide: {
    kind: "wide",
    aspectW: 18,
    aspectH: 5,
    aspectLabel: "3.6:1",
    recommendedWidth: 2000,
    recommendedHeight: 556,
    minWidth: 1600,
    minHeight: 444,
    safeWidthRatio: 0.76,
    safeHeightRatio: 0.53,
  },
};

/** 칸 폭÷높이 가 이 값보다 크면 와이드형 — 두 그림이 잘리는 정도가 같아지는 값(모바일형 위아래 73% · 와이드형 좌우 76% 보임). */
export const FEED_AD_COMMUNITY_WIDE_SWITCH_RATIO = 2.75;

/** 위쪽 띠(광고 표시·점·신고 자리) — 그림 높이 대비. 이 띠의 왼쪽 30%·오른쪽 15% 에는 글자를 두지 않는다. */
export const FEED_AD_COMMUNITY_RESERVED_TOP_RATIO = 0.18;
export const FEED_AD_COMMUNITY_RESERVED_LEFT_RATIO = 0.3;
export const FEED_AD_COMMUNITY_RESERVED_RIGHT_RATIO = 0.15;

/** 글 카드와 같은 겉 높이 (px) — 화면 폭 640 미만 / 640~767 / 768 이상 */
export const FEED_AD_COMMUNITY_CARD_HEIGHT_PX = { base: 165, sm: 173, md: 181 } as const;

/** 글 카드와 같은 겉 높이 클래스 (Tailwind sm=640 · md=768) */
export const FEED_AD_COMMUNITY_CARD_HEIGHT_CLASS = "h-[165px] sm:h-[173px] md:h-[181px]";

/** 글 카드와 같은 겉모양(모서리·테두리·바탕) — `components/community/feed-list-layouts.tsx` CardShell 과 같은 토큰 */
export const FEED_AD_COMMUNITY_CARD_SHELL_CLASS =
  "relative block w-full min-w-0 overflow-hidden rounded-[var(--cm-radius-card)] border border-[var(--cm-border)] bg-[var(--cm-card-bg)]";

/** 화면 폭 → 그 화면 글 카드 높이 (미리보기·시험용 — 고객 화면은 CSS 클래스가 정본) */
export function feedAdCommunityCardHeightForViewport(viewportWidthCss: number): number {
  if (viewportWidthCss >= 768) return FEED_AD_COMMUNITY_CARD_HEIGHT_PX.md;
  if (viewportWidthCss >= 640) return FEED_AD_COMMUNITY_CARD_HEIGHT_PX.sm;
  return FEED_AD_COMMUNITY_CARD_HEIGHT_PX.base;
}

/**
 * 라운지 글 목록 폭 → 열 수·칸 폭 (`COMMUNITY_FEED_GRID_WRAP_CLASS` 와 같은 계산 · 1px 실측과 일치 확인 2026-11-30).
 * 좌우 여백 16+16, 열 사이 8, 칸 최소 358(또는 전체), 최대 3열.
 */
export function feedAdCommunityGridCell(listWidthCss: number): { columns: number; cellWidth: number } {
  const inner = Math.max(0, listWidthCss - 32);
  const minCell = Math.max(Math.min(358, inner), (inner - 16) / 3);
  let columns = 1;
  for (const n of [3, 2]) {
    if (n * minCell + (n - 1) * 8 <= inner + 0.0001) {
      columns = n;
      break;
    }
  }
  const cellWidth = (inner - (columns - 1) * 8) / columns;
  return { columns, cellWidth };
}

/** 칸 크기 → 쓸 그림 종류 */
export function feedAdCommunityCreativeKindForCell(cellWidth: number, cellHeight: number): FeedAdCommunityCreativeKind {
  if (!(cellWidth > 0) || !(cellHeight > 0)) return "mobile";
  return cellWidth / cellHeight > FEED_AD_COMMUNITY_WIDE_SWITCH_RATIO ? "wide" : "mobile";
}

/** 넓은 화면 안전 띠 위치 (v4 §4) — 저장 칸 `image_wide_anchor` (null·없음 = 가운데) */
export type FeedAdWideAnchor = "top" | "center" | "bottom";
export const FEED_AD_WIDE_ANCHORS: readonly FeedAdWideAnchor[] = ["top", "center", "bottom"];
export const FEED_AD_WIDE_ANCHOR_DEFAULT: FeedAdWideAnchor = "center";

/** 저장값·요청값 → 띠 위치 (모르는 값·빈 값·칸 없음 = 가운데) */
export function normalizeFeedAdWideAnchor(raw: unknown): FeedAdWideAnchor {
  const v = String(raw ?? "").trim().toLowerCase();
  return v === "top" || v === "bottom" ? v : "center";
}

/** 필수 그림(2:1) 비율 · 안전 띠(3.6:1) 비율 */
export const FEED_AD_COMMUNITY_MAIN_RATIO =
  FEED_AD_COMMUNITY_CREATIVE_SPECS.mobile.aspectW / FEED_AD_COMMUNITY_CREATIVE_SPECS.mobile.aspectH;
export const FEED_AD_COMMUNITY_SAFE_BAND_RATIO =
  FEED_AD_COMMUNITY_CREATIVE_SPECS.wide.aspectW / FEED_AD_COMMUNITY_CREATIVE_SPECS.wide.aspectH;

/**
 * 그림 안의 안전 띠 상자(0~1). 띠가 그림보다 넓은 비율이면 가로 전체 · 세로 일부(위/가운데/아래),
 * 띠가 그림보다 좁은 비율이면(당김 8:1 → 휴대폰 4:1) 세로 전체 · 가로 가운데.
 */
export function feedAdSafeBandBox(
  imageRatio: number,
  bandRatio: number,
  anchor: FeedAdWideAnchor = "center"
): { left: number; top: number; width: number; height: number } {
  if (!(imageRatio > 0) || !(bandRatio > 0)) return { left: 0, top: 0, width: 1, height: 1 };
  if (bandRatio >= imageRatio) {
    const height = imageRatio / bandRatio;
    const top = anchor === "top" ? 0 : anchor === "bottom" ? 1 - height : (1 - height) / 2;
    return { left: 0, top, width: 1, height };
  }
  const width = bandRatio / imageRatio;
  return { left: (1 - width) / 2, top: 0, width, height: 1 };
}

/**
 * 넓은 칸에서 2:1 그림을 cover 로 채울 때 세로 object-position(%) — 보이는 창을 안전 띠 가운데에 맞추고,
 * 그림 밖으로 나가지 않게 자른다. 가운데 = 항상 50.
 */
export function feedAdWideAnchorObjectPositionY(
  anchor: FeedAdWideAnchor,
  cellRatio: number,
  imageRatio: number = FEED_AD_COMMUNITY_MAIN_RATIO,
  bandRatio: number = FEED_AD_COMMUNITY_SAFE_BAND_RATIO
): number {
  if (!(cellRatio > 0) || !(imageRatio > 0)) return 50;
  const visibleH = Math.min(1, imageRatio / cellRatio);
  const slack = 1 - visibleH;
  if (slack <= 0.000001) return 50;
  const band = feedAdSafeBandBox(imageRatio, bandRatio, anchor);
  const desiredTop = band.top + (band.height - visibleH) / 2;
  const top = Math.min(slack, Math.max(0, desiredTop));
  return Math.round((top / slack) * 10000) / 100;
}

export type FeedAdCommunityCellImage = {
  url: string;
  /** 쓴 그림 종류 — wide = 따로 올린 넓은 화면용 · mobile = 필수 2:1 */
  kind: FeedAdCommunityCreativeKind;
  /** wide_image = 넓은 그림 · main_band = 2:1 에서 안전 띠 자르기 · main = 2:1 전체(휴대폰 칸) */
  source: "wide_image" | "main_band" | "main";
  /** img 의 object-position (object-fit: cover 와 함께) */
  objectPosition: string;
};

/**
 * 칸에 그릴 그림 — v4 §4: 넓은 칸은 넓은 그림 > (2:1 + 띠 위치), 휴대폰 칸은 2:1 그대로.
 * 옛 소재(거래 3:1 한 장)도 같은 규칙으로 그린다(위치 없음 = 가운데).
 */
export function feedAdCommunityImageForCell(
  slide: { imageUrl: string; imageUrlWide?: string | null; wideAnchor?: string | null },
  cellWidth: number,
  cellHeight: number
): FeedAdCommunityCellImage {
  const cellKind = feedAdCommunityCreativeKindForCell(cellWidth, cellHeight);
  const main = String(slide.imageUrl ?? "").trim();
  const wide = String(slide.imageUrlWide ?? "").trim();
  if (cellKind === "wide" && wide) {
    return { url: wide, kind: "wide", source: "wide_image", objectPosition: "50% 50%" };
  }
  if (cellKind === "wide") {
    const y = feedAdWideAnchorObjectPositionY(normalizeFeedAdWideAnchor(slide.wideAnchor), cellWidth / cellHeight);
    return { url: main, kind: "mobile", source: "main_band", objectPosition: `50% ${y}%` };
  }
  return { url: main, kind: "mobile", source: "main", objectPosition: "50% 50%" };
}

/** 라운지 배너 소재 한 칸에 필수 그림(2:1)이 있는지 (넓은 그림은 선택 — v4 §4) */
export function feedAdCommunityCreativePairComplete(slide: { imageUrl?: string | null; imageUrlWide?: string | null }): boolean {
  return String(slide.imageUrl ?? "").trim().length > 0;
}

/**
 * 기기별 미리보기 목록 — 설계 §2 실측표에서 골랐다. 메뉴 띠(72)·윈도우 스크롤바(17) 반영한 글 목록 폭.
 * labelKey = i18n 키 (어드민·회원 미리보기 공용).
 */
export type FeedAdCommunityPreviewDevice = {
  id: string;
  labelKey: string;
  viewportWidth: number;
  listWidth: number;
};

export const FEED_AD_COMMUNITY_PREVIEW_DEVICES: readonly FeedAdCommunityPreviewDevice[] = [
  { id: "phone-320", labelKey: "ads_card_preview_phone_320", viewportWidth: 320, listWidth: 320 },
  { id: "phone-375", labelKey: "ads_card_preview_phone_375", viewportWidth: 375, listWidth: 375 },
  { id: "phone-430", labelKey: "ads_card_preview_phone_430", viewportWidth: 430, listWidth: 430 },
  { id: "phone-web-landscape-740", labelKey: "ads_card_preview_phone_landscape_740", viewportWidth: 740, listWidth: 740 },
  { id: "ipad-mini-portrait-744", labelKey: "ads_card_preview_ipad_mini_portrait", viewportWidth: 744, listWidth: 744 },
  { id: "ipad-portrait-820", labelKey: "ads_card_preview_ipad_portrait", viewportWidth: 820, listWidth: 820 },
  { id: "ipad-pro-portrait-1024", labelKey: "ads_card_preview_ipad_pro_portrait", viewportWidth: 1024, listWidth: 1024 },
  { id: "ipad-air-landscape-1180", labelKey: "ads_card_preview_ipad_air_landscape", viewportWidth: 1180, listWidth: 1108 },
  { id: "ipad-pro11-landscape-1194", labelKey: "ads_card_preview_ipad_pro11_landscape", viewportWidth: 1194, listWidth: 1122 },
  { id: "ipad-pro-landscape-1366", labelKey: "ads_card_preview_ipad_pro_landscape", viewportWidth: 1366, listWidth: 1294 },
  { id: "mac-1440", labelKey: "ads_card_preview_mac_1440", viewportWidth: 1440, listWidth: 1368 },
  { id: "mac-1728", labelKey: "ads_card_preview_mac_1728", viewportWidth: 1728, listWidth: 1656 },
  { id: "windows-1366", labelKey: "ads_card_preview_windows_1366", viewportWidth: 1366, listWidth: 1277 },
  { id: "windows-1920", labelKey: "ads_card_preview_windows_1920", viewportWidth: 1920, listWidth: 1831 },
  { id: "windows-2560", labelKey: "ads_card_preview_windows_2560", viewportWidth: 2560, listWidth: 2471 },
];

export type FeedAdCommunityPreviewCell = FeedAdCommunityPreviewDevice & {
  columns: number;
  cellWidth: number;
  cellHeight: number;
  ratio: number;
  kind: FeedAdCommunityCreativeKind;
};

export function feedAdCommunityPreviewCells(): FeedAdCommunityPreviewCell[] {
  return FEED_AD_COMMUNITY_PREVIEW_DEVICES.map((d) => {
    const { columns, cellWidth } = feedAdCommunityGridCell(d.listWidth);
    const cellHeight = feedAdCommunityCardHeightForViewport(d.viewportWidth);
    return {
      ...d,
      columns,
      cellWidth,
      cellHeight,
      ratio: cellWidth / cellHeight,
      kind: feedAdCommunityCreativeKindForCell(cellWidth, cellHeight),
    };
  });
}

/**
 * 라운지 배너 소재 목록 검사 — v4 §4: 필수 = 2:1 그림. 넓은 화면용 그림만 있고 필수 그림이 없는 칸은 막는다.
 * (넓은 그림 없이 2:1 만 있는 칸은 통과 — 넓은 칸은 안전 띠를 잘라 쓴다.)
 * 거래(trade)는 검사하지 않는다(3:1 한 장). 오류 코드 = `community_creative_pair_required`(옛 이름 유지 — 호출처·문구 키 그대로).
 */
export function feedAdCommunitySlidesPairError(
  domain: string,
  slides: ReadonlyArray<{ imageUrl?: string | null; imageUrlWide?: string | null }>
): "community_creative_pair_required" | null {
  if (domain !== "community") return null;
  for (const s of slides) {
    const m = String(s.imageUrl ?? "").trim();
    const w = String(s.imageUrlWide ?? "").trim();
    if (w && !m) return "community_creative_pair_required";
  }
  return null;
}

/** 라운지 회원 신청 — 한 번에 올릴 수 있는 필수 그림 수 (결함 7-12: 넘으면 조용히 버리지 않고 막는다) */
export const FEED_AD_COMMUNITY_MEMBER_MAX_IMAGES = FEED_AD_COMMUNITY_CREATIVES_PER_AD;

/** 회원 신청 그림 수 검사 — 라운지는 1장, 거래는 3장 (오류 코드는 기존 `creatives_max_one` · `creatives_max_three`) */
export function feedAdMemberCreativeCountError(
  domain: string,
  filledCount: number
): "creatives_max_one" | "creatives_max_three" | null {
  if (domain === "community") return filledCount > FEED_AD_COMMUNITY_MEMBER_MAX_IMAGES ? "creatives_max_one" : null;
  return filledCount > 3 ? "creatives_max_three" : null;
}

/** 저장 칸이 아직 없을 때(마이그레이션 적용 전) — Postgres 42703 · PostgREST PGRST204 */
export function isFeedAdWideAnchorColumnMissingError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "");
  if (!msg.includes("image_wide_anchor")) return false;
  return code === "42703" || code === "PGRST204" || /column/i.test(msg);
}
