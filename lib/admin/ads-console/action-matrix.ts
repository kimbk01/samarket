/**
 * 광고 상세 버튼 판정 표 — 하나뿐인 정의 (설계 plan.html v3 §5-1 상태별 버튼 · §5-2 종류별 칸·버튼).
 * 입력 = DB 값으로 정한 상태(`AdsConsoleStatus`) × 종류 + 행 사실(결제 보류·정지 주체·삭제 종류).
 * 출력 = 버튼 목록 (켜짐/흐림 + 흐린 이유 문구 키). 화면·조치 API 가 같은 표를 쓴다 — API 는 흐린 버튼 조치를 거부한다.
 *
 * 처리 함수가 없는 칸(설계에는 ○ 이지만 기존 처리 함수가 없는 것)은 버튼을 보이되 흐리게 두고 이유를 적는다 — 새 돈 계산을 만들지 않는다.
 */
import type {
  AdsConsoleAction,
  AdsConsoleAdvertiserClass,
  AdsConsoleButton,
  AdsConsoleKind,
  AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";

type ExtendCap = "api" | "advertiser" | "unsupported" | "none";
type ControlCap = "api" | "editor" | "none";

/** 종류별 칸 (5-2 표) */
export type AdsConsoleKindCaps = {
  /** 승인 필요 (승인·반려) */
  approval: boolean;
  /** 수정 요청 처리 함수 있음 */
  requestChanges: boolean;
  /** 초안 → 노출 시작 */
  start: ControlCap;
  /** 일시중지·재개·종료 */
  control: ControlCap;
  /** 종료 때 사유 선택 = 환급 (운영 사유 → 남은 기간 환급) */
  endRefund: boolean;
  /** 제재 종료 대상 (회원·매장 광고) */
  sanction: boolean;
  extendFree: ExtendCap;
  extendPaid: ExtendCap;
  /** 복사: api = 기존 복사 API · link = 광고 등록 화면 · none = 설계에서 없음 */
  copy: "api" | "link" | "none";
};

export const ADS_CONSOLE_KIND_CAPS: Readonly<Record<AdsConsoleKind, AdsConsoleKindCaps>> = {
  // 상위노출: 승인 없음(즉시) · 기간만 · 환급 ○ · 무료 연장 ○(처리 함수 없음) · 유료 연장 = 회원 재구매
  trade_promotion: {
    approval: false,
    requestChanges: false,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    extendFree: "unsupported",
    extendPaid: "advertiser",
    copy: "none",
  },
  community_promotion: {
    approval: false,
    requestChanges: false,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    extendFree: "unsupported",
    extendPaid: "advertiser",
    copy: "none",
  },
  // 피드 배너 회원 신청: 승인 ○ · 환급 ○ · 무료 연장 ○ · 유료 연장 = 회원 갱신
  feed_member: {
    approval: true,
    requestChanges: false,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    extendFree: "api",
    extendPaid: "advertiser",
    copy: "none",
  },
  // 피드 배너 운영: 승인 없음 · 초안 → 노출 시작 · 복사 ○
  feed_admin: {
    approval: false,
    requestChanges: false,
    start: "api",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "link",
  },
  // 이벤트 배너(피드 자리): 이벤트 화면이 배포를 정한다
  feed_event: {
    approval: false,
    requestChanges: false,
    start: "editor",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "link",
  },
  // DIPICK 배너: 매장 승인 ○ · 환급 ○ · 무료·유료 연장 ○ · 복사 = 운영만
  delivery_banner: {
    approval: true,
    requestChanges: true,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    extendFree: "api",
    extendPaid: "api",
    copy: "link",
  },
  delivery_sponsored: {
    approval: true,
    requestChanges: true,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    extendFree: "api",
    extendPaid: "api",
    copy: "none",
  },
  // 팝업 운영: 승인 ○ (검토 요청된 운영 팝업 = 승인 대기 · 설계 5-2) · 초안 → 노출 시작 · 복사 ○
  popup_admin: {
    approval: true,
    requestChanges: false,
    start: "api",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "api",
  },
  // 팝업 매장 신청: 승인 ○ · 환급(매장만 · 다른 Cash 광고와 같은 규칙 — `admin_platform_popup_owner_end_with_refund`) · 제재 ○
  popup_owner: {
    approval: true,
    requestChanges: false,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    extendFree: "none",
    extendPaid: "none",
    copy: "none",
  },
  // 당겨서 새로고침 광고: 승인 ○ 검토 (설계 5-2) · 초안 → 노출 시작 · 복사 ○
  ptr: {
    approval: true,
    requestChanges: false,
    start: "api",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "api",
  },
  // 이벤트 배너(상단): 이벤트 화면에서 켜고 끈다
  event_hero: {
    approval: false,
    requestChanges: false,
    start: "editor",
    control: "editor",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "link",
  },
  my_banner: {
    approval: false,
    requestChanges: false,
    start: "api",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "link",
  },
  // 인트로: 일시중지·재개 = 인트로 소재 수정 함수 · 종료·삭제는 인트로 화면
  intro: {
    approval: false,
    requestChanges: false,
    start: "editor",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "link",
  },
  // 홈 배너: 홈 구성 저장(판 번호 검사) 한 곳에서만 바꾼다
  home_banner: {
    approval: false,
    requestChanges: false,
    start: "editor",
    control: "editor",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "link",
  },
};

/** 상태별 버튼 (5-1 표 그대로 · 순서 = 화면 순서) */
export const ADS_CONSOLE_STATUS_ACTIONS: Readonly<Record<AdsConsoleStatus, readonly AdsConsoleAction[]>> = {
  draft: ["edit", "start", "delete"],
  pending: ["approve", "reject", "request_changes", "end", "delete"],
  // 노출 중·예약·일시중지 삭제 = 종료하고 삭제 (`admin_ad_delete` end_and_soft — 기존 종료 함수의 귀책·환급 규칙 + 삭제 표시 · Owner 2026-12-01)
  scheduled: ["edit", "pause", "end", "sanction_end", "extend_free", "extend_paid", "copy", "delete"],
  live: ["edit", "pause", "end", "sanction_end", "extend_free", "extend_paid", "copy", "delete"],
  paused: ["resume", "edit", "end", "sanction_end", "delete"],
  ended: ["copy", "delete"],
  rejected: ["copy", "delete"],
  deleted: ["undelete"],
};

/** 돈이 움직이는 조치 (누르기 전 금액 미리보기) */
const MONEY_ACTIONS: ReadonlySet<AdsConsoleAction> = new Set(["approve", "reject", "end", "sanction_end", "extend_paid", "delete"]);
/** 사유 필수 (기존 조치 API 의 L2·L3 와 같다) */
const REASON_ACTIONS: ReadonlySet<AdsConsoleAction> = new Set([
  "approve",
  "reject",
  "request_changes",
  "start",
  "pause",
  "resume",
  "end",
  "sanction_end",
  "extend_free",
  "extend_paid",
  "delete",
  "undelete",
]);
/**
 * Cash 결제 확보 후에만 승인되는 종류 (매장 광고) — 원장 결제 상태 `unpaid` = 결제 확보 전.
 * 처리 함수가 거부한다: 배달 광고 `funding_required`(20270604140000 MODEL B) · 매장 팝업 신청 `payment_not_funded`
 * (lib/platform-popup/owner-request-approve.ts). 버튼을 흐리게 두고 같은 이유를 보인다.
 */
const FUNDED_APPROVAL_KINDS: ReadonlySet<AdsConsoleKind> = new Set(["delivery_banner", "delivery_sponsored", "popup_owner"]);

/** 결제 확보 전이라 승인할 수 없는 행 (운영 광고는 결제가 없어 해당 없음) */
export function adsConsoleApprovalFundingMissing(input: Pick<AdsConsoleMatrixInput, "kind" | "advertiserClass" | "payStatus">): boolean {
  return (
    FUNDED_APPROVAL_KINDS.has(input.kind) &&
    input.advertiserClass !== "operator" &&
    String(input.payStatus ?? "").toLowerCase() === "unpaid"
  );
}

const DANGER_ACTIONS: ReadonlySet<AdsConsoleAction> = new Set(["reject", "end", "sanction_end", "delete"]);
const PRIMARY_ACTIONS: ReadonlySet<AdsConsoleAction> = new Set(["approve", "start", "resume"]);

export type AdsConsoleMatrixInput = {
  kind: AdsConsoleKind;
  status: AdsConsoleStatus;
  advertiserClass: AdsConsoleAdvertiserClass;
  /** 원장 결제 상태 (held = 보류 중) */
  payStatus?: string | null;
  /** 원장 삭제 종류 (`admin_ad_delete` kind) — 없으면 삭제·되살리기 불가 */
  deleteKind?: string | null;
  /** 정지 주체 — `listing_*` 면 글 상태로 멈춘 것 */
  pausedBy?: string | null;
  /** 「자세히 편집」 주소 (없으면 수정 흐림) */
  editHref?: string | null;
  /** 복사 주소 (link 복사) */
  copyHref?: string | null;
  /** 팝업 매장 신청 행 원천(popup_request = 캠페인 만들기 전 신청) */
  family?: string | null;
};

function btn(
  action: AdsConsoleAction,
  enabled: boolean,
  reasonKey: string | null,
  mode: "api" | "link" = "api",
  href: string | null = null
): AdsConsoleButton {
  return {
    action,
    enabled,
    reasonKey: enabled ? null : reasonKey,
    mode,
    href,
    money: MONEY_ACTIONS.has(action),
    reasonRequired: mode === "api" && REASON_ACTIONS.has(action),
    tone: DANGER_ACTIONS.has(action) ? "danger" : PRIMARY_ACTIONS.has(action) ? "primary" : "neutral",
  };
}

/** 한 버튼 판정. 설계 표에서 이 종류에 없는 버튼이면 null (보이지 않음). */
function judge(action: AdsConsoleAction, input: AdsConsoleMatrixInput): AdsConsoleButton | null {
  const caps = ADS_CONSOLE_KIND_CAPS[input.kind];
  const held = String(input.payStatus ?? "").toLowerCase() === "held";
  const editorHref = input.editHref ?? null;
  switch (action) {
    case "edit":
      return editorHref
        ? btn("edit", true, null, "link", editorHref)
        : btn("edit", false, "ads_console_reason_no_editor", "link");
    case "start":
      if (caps.start === "none") return null;
      if (caps.start === "editor")
        return editorHref
          ? btn("start", false, "ads_console_reason_use_editor", "link", editorHref)
          : btn("start", false, "ads_console_reason_no_editor", "link");
      return btn("start", true, null);
    case "approve":
    case "reject":
      if (!caps.approval) return null;
      if (action === "approve" && adsConsoleApprovalFundingMissing(input))
        return btn("approve", false, "ads_console_reason_funding_not_secured");
      return btn(action, true, null);
    case "request_changes":
      if (!caps.approval) return null;
      // 처리 함수가 없는 종류(팝업·당겨서 새로고침)는 숨기지 않고 흐림 + 이유
      return caps.requestChanges ? btn(action, true, null) : btn(action, false, "ads_console_reason_request_changes_unsupported");
    case "end":
      if (input.status === "pending") {
        if (!caps.approval) return null;
        return btn("end", false, "ads_console_reason_pending_use_reject");
      }
      if (caps.control === "none") return null;
      if (caps.control === "editor")
        return btn("end", false, editorHref ? "ads_console_reason_use_editor" : "ads_console_reason_no_editor", "link", editorHref);
      if (input.kind === "intro") return btn("end", false, "ads_console_reason_use_editor", "link", editorHref);
      return btn("end", true, null);
    case "pause":
    case "resume":
      if (caps.control === "none") return null;
      if (caps.control === "editor")
        return btn(action, false, editorHref ? "ads_console_reason_use_editor" : "ads_console_reason_no_editor", "link", editorHref);
      // 인트로 게시본 행(옛 게시 묶음 · 삭제 종류 intro) — 조치 API 는 소재만 바꾼다 → 인트로 화면에서
      if (input.kind === "intro" && input.deleteKind === "intro")
        return btn(action, false, "ads_console_reason_use_editor", "link", editorHref);
      if (action === "resume" && String(input.pausedBy ?? "").startsWith("listing_"))
        return btn("resume", false, "ads_console_reason_paused_by_listing");
      return btn(action, true, null);
    case "sanction_end":
      if (!caps.sanction) return null;
      if (input.advertiserClass === "operator") return null;
      return btn("sanction_end", true, null);
    case "extend_free":
      if (caps.extendFree === "none") return null;
      if (caps.extendFree === "unsupported") return btn("extend_free", false, "ads_console_reason_extend_unsupported");
      if (input.advertiserClass === "operator") return null;
      return btn("extend_free", true, null);
    case "extend_paid":
      if (caps.extendPaid === "none") return null;
      if (caps.extendPaid === "advertiser") return btn("extend_paid", false, "ads_console_reason_extend_paid_by_advertiser");
      if (caps.extendPaid === "unsupported") return btn("extend_paid", false, "ads_console_reason_extend_unsupported");
      if (input.advertiserClass === "operator") return null;
      return btn("extend_paid", true, null);
    case "copy":
      if (caps.copy === "none") return null;
      if (input.kind === "delivery_banner" && input.advertiserClass !== "operator") return null;
      if (caps.copy === "api") return btn("copy", true, null);
      // 광고 등록 화면이 원본 값(`copyFrom`)을 아직 채우지 못한다 — 켜 두면 빈 등록 화면이 열린다(가짜 복사). 흐림 + 이유.
      return btn("copy", false, "ads_console_reason_copy_unsupported", "link", input.copyHref ?? null);
    case "delete":
      if (input.status === "pending") {
        if (!caps.approval) return null;
        return held
          ? btn("delete", false, "ads_console_reason_held_reject_first")
          : btn("delete", false, "ads_console_reason_pending_use_reject");
      }
      if (!input.deleteKind)
        return btn("delete", false, editorHref ? "ads_console_reason_use_editor" : "ads_console_reason_no_delete", editorHref ? "link" : "api", editorHref);
      if (held) return btn("delete", false, "ads_console_reason_held_reject_first");
      return btn("delete", true, null);
    case "undelete":
      if (!input.deleteKind) return btn("undelete", false, "ads_console_reason_no_delete");
      return btn("undelete", true, null);
    default:
      return null;
  }
}

/** 삭제가 「종료하고 삭제」인 상태 (노출 중·예약·일시중지) — 확인창 방식은 DB 미리보기(`plan.mode`)가 정한다 */
export function adsConsoleDeleteEndsFirst(status: AdsConsoleStatus): boolean {
  return status === "live" || status === "scheduled" || status === "paused";
}

/** 상태 × 종류 → 버튼 목록 (5-1 순서). */
export function resolveAdsConsoleButtons(input: AdsConsoleMatrixInput): AdsConsoleButton[] {
  const out: AdsConsoleButton[] = [];
  for (const action of ADS_CONSOLE_STATUS_ACTIONS[input.status]) {
    const b = judge(action, input);
    if (b) out.push(b);
  }
  return out;
}

/** 조치 API 판정 — 켜진 버튼이고 API 방식인 조치만 허용. 종료 미리보기 = 종료가 켜져 있을 때. */
export function adsConsoleActionAllowed(
  input: AdsConsoleMatrixInput,
  action: AdsConsoleAction | "preview_end"
): { ok: true } | { ok: false; reasonKey: string } {
  const target: AdsConsoleAction = action === "preview_end" ? "end" : action;
  const b = resolveAdsConsoleButtons(input).find((x) => x.action === target);
  if (!b) return { ok: false, reasonKey: "ads_console_reason_not_allowed_in_status" };
  if (!b.enabled) return { ok: false, reasonKey: b.reasonKey ?? "ads_console_reason_not_allowed_in_status" };
  if (b.mode !== "api") return { ok: false, reasonKey: "ads_console_reason_use_editor" };
  if (action === "preview_end" && !ADS_CONSOLE_KIND_CAPS[input.kind].endRefund) {
    return { ok: false, reasonKey: "ads_console_reason_no_refund" };
  }
  return { ok: true };
}

/** 종료 사유를 고르는 종류 (운영 사유 → 환급 · 광고주 사유 → 0) */
export function adsConsoleEndHasRefundChoice(kind: AdsConsoleKind): boolean {
  return ADS_CONSOLE_KIND_CAPS[kind].endRefund;
}

/**
 * 승인 대기 판정 — 하나뿐인 정의 (광고 현황 「승인 대기」 숫자 · 승인 대기 화면 목록이 같은 함수를 쓴다).
 * 상태 = 승인 대기 ∧ 이 종류가 승인을 받는 종류(5-2 「승인」 칸).
 */
export function isAdsConsoleAwaitingApproval(row: { kind: AdsConsoleKind; status: AdsConsoleStatus }): boolean {
  return row.status === "pending" && ADS_CONSOLE_KIND_CAPS[row.kind].approval;
}
