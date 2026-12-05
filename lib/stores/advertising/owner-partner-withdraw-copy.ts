import { formatDeliveryAdPhpMinor } from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import type { MessageKey } from "@/lib/i18n/messages";

/**
 * Partner 가입 신청 취소(P5) 문구 — 디픽 재감사 D6 (2026-12-06).
 * 확인창: 결제(Cash 펀딩 SECURED)가 있으면 그 금액을 Cash 로 돌려준다고, 없으면(옛 행·이미 환불) 돌려줄 이용료가 없다고.
 * 완료: 서버가 실제로 돌려준 `amountMinor` 를 정수 페소로.
 */
export type PartnerWithdrawCopy = { key: MessageKey; params?: { amount: string } };

export function resolvePartnerWithdrawConfirmCopy(input: {
  fundingSecured: boolean | null | undefined;
  feeMinor: number | null | undefined;
}): PartnerWithdrawCopy {
  if (input.fundingSecured === true && input.feeMinor != null && Number.isInteger(input.feeMinor) && input.feeMinor > 0) {
    return { key: "owner_ads_partner_withdraw_confirm_body", params: { amount: formatDeliveryAdPhpMinor(input.feeMinor) } };
  }
  // 결제 상태를 읽지 못함(null) — 돌려준다/안 돌려준다 단정하지 않는다
  if (input.fundingSecured == null) return { key: "owner_ads_partner_withdraw_confirm_body_unknown" };
  return { key: "owner_ads_partner_withdraw_confirm_body_no_refund" };
}

export function resolvePartnerWithdrawDoneCopy(amountMinor: number | null | undefined): PartnerWithdrawCopy {
  if (amountMinor != null && Number.isInteger(amountMinor) && amountMinor > 0) {
    return { key: "owner_ads_partner_withdraw_done_refund", params: { amount: formatDeliveryAdPhpMinor(amountMinor) } };
  }
  return { key: "owner_ads_partner_withdraw_done" };
}
