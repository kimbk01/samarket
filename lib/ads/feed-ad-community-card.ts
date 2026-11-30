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

/** 칸에 그릴 그림 주소 — 와이드형이 필요한데 없으면 모바일형(옛 소재는 3:1 한 장)으로 그린다. */
export function feedAdCommunityImageForCell(
  slide: { imageUrl: string; imageUrlWide?: string | null },
  cellWidth: number,
  cellHeight: number
): { url: string; kind: FeedAdCommunityCreativeKind } {
  const kind = feedAdCommunityCreativeKindForCell(cellWidth, cellHeight);
  const wide = String(slide.imageUrlWide ?? "").trim();
  if (kind === "wide" && wide) return { url: wide, kind: "wide" };
  return { url: String(slide.imageUrl ?? "").trim(), kind: "mobile" };
}

/** 라운지 배너 소재 한 칸이 2종을 모두 가졌는지 (등록·신청·승인 공용 검사) */
export function feedAdCommunityCreativePairComplete(slide: { imageUrl?: string | null; imageUrlWide?: string | null }): boolean {
  return String(slide.imageUrl ?? "").trim().length > 0 && String(slide.imageUrlWide ?? "").trim().length > 0;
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
 * 라운지 배너 소재 목록 검사 — 그림이 하나라도 있는 칸은 2종 모두 있어야 한다.
 * 거래(trade)는 검사하지 않는다(3:1 한 장). 오류 코드 = `community_creative_pair_required`.
 */
export function feedAdCommunitySlidesPairError(
  domain: string,
  slides: ReadonlyArray<{ imageUrl?: string | null; imageUrlWide?: string | null }>
): "community_creative_pair_required" | null {
  if (domain !== "community") return null;
  for (const s of slides) {
    const m = String(s.imageUrl ?? "").trim();
    const w = String(s.imageUrlWide ?? "").trim();
    if ((m || w) && !(m && w)) return "community_creative_pair_required";
  }
  return null;
}
