/**
 * Philife/Community 레거시 export.
 * 신규 UI 규격은 전역 `Sam` 디자인 시스템(`sam-*`)만 사용한다.
 */
import { MAIN_BOTTOM_NAV_ORBIT_BODY_CLEARANCE_CLASS } from "@/lib/layout/main-bottom-nav-hub-clearance";
import { TRADE_FEED_PRODUCT_GRID_CLASS } from "@/lib/posts/trade-feed-layout-classes";

export { MAIN_BOTTOM_NAV_ORBIT_BODY_CLEARANCE_CLASS as PHILIFE_HUB_BOTTOM_NAV_CLEARANCE_CLASS };

export const COMMUNITY_FONT_CLASS = "font-sans antialiased";

/** Samarket 서비스 팔레트 */
export const COMMUNITY_COLOR_PRIMARY = "var(--sam-primary)";
export const COMMUNITY_COLOR_PRIMARY_STRONG = "var(--sam-primary-hover)";
export const COMMUNITY_COLOR_PRIMARY_SOFT = "var(--sam-primary-soft)";
export const COMMUNITY_COLOR_TEXT_MAIN = "var(--sam-text-primary)";
export const COMMUNITY_COLOR_TEXT_SUB = "var(--sam-text-secondary)";
export const COMMUNITY_COLOR_TEXT_MUTED = "var(--sam-text-muted)";
export const COMMUNITY_COLOR_BORDER = "var(--sam-border-default)";
export const COMMUNITY_COLOR_BG_PAGE = "var(--sam-bg-app)";
export const COMMUNITY_COLOR_BG_CARD = "var(--sam-bg-surface)";
export const COMMUNITY_COLOR_DANGER = "var(--sam-danger)";
export const COMMUNITY_COLOR_SUCCESS = "var(--sam-success)";

/** 타이포 스케일 */
export const COMMUNITY_TYPO_PAGE_TITLE = "sam-text-page-title";
export const COMMUNITY_TYPO_SECTION_TITLE = "sam-text-section-title";
export const COMMUNITY_TYPO_CARD_TITLE = "sam-text-card-title";
export const COMMUNITY_TYPO_BODY = "sam-text-body";
export const COMMUNITY_TYPO_BODY_COMPACT = "sam-text-body-secondary";
export const COMMUNITY_TYPO_META = "sam-text-helper";
export const COMMUNITY_TYPO_CAPTION = "sam-text-xxs";
export const COMMUNITY_TYPO_BUTTON = "sam-text-body font-medium";
export const COMMUNITY_TYPO_TAB = "sam-tab";
export const COMMUNITY_TYPO_MODAL_TITLE = "sam-text-page-title";
export const COMMUNITY_TYPO_MODAL_BODY = "sam-text-body";

/** 피드·작성 등 페이지 루트 — 허브 스크롤 안에서는 `min-h-screen` 금지(빈 하단 방지) */
export const PHILIFE_PAGE_ROOT_CLASS = [
  "min-h-0 min-w-0 max-w-full overflow-x-hidden",
  MAIN_BOTTOM_NAV_ORBIT_BODY_CLEARANCE_CLASS,
  COMMUNITY_FONT_CLASS,
  "bg-sam-app text-sam-fg",
].join(" ");

/** /philife·/market 공통 — 좌 10px / 우 8px */
export const PHILIFE_FEED_INSET_X_CLASS = "pl-[10px] pr-2";

/** `PHILIFE_FEED_INSET_X_CLASS` 부모 안에서 가로 풀폭까지 늘리기(스티키 탭 등) */
export const PHILIFE_FEED_INSET_NEG_X_CLASS = "-ml-[10px] -mr-2";

/**
 * Philife 2단 주제 — DIBAY secondary tab SSOT (pill · row 44 · item 36).
 * Handlers unchanged.
 */
export const PHILIFE_TOPIC_TAB_ROW_CLASS = "dibay-secondary-tabs" as const;

/** @deprecated — use dibay-secondary-tab */
export const PHILIFE_TOPIC_TAB_PILL_IDLE = "dibay-secondary-tab" as const;

/** @deprecated */
export const PHILIFE_TOPIC_TAB_PILL_ACTIVE =
  "dibay-secondary-tab dibay-secondary-tab--active" as const;

/** 그 외 주제 탭 */
export const PHILIFE_TOPIC_TAB_SUBJECT_IDLE = "dibay-secondary-tab" as const;

export const PHILIFE_TOPIC_TAB_SUBJECT_ACTIVE = PHILIFE_TOPIC_TAB_PILL_ACTIVE;

/** 피드 글 목록 바깥 래퍼 — 카드 간격 (`<ul>` 용) */
export const PHILIFE_FEED_LIST_WRAP_CLASS = `m-0 list-none space-y-1 p-0 ${PHILIFE_FEED_INSET_X_CLASS} pt-1 pb-1 [&>li]:list-none`;

/** 커뮤니티 전용 — 카드 간 간격(축소) · radius 는 `--cm-radius-card`(9px) */
export const COMMUNITY_FEED_LIST_WRAP_CLASS =
  "m-0 list-none space-y-2 p-0 px-4 pt-1.5 pb-4 [&>li]:list-none";

/**
 * v3 (2026-11-16) — LOUNGE 글 목록 여러 열 격자. 카드 한 칸 최소 폭 358 = 휴대폰(390) 화면의 카드 폭 그대로.
 * 휴대폰은 1열(간격 8 = 위 `space-y-2` 와 같음), 넓을수록 열이 늘어 카드 한 줄이 창 끝까지 늘어나지 않는다.
 * 글 칸(`data-feed-grid-item`)이 아닌 것(광고 묶음 등)은 한 줄 전체.
 * 근거: Android 적응형 가이드(피드는 분할 대신 여러 열 격자) · 네이버 카페 iPad.
 *
 * v6 (Owner 2026-11-17 「크기를 늘리면 바둑판처럼 보인다」, 시안 v6 승인) — 최대 3열. 한 칸 최소 폭을
 * max(358, (줄 폭 − 간격 2개) ÷ 3) 로 두어 4열 이상이 생기지 않는다(넓은 창은 3열 카드가 넓어짐).
 */
export const COMMUNITY_FEED_GRID_MAX_COLUMNS = 3;
export const COMMUNITY_FEED_GRID_WRAP_CLASS =
  "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(max(min(358px,100%),calc((100%_-_16px)/3)),1fr))] items-start gap-2 p-0 px-4 pt-1.5 pb-4 [&>li]:list-none [&>*:not([data-feed-grid-item])]:col-[1/-1]";

/**
 * 거래 피드 `<ul>` — Marketplace product grid. 좌우 인셋은 philife 와 동일.
 * 하단 탭 clearance 는 `<ul>` 이 아니라 목록 묶음 맨 아래(`TRADE_FEED_LIST_END_CLEARANCE_CLASS`)에 둔다.
 */
export const TRADE_FEED_LIST_WRAP_CLASS = `m-0 list-none p-0 ${TRADE_FEED_PRODUCT_GRID_CLASS} ${PHILIFE_FEED_INSET_X_CLASS} pt-1 [&>li]:list-none`;

/**
 * 거래 C T-1 — 목록 묶음 맨 아래(「더보기」·예시 상품 구역 포함) 하단 탭 clearance.
 * 예전에는 `<ul>` 에만 있어 그 아래 「더보기」 칸이 하단 탭 밑에 깔렸다(폰·태블릿 공통).
 */
export const TRADE_FEED_LIST_END_CLEARANCE_CLASS = MAIN_BOTTOM_NAV_ORBIT_BODY_CLEARANCE_CLASS;

/** 피드/광고 카드 공통 */
export const PHILIFE_FB_CARD_CLASS =
  "sam-card";

/** 보조 메타 텍스트 */
export const PHILIFE_FB_META_SECONDARY_CLASS = "sam-text-helper";

/** placeholder·더 약한 힌트 */
export const PHILIFE_FB_PLACEHOLDER_TONE_CLASS =
  "placeholder:text-sam-meta";

/** 입력 필드 (댓글·검색 느낌) */
export const PHILIFE_FB_INPUT_CLASS = "sam-input";

/** 글쓰기 본문 등 멀티라인 */
export const PHILIFE_FB_TEXTAREA_CLASS = "sam-textarea";

/** 버튼 variants */
export const COMMUNITY_BUTTON_PRIMARY_CLASS = "sam-btn-primary";
export const COMMUNITY_BUTTON_SECONDARY_CLASS = "sam-btn-secondary";
export const COMMUNITY_BUTTON_GHOST_CLASS = "sam-btn-ghost";
export const COMMUNITY_BUTTON_DANGER_CLASS = "sam-btn-danger";

/** 탭/칩/배지 */
export const COMMUNITY_TAB_BASE_CLASS =
  "sam-tab";
export const COMMUNITY_TAB_ACTIVE_CLASS = `${COMMUNITY_TAB_BASE_CLASS} sam-tab--active`;
export const COMMUNITY_TAB_IDLE_CLASS = COMMUNITY_TAB_BASE_CLASS;
export const COMMUNITY_CHIP_CLASS =
  "sam-chip";

/** 오버레이/모달/드롭다운/시트/토스트 */
export const COMMUNITY_OVERLAY_BACKDROP_CLASS = "fixed inset-0 z-40 bg-sam-ink/28 backdrop-blur-[1px]";
export const COMMUNITY_MODAL_PANEL_CLASS = "w-full max-w-md sam-card sam-card-pad";
export const COMMUNITY_BOTTOM_SHEET_PANEL_CLASS =
  "w-full rounded-t-sam-md border border-sam-border bg-sam-surface sam-card-pad shadow-none";
export const COMMUNITY_DROPDOWN_PANEL_CLASS =
  "rounded-sam-md border border-sam-border bg-sam-surface py-1 shadow-none";
export const COMMUNITY_TOAST_PANEL_CLASS =
  "rounded-sam-md border border-sam-border bg-sam-surface sam-card-pad-x py-2 sam-text-body-secondary shadow-none";

/** 글 상세 제목 */
export const PHILIFE_DETAIL_TITLE_CLASS =
  "mt-3 sam-text-page-title";

/** 본문 */
export const PHILIFE_DETAIL_BODY_CLASS =
  "mt-4 whitespace-pre-wrap sam-text-body";

/** 인터리브 본문 문단 */
export const PHILIFE_DETAIL_INTERLEAVED_TEXT_CLASS =
  "min-w-0 break-words whitespace-pre-wrap text-[16px] leading-[1.65] text-sam-fg [word-spacing:normal]";

/** 메타 줄 */
export const PHILIFE_DETAIL_META_CLASS =
  "mt-2 flex flex-wrap gap-x-2 gap-y-1 sam-text-helper";

/** 이웃만 보기 등 보조 필터 */
export const PHILIFE_FEED_FILTER_STRIP_CLASS =
  "border-b border-sam-border bg-sam-surface py-2";

/** 상세 본문·툴바 묶음 */
export const PHILIFE_DETAIL_POST_SLAB_CLASS =
  "overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface";

/** 댓글 블록 */
export const PHILIFE_DETAIL_COMMENTS_WRAP_CLASS =
  "border-t border-sam-border bg-sam-surface pb-4 pt-4";

/** 상세 페이지 바깥 컨테이너 (CommunityDetail) */
export const PHILIFE_DETAIL_PAGE_ROOT_CLASS = [
  "min-h-screen bg-sam-app",
  COMMUNITY_FONT_CLASS,
].join(" ");

