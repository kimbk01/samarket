/**
 * 광고 콘솔 화면 표시 — 문구 키 · 돈 표시(`currency-display-contract` 만) · 기간 (클라이언트 안전, 서버 모듈 import 없음).
 */
import type { MessageKey } from "@/lib/i18n/messages";
import { ADS_CONSOLE_OUT_OF_SCOPE_ERROR, ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY } from "@/lib/admin/ads-console/action-scope";
import { CURRENCY_DISPLAY_LABELS, formatCurrencyAmount } from "@/lib/currency/currency-display-contract";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adLocationLabel } from "@/lib/admin/ads-ledger/ad-location-label";
import type {
  AdsConsoleAction,
  AdsConsoleAdvertiserClass,
  AdsConsoleCurrency,
  AdsConsoleDomain,
  AdsConsoleKindGroup,
  AdsConsoleRow,
  AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";

export const adsConsoleGroupKey = (g: AdsConsoleKindGroup) => `ads_console_group_${g}` as MessageKey;
export const adsConsoleStatusKey = (s: AdsConsoleStatus) => `ads_console_status_${s}` as MessageKey;
export const adsConsoleActionKey = (a: AdsConsoleAction) => `ads_console_action_${a}` as MessageKey;
export const adsConsoleClassKey = (c: AdsConsoleAdvertiserClass) => `ads_console_class_${c}` as MessageKey;
export const adsConsoleDomainKey = (d: AdsConsoleDomain) => `ads_console_domain_${d}` as MessageKey;
export const adsConsoleCurrencyKey = (c: AdsConsoleCurrency) => `ads_console_currency_${c}` as MessageKey;

/** 금액 — 포인트 `1,500P` · Cash `₱1,500.00 Cash` (Cash 는 minor) · 무료/없음 = null */
export function formatAdsConsoleMoney(currency: AdsConsoleCurrency, amount: number | null | undefined, language: "ko" | "en"): string | null {
  if (amount == null || currency === "free") return null;
  if (currency === "point") return formatCurrencyAmount({ currency: "point", amount, compactPoint: true });
  return `${formatCurrencyAmount({ currency: "cash", amount, isMinor: true })} ${CURRENCY_DISPLAY_LABELS.cash[language]}`;
}

/** 기간 (PHT) — 「11-30 22:41 ~ 12-14 22:41」 · 끝이 없으면 「제한 없음」 키를 화면이 붙인다 */
export function formatAdsConsolePeriod(startAt: string | null, endAt: string | null): { start: string | null; end: string | null } {
  const f = (v: string | null) => (v ? formatAdminManilaDateTime(v) : null);
  return { start: f(startAt), end: f(endAt) };
}

/** 나오는 곳 — 원장 위치 문구 함수 그대로 (홈 배너는 「홈 배너 n번째」 대신 종류 이름) */
export function adsConsoleLocationLabel(row: Pick<AdsConsoleRow, "kind" | "locationKey" | "locationTarget" | "locationTargetName">, ko: boolean): string | null {
  if (row.kind === "home_banner") return null;
  return adLocationLabel(
    { kind: row.kind, locationKey: row.locationKey, locationTarget: row.locationTarget, locationTargetName: row.locationTargetName },
    ko
  );
}

/** 결제 상태 문구 키 */
export function adsConsolePayStatusKey(payStatus: string): MessageKey {
  switch (payStatus) {
    case "paid":
      return "ads_console_pay_paid" as MessageKey;
    case "held":
      return "ads_console_pay_held" as MessageKey;
    case "refunded":
      return "ads_console_pay_refunded" as MessageKey;
    case "partial_refund":
      return "ads_console_pay_partial_refund" as MessageKey;
    case "unpaid":
      return "ads_console_pay_unpaid" as MessageKey;
    default:
      return "ads_console_pay_none" as MessageKey;
  }
}

/** 상태 배지 색 */
export function adsConsoleStatusTone(s: AdsConsoleStatus): "neutral" | "waiting" | "progress" | "success" | "warning" | "danger" {
  switch (s) {
    case "pending":
      return "waiting";
    case "live":
      return "success";
    case "scheduled":
      return "progress";
    case "paused":
      return "warning";
    case "rejected":
    case "deleted":
      return "danger";
    default:
      return "neutral";
  }
}

/** 이력 줄의 처리 이름 — 감사 기록 코드(`feed_ad_campaign.start` 등) → 사전의 처리 이름 키 (코드를 화면에 그대로 쓰지 않는다) */
export type AdsConsoleHistoryVerb =
  | "approve"
  | "reject"
  | "request_changes"
  | "review"
  | "start"
  | "pause"
  | "resume"
  | "end"
  | "sanction_end"
  | "extend"
  | "delete"
  | "undelete"
  | "copy"
  | "create"
  | "update"
  | "submit"
  | "cancel"
  | "status_change"
  | "publish"
  | "other";

export function adsConsoleHistoryVerb(code: string | null | undefined): AdsConsoleHistoryVerb {
  const raw = String(code ?? "").trim().toLowerCase();
  const last = raw.includes(".") ? raw.slice(raw.lastIndexOf(".") + 1) : raw;
  if (!last) return "other";
  if (last.includes("sanction")) return "sanction_end";
  if (last.includes("undelete") || last.includes("restore")) return "undelete";
  if (last.includes("approve")) return "approve";
  if (last.includes("reject")) return "reject";
  if (last.includes("revision_required") || last.includes("request_changes")) return "request_changes";
  if (last === "start_review" || last.includes("review")) return "review";
  if (last.includes("pause")) return "pause";
  if (last.includes("resume")) return "resume";
  if (last.includes("extend")) return "extend";
  if (last === "end" || last.includes("end_") || last.includes("terminate") || last.includes("force_end")) return "end";
  if (last.includes("delete")) return "delete";
  if (last.includes("copy")) return "copy";
  if (last.includes("create")) return "create";
  if (last.includes("submit")) return "submit";
  if (last.includes("cancel")) return "cancel";
  if (last.includes("transition")) return "status_change";
  if (last.includes("publish")) return "publish";
  if (last === "start" || last.includes("activate")) return "start";
  if (last.includes("update") || last.includes("change") || last.includes("replace") || last.includes("reorder") || last.includes("upload"))
    return "update";
  return "other";
}

export const adsConsoleHistoryActionKey = (code: string | null | undefined) =>
  `ads_console_history_action_${adsConsoleHistoryVerb(code)}` as MessageKey;

/** 종류 → 결제 단위 (제재 기록 환급 칸 등 행 결제 칸이 없는 곳) — 상위노출·피드 배너 = 포인트 · DIPICK·매장 팝업 = Cash · 그 밖 = 무료 */
export function adsConsoleCurrencyOfKind(kind: string): AdsConsoleCurrency {
  if (kind === "trade_promotion" || kind === "community_promotion" || kind === "feed_member") return "point";
  if (kind === "delivery_banner" || kind === "delivery_sponsored" || kind === "popup_owner") return "cash";
  return "free";
}

/** 광고주 이름 (운영자 · 이름 없는 회원/매장) — 목록·상세·승인 대기 같은 규칙 */
export function adsConsoleAdvertiserNameKey(
  row: Pick<AdsConsoleRow, "advertiserClass" | "advertiserName">
): { name: string } | { key: MessageKey } {
  if (row.advertiserName) return { name: row.advertiserName };
  if (row.advertiserClass === "operator") return { key: "ads_console_advertiser_operator" as MessageKey };
  return { key: (row.advertiserClass === "store" ? "ads_console_c2_store_unnamed" : "ads_console_c2_adv_unnamed") as MessageKey };
}

/**
 * 조치 API 실패 해석 — 409 `action_not_allowed` 는 판정 표의 이유 문구 키(`reasonKey`)를 보이고 다시 읽는다
 * (다른 사람이 먼저 처리했거나 결제 상태가 바뀌어 버튼 판정이 달라진 경우). 그 밖 실패는 오류 코드 그대로.
 */
const ADS_CONSOLE_ERROR_REASON_KEY: Readonly<Record<string, MessageKey>> = {
  extend_cap_exceeded: "ads_v4_a_reason_extend_cap_full" as MessageKey,
  operator_use_edit: "ads_v4_a_reason_extend_operator" as MessageKey,
  // 범위판 조치가 범위 밖 광고에 닿음 (정보 공유 5단계 D1 · 403)
  [ADS_CONSOLE_OUT_OF_SCOPE_ERROR]: ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
};

/**
 * 피드 배너 회원 신청 승인 — 같은 순간 다른 승인이 마지막 자리를 가져가(또는 이미 가득 차) 승인되지 않았고,
 * 신청은 승인 대기로 남고 보류 포인트는 그대로인 경우(`capacity_full` + `holdKept: true`, FB-P09) → 안내 키.
 * 그 밖(환급하고 닫힌 경우 `holdKept: false` 포함)은 null — 기존 실패 안내를 쓴다. 마무리 R1.
 */
export function adsConsoleApproveHoldKeptMessageKey(body: Record<string, unknown> | null | undefined): MessageKey | null {
  if (!body || body.error !== "capacity_full" || body.holdKept !== true) return null;
  return "ads_console_feed_approve_hold_kept";
}

export function adsConsoleActionFailureOf(
  status: number,
  body: Record<string, unknown>
): { code: string; reasonKey: MessageKey | null; reload: boolean } {
  const error = typeof body.error === "string" && body.error ? body.error : null;
  const reasonKey =
    typeof body.reasonKey === "string" && body.reasonKey.startsWith("ads_console_reason_") ? (body.reasonKey as MessageKey) : null;
  if (status === 409 && error === "action_not_allowed") {
    return { code: error, reasonKey, reload: true };
  }
  // 처리 함수가 돌려준 막힘 코드 → 이유 문구 (광고 설계 v4 G3: 무료 연장 누적 상한 · 운영 광고는 수정에서 기간)
  const codeReason = error ? ADS_CONSOLE_ERROR_REASON_KEY[error] : undefined;
  if (codeReason) return { code: error!, reasonKey: codeReason, reload: status === 409 };
  return { code: error ?? reasonKey ?? `http_${status}`, reasonKey: null, reload: status === 409 };
}

/**
 * 광고 상세 그림 틀 — 종류·나오는 곳별 (앱 그림 규격과 같다):
 * 라운지 피드 배너 = 휴대폰용 2:1 · 넓은 화면용 3.6:1 (`FEED_AD_COMMUNITY_CREATIVE_SPECS`) ·
 * 마켓 피드 배너 = 3:1 한 장 (`FEED_AD_RECOMMENDED_UPLOAD`) · 그 밖 종류 = 기기별 미리보기.
 */
export function adsConsoleCreativeFrames(row: Pick<AdsConsoleRow, "kind" | "domain">): ReadonlyArray<"mobile" | "wide" | "market" | "phone" | "tablet" | "pc"> {
  if (row.kind === "feed_member" || row.kind === "feed_admin" || row.kind === "feed_event") return row.domain === "trade" ? ["market"] : ["mobile", "wide"];
  return ["phone", "tablet", "pc"];
}

/**
 * 연결 없음 (그림만) — 라운지 피드 배너 `destination_type = 'none'` (DS-3 예외 · Owner 2026-12-01).
 * 원장 연결 칸은 `type:id` 를 붙여 내보낸다(`none:`) — 그 값과 `none` 둘 다 그림만으로 본다.
 */
export function adsConsoleDestinationIsImageOnly(destination: string | null | undefined): boolean {
  const v = String(destination ?? "").trim().toLowerCase();
  return v === "none" || v === "none:";
}
