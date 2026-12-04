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
  /** 가로 스와이프 줄 — 이름을 자르지 않는다 */
  hScroll: "flex min-w-0 gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
} as const;
