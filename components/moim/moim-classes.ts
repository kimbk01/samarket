import { Sam } from "@/lib/ui/sam-component-classes";

/**
 * 모임 화면 공통 클래스 (LOCKED `04-DESIGN-SYSTEM.md`):
 * 카드·버튼·입력·칩 4px(rounded-ui-rect · D-1) · 배지·아바타 pill(rounded-full · D-13) · 누르는 곳 44px(`--sam-tap-min` · R3 U-06)
 */
export const moimCls = {
  page: "min-h-full w-full min-w-0 bg-sam-app",
  column: "mx-auto w-full min-w-0 max-w-[640px]",
  card: "rounded-ui-rect border border-sam-border bg-sam-surface",
  sectionHead: "flex items-baseline justify-between gap-2 px-4 pb-2 pt-4",
  sectionTitle: "text-[15px] font-bold text-sam-fg",
  sectionLink: "shrink-0 text-[12px] text-sam-muted",
  /** 섹션 머리 「전체 보기」류 글자 버튼 — 누름 영역 44px (R3 G-tap-03) */
  sectionLinkBtn: "inline-flex min-h-[length:var(--sam-tap-min)] shrink-0 items-center text-[12px] text-sam-muted",
  btnPrimary: `${Sam.btn.primaryCombo} ${Sam.btn.disabledToken} rounded-ui-rect`,
  /** 버튼 역할 3종 (모임 감사 6번 묶음): 기본 = 화면 핵심 동작 1개 · 보조 = 그 밖 · 위험 = 숨기기·삭제·내보내기·차단·회수·종료·일정 취소·거절 (D-10) */
  btnSecondary: `${Sam.btn.outlineCombo} ${Sam.btn.disabledToken} rounded-ui-rect`,
  btnDanger: `${Sam.btn.dangerCombo} ${Sam.btn.disabledToken} rounded-ui-rect`,
  /** 작은 버튼 — 모양은 `.sam-btn--sm`, 높이만 모임 안에서 44px (전역 40px 는 앱 전체라 그대로 · R3 G-tap-01) */
  btnSm: `${Sam.btn.sm} min-h-[length:var(--sam-tap-min)]`,
  btnBlock: Sam.btn.block,
  input: `${Sam.input.base} rounded-ui-rect`,
  textarea: `${Sam.input.textarea} rounded-ui-rect`,
  label: "text-[13px] font-bold text-sam-fg",
  hint: "text-[12px] text-sam-muted",
  chip: "inline-flex min-h-[length:var(--sam-tap-min)] shrink-0 items-center whitespace-nowrap rounded-ui-rect border px-3 py-1.5 text-[13px]",
  chipOn: "border-sam-primary bg-sam-primary text-sam-on-primary",
  chipOff: "border-sam-border bg-sam-surface text-sam-fg",
  badge: "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-1.5 py-px text-[11px] font-bold",
  badgeGreen: "bg-sam-primary-soft text-sam-primary",
  badgeGray: "bg-sam-surface-muted text-sam-muted",
  badgeWarn: "bg-sam-warning-soft text-sam-warning",
  /** 시안 b-ok 「참여 확정」 — LOCKED success 토큰 (R3 U-03) */
  badgeOk: "bg-sam-success-soft text-sam-success",
  badgeBad: "bg-sam-danger-soft text-sam-danger",
  noticeInfo: "rounded-ui-rect bg-sam-primary-soft px-3 py-2 text-[12px] text-sam-primary",
  noticeWarn: "rounded-ui-rect bg-sam-warning-soft px-3 py-2 text-[12px] text-sam-warning",
  noticeBad: "rounded-ui-rect bg-sam-danger-soft px-3 py-2 text-[12px] text-sam-danger",
  /**
   * 모임 목록 카드 글 칸 — 고정 줄 구조 (남은 위험 설계 판 2 §2-G · Owner 승인 2026-12-05).
   * 이름 1줄 자르기(20px) · 소개 줄은 소개가 없어도 자리 차지(2 + 16px) · 정보 줄 한 줄 고정(4 + 20px, 배지 포함) → 글 칸 62px.
   * 모든 카드가 같은 높이(표지 56px 보다 큼 → 카드 = 62 + 위아래 12 + 테두리 2 = 88px)이고,
   * 대기 카드(`MoimListSkeleton`)도 같은 줄 클래스를 써서 같은 높이다. 예전: 대기 82px · 실제 86.5(소개)·87.75(배지)·82(소개 없음).
   */
  cardText: "flex min-w-0 flex-1 flex-col",
  cardName: "block h-5 truncate text-[14px] font-bold leading-5 text-sam-fg",
  cardIntro: "mt-0.5 block h-4 truncate text-[12px] leading-4 text-sam-muted",
  cardMeta: "mt-1 flex h-5 min-w-0 items-center gap-x-1.5 overflow-hidden whitespace-nowrap text-[11.5px] leading-5 text-sam-muted",
  /** 정보 줄 안 배지 — 줄 높이 16 + 위아래 1 = 18px 로 정보 줄(20px) 안에 들어간다 */
  cardMetaBadge: "leading-4",
  /**
   * 모임 홈 「내 모임」 줄 칸 — 모임 있음·없음(「참여한 모임이 없어요」) 모두 같은 높이(114px).
   * 한 칸 = 표지 60 + 4 + 이름 2줄 28 + 4 + 배지 칸 18 (`MoimMineItem`). 대기 자리도 같은 높이.
   */
  mineRow: "flex h-[114px] min-w-0 gap-3 overflow-x-auto overflow-y-hidden px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
  /** 「내 모임」 머리 줄 오른쪽(개수·초대 배지) — 제목 줄 높이를 바꾸지 않게 20px 고정·가운데 정렬 */
  sectionHeadAside: "flex h-5 shrink-0 items-center gap-1.5 self-center",
  /** 「내 글·댓글」 줄 — 회원이면 데이터와 무관하게 늘 같은 자리(44px) */
  myContentRow: "mx-4 mt-3 flex min-h-[length:var(--sam-tap-min)] items-center justify-between gap-2 text-[13px] text-sam-muted",
  /** 가로 스와이프 줄 — 이름을 자르지 않는다 */
  hScroll: "flex min-w-0 gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
} as const;
