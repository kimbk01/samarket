/**
 * 광고 돈 미리보기 — 승인 대기 목록 · 광고 상세(승인·반려 확인창 · 결제·환불 칸) · 유료 연장이 같은 함수를 쓴다
 * (설계 plan.html v3 §1·§3·§5-1 「누르기 전에 금액 미리보기 후 확인」).
 * 새 돈 계산 없음 — 행의 결제 단위·금액·결제 상태(원장 값)를 읽어 「승인하면 / 반려하면」 무엇이 움직이는지만 고른다.
 * 금액 표시는 `formatAdsConsoleMoney`(→ `lib/currency/currency-display-contract.ts`) 하나만.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleCurrency } from "@/lib/admin/ads-console/types";
import { formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";

/** 승인 대기 행의 돈 움직임 종류 */
export type ApprovalMoneyEffect =
  /** 보류 포인트 → 차감 확정 */
  | "point_capture"
  /** 보류 포인트 → 보류 해제 */
  | "point_release"
  /** 이미 차감된 Cash → 반려하면 전액 환불 */
  | "cash_refund_full"
  /** 이미 차감됨 — 승인해도 돈이 더 움직이지 않음 */
  | "already_paid"
  /**
   * Cash 결제 확보 전(미결제) — 승인 때 돈이 움직이지 않고, 처리 함수가 승인을 거부한다
   * (배달 광고: `delivery_ad_campaign_funding_allows_active` 없으면 `funding_required` · 20270604140000 ·
   *  매장 팝업 신청: `payment_status !== "funded"` 면 `payment_not_funded` · lib/platform-popup/owner-request-approve.ts).
   * 승인 버튼도 판정 표(`action-matrix.ts`)에서 흐림.
   */
  | "funding_required"
  /** 돈 움직임 없음 (운영 광고·무료) */
  | "none";

export type ApprovalMoneyPreview = {
  currency: AdsConsoleCurrency;
  amount: number | null;
  approve: ApprovalMoneyEffect;
  reject: ApprovalMoneyEffect;
};

/**
 * 결제 칸 → 승인·반려 때 돈 움직임 (설계 5-1 「승인 대기」 줄).
 * 포인트 보류(held) = 승인 차감 확정 / 반려 보류 해제 · Cash 결제됨(paid) = 승인 그대로 / 반려 Cash 전액 환불 ·
 * Cash 미결제(unpaid) = 승인할 수 없음(결제 확보 전) / 반려해도 돈 움직임 없음. 승인 때 Cash 를 차감하는 경로는 없다.
 */
export function approvalMoneyPreview(input: {
  currency: AdsConsoleCurrency;
  payAmount: number | null;
  payStatus: string | null | undefined;
}): ApprovalMoneyPreview {
  const { currency, payAmount } = input;
  const payStatus = String(input.payStatus ?? "");
  const base = { currency, amount: payAmount };
  if (currency === "point") {
    if (payStatus === "held") return { ...base, approve: "point_capture", reject: "point_release" };
    if (payStatus === "paid") return { ...base, approve: "already_paid", reject: "none" };
    return { ...base, approve: "none", reject: "none" };
  }
  if (currency === "cash") {
    if (payStatus === "paid" || payStatus === "held") return { ...base, approve: "already_paid", reject: "cash_refund_full" };
    if (payStatus === "unpaid") return { ...base, approve: "funding_required", reject: "none" };
    return { ...base, approve: "none", reject: "none" };
  }
  return { currency: "free", amount: null, approve: "none", reject: "none" };
}

const APPROVE_EFFECT_KEY: Record<ApprovalMoneyEffect, MessageKey> = {
  point_capture: "ads_console_c2_money_approve_point_capture",
  point_release: "ads_console_c2_money_none",
  cash_refund_full: "ads_console_c2_money_none",
  already_paid: "ads_console_c2_money_approve_already_paid",
  funding_required: "ads_console_c2_money_approve_funding_required",
  none: "ads_console_c2_money_none",
};
const REJECT_EFFECT_KEY: Record<ApprovalMoneyEffect, MessageKey> = {
  point_capture: "ads_console_c2_money_none",
  point_release: "ads_console_c2_money_reject_point_release",
  cash_refund_full: "ads_console_c2_money_reject_cash_refund",
  already_paid: "ads_console_c2_money_none",
  funding_required: "ads_console_c2_money_none",
  none: "ads_console_c2_money_none",
};

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * 승인·반려·수정 요청 한 줄 (확인창 설명 · 목록 돈 칸 · 상세 결제·환불 칸 공용).
 * `requestChangesAsReject` = 수정 요청을 반려로 처리하는 종류(`adsConsoleRequestChangesIsReject`) — 반려와 같은 돈 움직임을 함께 보인다.
 */
export function approvalMoneyLine(
  preview: ApprovalMoneyPreview,
  action: "approve" | "reject" | "request_changes",
  t: Translate,
  language: "ko" | "en",
  opts?: { requestChangesAsReject?: boolean }
): string {
  if (action === "request_changes") {
    if (!opts?.requestChangesAsReject) return t("ads_console_c2_money_request_changes");
    return `${t("ads_console_c2_money_request_changes_as_reject")} ${approvalMoneyLine(preview, "reject", t, language)}`;
  }
  const effect = action === "approve" ? preview.approve : preview.reject;
  const key = action === "approve" ? APPROVE_EFFECT_KEY[effect] : REJECT_EFFECT_KEY[effect];
  if (key === "ads_console_c2_money_none" || key === "ads_console_c2_money_approve_funding_required") return t(key);
  const amount = formatAdsConsoleMoney(preview.currency, preview.amount, language);
  if (amount == null) return t("ads_console_c2_money_unknown");
  return t(key, { amount });
}

/**
 * 유료 연장 미리보기 (DIPICK 배너·매장 홍보 · Cash) — 연장 정책 하루 금액 × 일수.
 * 실제 차감은 처리 함수(`adminExtendDeliveryAdCampaign` → `calculateDeliveryAdExtensionQuote`)가 Partner 할인까지 계산한다 —
 * 화면은 할인 전 금액을 「최대」로 보인다. 정책 값이 없으면 null(「확인 못 함」).
 */
export function paidExtendPreviewMinor(dayPriceMinor: number | null | undefined, days: number): number | null {
  const p = Number(dayPriceMinor);
  if (dayPriceMinor == null || !Number.isFinite(p) || p <= 0) return null;
  if (!Number.isInteger(days) || days < 1) return null;
  return Math.round(p * days);
}
