/**
 * 광고 상세 버튼 판정 표 — 하나뿐인 정의 (설계 plan.html v3 §5-1 · §5-2 · v4 plan-v4.html §5-1·§5-2·§6-3).
 * v4: 버튼 순서는 모든 종류가 같다 — 주 버튼 → 수정 → 일시중지/재개 → 무료 연장 → 복사 … 종료 → 삭제.
 *     그 상태에서 못 하는 버튼은 빼지 않고 흐리게 두고 이유를 단다(종류에 아예 없는 조치만 뺀다).
 *     수정 = 같은 상세 화면 `?edit=1` · 복사 = 운영 광고 전 종류 `/admin/advertising/new?copyFrom=<종류>:<id>` (옛 화면 링크 없음).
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
  AdsConsoleRow,
  AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";
import { adsConsoleCopyHref, adsConsoleEditHref } from "@/lib/admin/ads-console/kinds";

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
  /** 복사: operator = 운영 광고 행만 광고 등록 화면 `?copyFrom=` (설계 v4 §5-1) · none = 운영 광고가 없는 종류(상위노출) */
  copy: "operator" | "none";
};

export const ADS_CONSOLE_KIND_CAPS: Readonly<Record<AdsConsoleKind, AdsConsoleKindCaps>> = {
  // 상위노출: 승인 없음(즉시) · 기간만(수정 = 기간 수정 `admin_promotion_set_end`) · 환급 ○ ·
  // 무료 연장 ○(`admin_promotion_extend_free` · 돈 움직임 없음) · 유료 연장 = 회원 재구매
  trade_promotion: {
    approval: false,
    requestChanges: false,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    extendFree: "api",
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
    extendFree: "api",
    extendPaid: "advertiser",
    copy: "none",
  },
  // 피드 배너 회원 신청: 승인 ○ · 환급 ○ · 무료 연장 ○ · 유료 연장 = 회원 갱신
  feed_member: {
    approval: true,
    // 수정 요청 = 반려(사유 앞 「수정 요청:」 · 보류 포인트 해제 · 회원에게 수정 요청 알림) — 신청 표에 수정 요청 상태가 없다
    requestChanges: true,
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
    copy: "operator",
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
    copy: "operator",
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
    copy: "operator",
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
    copy: "operator",
  },
  // 팝업 운영: 승인 ○ (검토 요청된 운영 팝업 = 승인 대기 · 설계 5-2) · 초안 → 노출 시작 · 복사 ○
  popup_admin: {
    approval: true,
    // 수정 요청 = 반려(사유 앞 「수정 요청:」) — 캠페인 승인 상태에 수정 요청 값이 없다 (not_submitted·pending_review·approved·rejected)
    requestChanges: true,
    start: "api",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "operator",
  },
  // 팝업 매장 신청: 승인 ○ · 환급(매장만 · 다른 Cash 광고와 같은 규칙 — `admin_platform_popup_owner_end_with_refund`) · 제재 ○
  popup_owner: {
    approval: true,
    requestChanges: false,
    start: "none",
    control: "api",
    endRefund: true,
    sanction: true,
    // 돈 낸 광고지만 무료 연장 처리 함수가 없다 — 흐림 + 이유 (새 돈 계산을 만들지 않는다)
    extendFree: "unsupported",
    extendPaid: "none",
    copy: "none",
  },
  // 당겨서 새로고침 광고: 승인 ○ 검토 (설계 5-2) · 초안 → 노출 시작 · 복사 ○
  ptr: {
    approval: true,
    // 수정 요청 = 반려(사유 앞 「수정 요청:」) — 팝업 캠페인과 같은 표
    requestChanges: true,
    start: "api",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "operator",
  },
  // 이벤트 배너(상단): 일시중지·재개·종료 = 이벤트 배포 저장(배너 채널만 · `saveEventDistribution`) · 노출 시작은 이벤트 화면
  event_hero: {
    approval: false,
    requestChanges: false,
    start: "editor",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "operator",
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
    copy: "operator",
  },
  // 인트로: 일시중지·재개·종료 = 인트로 소재 수정 함수(상태 paused·active·ended) · 삭제는 인트로 화면
  intro: {
    approval: false,
    requestChanges: false,
    start: "editor",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "operator",
  },
  // 홈 배너: 일시중지·재개·종료 = 홈 구성 저장(읽은 판 번호로만 · 409 면 멈춤) — 숨김·보임·끝 시각만 바꾼다
  home_banner: {
    approval: false,
    requestChanges: false,
    start: "editor",
    control: "api",
    endRefund: false,
    sanction: false,
    extendFree: "none",
    extendPaid: "none",
    copy: "operator",
  },
};

/**
 * 상태별 버튼 순서 (설계 v4 §5-2 · 모든 종류 같은 순서): 주 버튼 → 수정 → 일시중지/재개 → 무료 연장 → (유료 연장) → 복사 →
 * (수정 요청 · 반려) → (제재 종료) → 종료 → 삭제. 종류에 없는 조치만 빠지고, 그 상태에서 못 하는 조치는 흐림 + 이유.
 */
export const ADS_CONSOLE_STATUS_ACTIONS: Readonly<Record<AdsConsoleStatus, readonly AdsConsoleAction[]>> = {
  draft: ["start", "edit", "pause", "extend_free", "extend_paid", "copy", "end", "delete"],
  pending: ["approve", "edit", "pause", "extend_free", "extend_paid", "copy", "request_changes", "reject", "end", "delete"],
  // 노출 중·예약·일시중지 삭제 = 종료하고 삭제 (`admin_ad_delete` end_and_soft — 기존 종료 함수의 귀책·환급 규칙 + 삭제 표시 · Owner 2026-12-01)
  scheduled: ["edit", "pause", "extend_free", "extend_paid", "copy", "sanction_end", "end", "delete"],
  live: ["edit", "pause", "extend_free", "extend_paid", "copy", "sanction_end", "end", "delete"],
  paused: ["resume", "edit", "extend_free", "extend_paid", "copy", "sanction_end", "end", "delete"],
  ended: ["edit", "pause", "extend_free", "extend_paid", "copy", "end", "delete"],
  rejected: ["edit", "pause", "extend_free", "extend_paid", "copy", "end", "delete"],
  // 삭제됨: 되살리기 + 영구 삭제(「삭제」 조치 · 글자 「영구 삭제」). 영구 삭제 처리 함수가 있는 종류(홈 배너 · 인트로 소재)만 보인다
  // (설계 v4 5-1 「삭제 → 삭제됨 목록 → 되살리기 / 영구 삭제(백업 후)」 · server/extra-delete.ts).
  deleted: ["undelete", "delete"],
};

/** 돈이 움직이는 조치 (누르기 전 금액 미리보기) */
const MONEY_ACTIONS: ReadonlySet<AdsConsoleAction> = new Set(["approve", "reject", "end", "sanction_end", "extend_paid", "delete"]);
/** 사유 필수 (기존 조치 API 의 L2·L3 와 같다) — 수정은 상세 화면 수정 모드(링크)라 여기서 묻지 않는다 */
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

/** 기간 수정(조치 API `edit_period`)을 받는 종류 — 상위노출 (수정 폼이 기간만 고친다 · 설계 5-2 「수정할 수 있는 칸 = 기간」) */
export const ADS_CONSOLE_PERIOD_EDIT_KINDS: ReadonlySet<AdsConsoleKind> = new Set(["trade_promotion", "community_promotion"]);

/**
 * 삭제 종류가 `admin_ad_delete` 밖인 행 (list-model 이 붙인다 · server/extra-delete.ts):
 * 매장 팝업 신청(캠페인 전 · 삭제 표시) · 홈 배너(홈 구성 안 삭제 표시) · 인트로 소재(소재 행 삭제 표시).
 */
export const ADS_CONSOLE_EXTRA_DELETE_KINDS = ["popup_owner_request", "home_banner", "intro_creative"] as const;
export type AdsConsoleExtraDeleteKind = (typeof ADS_CONSOLE_EXTRA_DELETE_KINDS)[number];
export function isAdsConsoleExtraDeleteKind(v: unknown): v is AdsConsoleExtraDeleteKind {
  return typeof v === "string" && (ADS_CONSOLE_EXTRA_DELETE_KINDS as readonly string[]).includes(v);
}

/**
 * 삭제됨에서 「영구 삭제」(백업 후 완전 삭제)를 받는 삭제 종류 — 홈 배너(감사에 배너 원본) · 인트로 소재(감사에 소재 원본).
 * 그 밖 삭제 종류는 영구 삭제 처리 함수가 없어 버튼을 내지 않는다.
 */
export const ADS_CONSOLE_PURGE_DELETE_KINDS: ReadonlySet<string> = new Set(["home_banner", "intro_creative"]);
export function adsConsolePurgeSupported(deleteKind: string | null | undefined): boolean {
  return ADS_CONSOLE_PURGE_DELETE_KINDS.has(String(deleteKind ?? ""));
}

const DANGER_ACTIONS: ReadonlySet<AdsConsoleAction> = new Set(["reject", "end", "sanction_end", "delete"]);
const PRIMARY_ACTIONS: ReadonlySet<AdsConsoleAction> = new Set(["approve", "start", "resume", "undelete"]);

export type AdsConsoleMatrixInput = {
  kind: AdsConsoleKind;
  status: AdsConsoleStatus;
  advertiserClass: AdsConsoleAdvertiserClass;
  /** 광고 id — 수정·복사 주소를 만들 때 (editHref·copyHref 를 주면 그것을 쓴다) */
  id?: string | null;
  /** 원장 결제 상태 (held = 보류 중) */
  payStatus?: string | null;
  /** 원장 삭제 종류 (`admin_ad_delete` kind · 그 밖 `ADS_CONSOLE_EXTRA_DELETE_KINDS`) — 없으면 삭제·되살리기 불가 */
  deleteKind?: string | null;
  /** 정지 주체 — `listing_*` 면 글 상태로 멈춘 것 */
  pausedBy?: string | null;
  /** 수정 주소 (같은 상세 화면 `?edit=1`) */
  editHref?: string | null;
  /** 복사 주소 (`/admin/advertising/new?copyFrom=<종류>:<id>`) */
  copyHref?: string | null;
  /** 팝업 매장 신청 행 원천(popup_request = 캠페인 만들기 전 신청) */
  family?: string | null;
  /**
   * DIPICK 유료 연장 정책 켜짐(`delivery_ad_extension_policy.extension_enabled`) — false 면 유료 연장 버튼을 흐리고 이유를 보인다
   * (광고 감사 2026-12-01: 정책이 꺼진 채 버튼이 켜져 눌러도 늘 실패했다). 모르면(null·undefined) 서버 조치가 다시 판정.
   */
  paidExtensionEnabled?: boolean | null;
};

/** 목록·상세 행 → 판정 입력 (수정·복사 주소 포함) — 목록 · 상세 · 조치 API · 묶음 조치가 같은 함수를 쓴다 */
export function adsConsoleMatrixInputOf(
  row: Pick<AdsConsoleRow, "kind" | "id" | "status" | "advertiserClass" | "payStatus" | "deleteKind" | "pausedBy"> & {
    family?: string | null;
  }
): AdsConsoleMatrixInput {
  return {
    kind: row.kind,
    id: row.id,
    status: row.status,
    advertiserClass: row.advertiserClass,
    payStatus: row.payStatus,
    deleteKind: row.deleteKind,
    pausedBy: row.pausedBy,
    editHref: adsConsoleEditHref({ kind: row.kind, id: row.id }),
    copyHref: adsConsoleCopyHref(row.kind, row.id),
    family: row.family ?? null,
  };
}

/**
 * 수정 요청을 「반려 + 사유 앞 『수정 요청:』」으로 처리하는 종류 — 저장 표에 수정 요청 상태가 없다
 * (feed_ad_requests.status · platform_popup_campaigns.approval_status). DIPICK 배너·매장 홍보는 진짜 수정 요청 상태(CHANGES_REQUESTED)가 있다.
 * 반려와 같은 돈 움직임(피드 배너 회원 신청 = 보류 포인트 해제)이라 돈 미리보기를 보인다.
 */
const REQUEST_CHANGES_AS_REJECT_KINDS: ReadonlySet<AdsConsoleKind> = new Set(["feed_member", "popup_admin", "ptr"]);
export function adsConsoleRequestChangesIsReject(kind: AdsConsoleKind): boolean {
  return REQUEST_CHANGES_AS_REJECT_KINDS.has(kind);
}

function btn(
  action: AdsConsoleAction,
  enabled: boolean,
  reasonKey: string | null,
  mode: "api" | "link" = "api",
  href: string | null = null,
  money: boolean = MONEY_ACTIONS.has(action),
  labelKey: string | null = null
): AdsConsoleButton {
  return {
    action,
    enabled,
    reasonKey: enabled ? null : reasonKey,
    mode,
    href,
    money,
    reasonRequired: mode === "api" && REASON_ACTIONS.has(action),
    tone: DANGER_ACTIONS.has(action) ? "danger" : PRIMARY_ACTIONS.has(action) ? "primary" : "neutral",
    labelKey,
  };
}

/** 수정 폼이 없어 「수정」을 흐리는 종류 → 이유 (설계 v4 · Owner 지시 2026-12-01) */
export const ADS_CONSOLE_EDIT_NO_FORM_REASON: Readonly<Partial<Record<AdsConsoleKind, string>>> = {
  popup_owner: "ads_v4_a_reason_edit_store_popup",
  feed_event: "ads_v4_a_reason_edit_event_screen",
};

const RUNNING: ReadonlySet<AdsConsoleStatus> = new Set(["live", "scheduled", "paused"]);

/** 진행 중이 아니어서 못 하는 조치의 이유 (초안 · 승인 대기 · 종료·반려) */
function notRunningReason(status: AdsConsoleStatus): string {
  if (status === "draft") return "ads_v4_a_reason_not_started";
  if (status === "pending") return "ads_v4_a_reason_pending_first";
  return "ads_v4_a_reason_already_ended";
}

function editHrefOf(input: AdsConsoleMatrixInput): string | null {
  if (input.editHref) return input.editHref;
  return input.id ? adsConsoleEditHref({ kind: input.kind, id: input.id }) : null;
}

function copyHrefOf(input: AdsConsoleMatrixInput): string | null {
  if (input.copyHref) return input.copyHref;
  return input.id ? adsConsoleCopyHref(input.kind, input.id) : null;
}

/** 한 버튼 판정. 이 종류에 없는 조치면 null (보이지 않음). */
function judge(action: AdsConsoleAction, input: AdsConsoleMatrixInput): AdsConsoleButton | null {
  const caps = ADS_CONSOLE_KIND_CAPS[input.kind];
  const held = String(input.payStatus ?? "").toLowerCase() === "held";
  const operator = input.advertiserClass === "operator";
  const running = RUNNING.has(input.status);
  switch (action) {
    case "edit": {
      const href = editHrefOf(input);
      // 수정 폼이 없는 종류 — 매장 유료 팝업은 수정 요청으로, 이벤트 피드 배너(고객 화면에 안 나옴)는 이벤트 화면에서
      const noFormReason = ADS_CONSOLE_EDIT_NO_FORM_REASON[input.kind];
      if (noFormReason) return btn("edit", false, noFormReason, "link");
      if (input.status === "ended" || input.status === "rejected") return btn("edit", false, "ads_v4_a_reason_edit_ended", "link", href);
      // 광고주 신청을 승인 전에 운영자가 고치지 않는다 — 수정 요청으로 돌려보낸다
      if (input.status === "pending" && !operator) return btn("edit", false, "ads_v4_a_reason_edit_pending", "link", href);
      return href ? btn("edit", true, null, "link", href) : btn("edit", false, "ads_console_reason_no_editor", "link");
    }
    case "start":
      if (caps.start === "none") return null;
      // 이벤트·인트로·홈 배너는 수정에서 기간·켜기를 정한다
      if (caps.start === "editor") return btn("start", false, "ads_v4_a_reason_start_in_edit", "link", editHrefOf(input));
      return btn("start", true, null);
    case "approve":
    case "reject":
      if (!caps.approval) return null;
      if (action === "approve" && adsConsoleApprovalFundingMissing(input))
        return btn("approve", false, "ads_console_reason_funding_not_secured");
      return btn(action, true, null);
    case "request_changes":
      if (!caps.approval) return null;
      if (!caps.requestChanges) return btn(action, false, "ads_console_reason_request_changes_unsupported");
      return btn(action, true, null, "api", null, adsConsoleRequestChangesIsReject(input.kind));
    case "end":
      if (caps.control === "none") return null;
      if (input.status === "pending") {
        if (!caps.approval) return null;
        return btn("end", false, "ads_console_reason_pending_use_reject");
      }
      if (!running) return btn("end", false, notRunningReason(input.status));
      return btn("end", true, null);
    case "pause":
    case "resume":
      if (caps.control === "none") return null;
      if (action === "pause" && input.status !== "live" && input.status !== "scheduled")
        return btn("pause", false, notRunningReason(input.status));
      if (action === "resume" && input.status !== "paused") return btn("resume", false, notRunningReason(input.status));
      if (action === "resume" && String(input.pausedBy ?? "").startsWith("listing_"))
        return btn("resume", false, "ads_console_reason_paused_by_listing");
      return btn(action, true, null);
    case "sanction_end":
      if (!caps.sanction || operator) return null;
      if (!running) return btn("sanction_end", false, notRunningReason(input.status));
      return btn("sanction_end", true, null);
    case "extend_free":
      // 운영 광고(돈 없음)는 기간을 수정에서 직접 고친다 — 버튼은 흐림으로 남긴다 (설계 v4 §6-3)
      if (caps.extendFree === "none" || operator) return btn("extend_free", false, "ads_v4_a_reason_extend_operator");
      if (caps.extendFree === "unsupported") return btn("extend_free", false, "ads_console_reason_extend_unsupported");
      if (input.status !== "live" && input.status !== "scheduled")
        return btn("extend_free", false, input.status === "paused" ? "ads_v4_a_reason_extend_paused" : notRunningReason(input.status));
      return btn("extend_free", true, null);
    case "extend_paid":
      if (caps.extendPaid === "none" || operator) return null;
      if (caps.extendPaid === "advertiser") return btn("extend_paid", false, "ads_console_reason_extend_paid_by_advertiser");
      if (caps.extendPaid === "unsupported") return btn("extend_paid", false, "ads_console_reason_extend_unsupported");
      if (input.status !== "live" && input.status !== "scheduled")
        return btn("extend_paid", false, input.status === "paused" ? "ads_v4_a_reason_extend_paused" : notRunningReason(input.status));
      if (input.paidExtensionEnabled === false) return btn("extend_paid", false, "ads_console_reason_extend_paid_policy_off");
      return btn("extend_paid", true, null);
    case "copy": {
      // 운영 광고 전 종류 — 광고 등록 화면이 원본 값을 채우고 초안으로 저장한다 (회원·매장 광고는 복사 없음)
      if (caps.copy === "none" || !operator) return null;
      const href = copyHrefOf(input);
      return href ? btn("copy", true, null, "link", href) : btn("copy", false, "ads_console_reason_copy_unsupported", "link");
    }
    case "delete": {
      if (input.status === "deleted") {
        // 영구 삭제 — 처리 함수가 있는 종류만 (없는 종류는 버튼 없음)
        if (!adsConsolePurgeSupported(input.deleteKind)) return null;
        return btn("delete", true, null, "api", null, false, "ads_v4_a_action_purge");
      }
      if (input.status === "pending") {
        if (!caps.approval) return null;
        // 돈이 묶여 있거나 승인 대기면 먼저 반려 (반려가 보류 돈을 돌려준다)
        return held
          ? btn("delete", false, "ads_console_reason_held_reject_first")
          : btn("delete", false, "ads_console_reason_pending_use_reject");
      }
      if (!input.deleteKind) return btn("delete", false, "ads_console_reason_no_delete");
      if (held) return btn("delete", false, "ads_console_reason_held_reject_first");
      // 매장 팝업 신청(캠페인 전) — 결제 확보된 신청은 반려(환불)가 먼저 (`admin_ad_delete_extra` payment_held 와 같다)
      if (input.deleteKind === "popup_owner_request" && String(input.payStatus ?? "").toLowerCase() === "paid")
        return btn("delete", false, "ads_console_reason_popup_request_funded");
      return btn(
        "delete",
        true,
        null,
        "api",
        null,
        MONEY_ACTIONS.has("delete"),
        adsConsoleDeleteEndsFirst(input.status) ? "ads_v4_a_action_end_and_delete" : null
      );
    }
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

/** 상태 × 종류 → 버튼 목록 (v4 §5-2 순서). */
export function resolveAdsConsoleButtons(input: AdsConsoleMatrixInput): AdsConsoleButton[] {
  const out: AdsConsoleButton[] = [];
  for (const action of ADS_CONSOLE_STATUS_ACTIONS[input.status]) {
    const b = judge(action, input);
    if (b) out.push(b);
  }
  return out;
}

/**
 * 수정 저장 허용 — 「수정」 버튼이 켜져 있을 때만 (수정 저장 API 가 같은 판정을 쓴다).
 * 상위노출 기간 수정(`edit_period`)도 이 판정 + 기간 수정 종류일 때만.
 */
export function adsConsoleEditAllowed(input: AdsConsoleMatrixInput): { ok: true } | { ok: false; reasonKey: string } {
  const b = resolveAdsConsoleButtons(input).find((x) => x.action === "edit");
  if (!b) return { ok: false, reasonKey: "ads_console_reason_not_allowed_in_status" };
  if (!b.enabled) return { ok: false, reasonKey: b.reasonKey ?? "ads_console_reason_not_allowed_in_status" };
  return { ok: true };
}

/** 조치 API 판정 — 켜진 버튼이고 API 방식인 조치만 허용. 종료 미리보기 = 종료가 켜져 있을 때 · 기간 수정 = 수정이 켜진 상위노출. */
export function adsConsoleActionAllowed(
  input: AdsConsoleMatrixInput,
  action: AdsConsoleAction | "preview_end" | "edit_period"
): { ok: true } | { ok: false; reasonKey: string } {
  if (action === "edit_period") {
    if (!ADS_CONSOLE_PERIOD_EDIT_KINDS.has(input.kind)) return { ok: false, reasonKey: "ads_console_reason_not_allowed_in_status" };
    return adsConsoleEditAllowed(input);
  }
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
