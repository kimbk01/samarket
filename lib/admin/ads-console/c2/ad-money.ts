/**
 * 광고 어드민 C2 — 돈 표시 · 승인 대기 돈 미리보기 (설계 plan.html v3 §1·§3·§5-1).
 * 표시는 `lib/currency/currency-display-contract.ts` 만 쓴다 (포인트 `1,500P` · Cash `₱1,500.00 Cash`).
 * 새 돈 계산 없음 — 원장 행의 결제 단위·금액·결제 상태를 그대로 읽어 「승인하면 / 반려하면」 무엇이 움직이는지만 고른다.
 */
import { formatCurrencyAmount } from "@/lib/currency/currency-display-contract";

export type AdMoneyCurrency = "POINT" | "BUSINESS_CASH" | "NONE";

/** 포인트 = 개수 · Cash = minor(센타보) */
export function formatAdMoney(currency: AdMoneyCurrency, amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(Number(amount))) return "—";
  const n = Math.abs(Math.trunc(Number(amount)));
  if (currency === "POINT") return formatCurrencyAmount({ currency: "point", amount: n, compactPoint: true });
  if (currency === "BUSINESS_CASH") return `${formatCurrencyAmount({ currency: "cash", amount: n, isMinor: true })} Cash`;
  return "—";
}

/** 승인 대기 행의 돈 움직임 종류 — 화면 문구 키는 컴포넌트가 고른다 */
export type ApprovalMoneyEffect =
  /** 보류 포인트 → 차감 확정 */
  | "point_capture"
  /** 보류 포인트 → 보류 해제 */
  | "point_release"
  /** 이미 차감된 Cash → 반려하면 전액 환불 */
  | "cash_refund_full"
  /** 이미 차감됨 — 승인해도 돈이 더 움직이지 않음 */
  | "already_paid"
  /** 승인 때 Cash 차감 (아직 미결제) */
  | "cash_capture"
  /** 돈 움직임 없음 (운영 광고·무료) */
  | "none";

export type ApprovalMoneyPreview = {
  currency: AdMoneyCurrency;
  amount: number | null;
  approve: ApprovalMoneyEffect;
  reject: ApprovalMoneyEffect;
};

/**
 * 원장 결제 칸 → 승인·반려 때 돈 움직임 (설계 5-1 「승인 대기」 줄).
 * 포인트 보류(held) = 승인 차감 확정 / 반려 보류 해제 · Cash 결제됨(paid) = 승인 그대로 / 반려 Cash 전액 환불.
 * 원장이 모르는 결제 상태는 「없음」으로 두지 않고 화면이 「확인 못 함」을 쓰도록 amount=null 을 유지한다.
 */
export function approvalMoneyPreview(input: {
  payCurrency: AdMoneyCurrency;
  payAmount: number | null;
  payStatus: string;
}): ApprovalMoneyPreview {
  const { payCurrency, payAmount, payStatus } = input;
  const base = { currency: payCurrency, amount: payAmount };
  if (payCurrency === "POINT") {
    if (payStatus === "held") return { ...base, approve: "point_capture", reject: "point_release" };
    if (payStatus === "paid") return { ...base, approve: "already_paid", reject: "none" };
    return { ...base, approve: "none", reject: "none" };
  }
  if (payCurrency === "BUSINESS_CASH") {
    if (payStatus === "paid" || payStatus === "held") return { ...base, approve: "already_paid", reject: "cash_refund_full" };
    if (payStatus === "unpaid") return { ...base, approve: "cash_capture", reject: "none" };
    return { ...base, approve: "none", reject: "none" };
  }
  return { currency: "NONE", amount: null, approve: "none", reject: "none" };
}
