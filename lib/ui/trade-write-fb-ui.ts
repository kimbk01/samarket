/**
 * 거래 글쓰기 공통 — Marketplace consumer form (DIBAY tokens).
 * 일반·중고차·부동산·환전·알바·렌터카 trade 스킨에서 동일 토큰 사용.
 */
export const TRADE_WRITE_FB_SECTION = "border-b border-sam-border-soft bg-sam-surface px-4 py-3";
/** 사용자 입력 블록 묶음 상단 띠 */
export const TRADE_WRITE_FB_INPUT_REGION_BAR =
  "border-b border-sam-border-soft bg-sam-surface-muted px-4 py-2.5";
export const TRADE_WRITE_FB_INPUT_REGION_TITLE =
  "text-[12px] font-semibold tracking-wide text-sam-muted";
export const TRADE_WRITE_FB_FIELD_HEAD = "mb-1.5 text-[13px] font-semibold leading-tight text-sam-fg";
export const TRADE_WRITE_FB_BLOCK_TITLE = "mb-2 text-[15px] font-semibold leading-tight text-sam-fg";
export const TRADE_WRITE_FB_FIELD_LABEL = "mb-1 block text-[13px] font-medium text-sam-muted";
export const TRADE_WRITE_FB_CONTROL =
  "w-full max-md:min-h-[44px] rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2.5 text-[15px] text-sam-fg outline-none placeholder:text-sam-meta focus:border-sam-primary";
export const TRADE_WRITE_FB_CONTROL_ROW =
  "flex max-md:min-h-[44px] items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2.5 focus-within:border-sam-primary";

/**
 * 거래 상세(읽기) — 글쓰기와 동일 색·계층.
 */
export const TRADE_FB_DETAIL_PRICE =
  "mb-1 mt-0 text-[24px] font-bold leading-[1.15] tracking-tight text-sam-fg";
export const TRADE_FB_DETAIL_HERO_TITLE =
  "mt-1 break-words text-[17px] font-semibold leading-snug text-sam-fg";
export const TRADE_FB_DETAIL_SUBTITLE =
  "mt-1 break-words text-[13px] font-normal leading-snug text-sam-muted";
export const TRADE_FB_DETAIL_BODY =
  "min-h-0 break-words text-[15px] font-normal leading-[1.45] text-sam-fg whitespace-pre-wrap";
export const TRADE_FB_DETAIL_FOOTNOTE =
  "mt-2.5 text-[12px] leading-[1.35] text-sam-muted";
export const TRADE_FB_DETAIL_META_ROW =
  "flex justify-between gap-3 border-b border-sam-border-soft pb-2 last:border-b-0 last:pb-0";
export const TRADE_FB_DETAIL_META_DT =
  "shrink-0 text-[13px] font-normal text-sam-muted";
export const TRADE_FB_DETAIL_META_DD =
  "min-w-0 text-right text-[15px] font-semibold text-sam-fg";
export const TRADE_FB_DETAIL_META_HELP = "text-[13px] font-normal leading-snug text-sam-muted";
/**
 * 사진 칸 — 화면 끝까지 (읽기 감사 2026-12-05 결함 3).
 * 상세 칸 묶음의 좌우 여백 `PHILIFE_FEED_INSET_X_CLASS`(pl-[10px] pr-2)을 같은 값으로 되돌린다.
 * 태블릿·맥·윈도우에서 사진 틀(4:3) 밖은 칸 바탕색 — 검정·크림 띠 없음.
 */
export const TRADE_FB_DETAIL_IMAGE_SECTION =
  "-ml-[10px] -mr-2 overflow-hidden bg-sam-surface";
/**
 * 거래 상세(읽기) 칸 — 칸 사이 8px 회색 간격 (읽기 감사 2026-12-05 결함 7).
 * 글쓰기 칸(`TRADE_WRITE_FB_SECTION`)과 나눈다 — 글쓰기 화면은 그대로.
 */
export const TRADE_FB_DETAIL_SECTION = "border-b-8 border-sam-border-soft bg-sam-surface px-4 py-3";
/** 거래 상세(읽기) 칸 제목 — 모든 칸 같은 크기·굵기 + 왼쪽 초록 막대, 본문(15px)보다 작지 않게 */
export const TRADE_FB_DETAIL_SECTION_HEAD =
  "mb-2.5 flex items-center gap-1.5 text-[15px] font-bold leading-tight text-sam-fg before:block before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-sm before:bg-sam-primary before:content-['']";
export const TRADE_FB_DETAIL_SELLER_NAME =
  "truncate text-[15px] font-semibold leading-[1.2] text-sam-fg";
export const TRADE_FB_DETAIL_PLACEHOLDER_TEXT = "text-sm text-sam-meta";
export const TRADE_FB_DETAIL_CHIP =
  "inline-flex h-6 items-center rounded-[4px] bg-sam-surface-muted px-2 text-[12px] font-medium leading-none text-sam-muted";
