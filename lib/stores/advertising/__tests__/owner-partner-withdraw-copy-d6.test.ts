/**
 * D6 (디픽 재감사 2026-12-06) — 신청 취소 확인창·완료 문구: 결제 있으면 금액 + Cash 환불, 없으면 「돌려드릴 이용료가 없어요」,
 * 완료는 서버 amountMinor 를 정수 페소로.
 */
import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/messages";
import {
  resolvePartnerWithdrawConfirmCopy,
  resolvePartnerWithdrawDoneCopy,
} from "@/lib/stores/advertising/owner-partner-withdraw-copy";

const render = (c: ReturnType<typeof resolvePartnerWithdrawConfirmCopy>, lang: "ko" | "en") =>
  translate(lang, c.key, c.params);

describe("D6 확인창", () => {
  it("결제 확보 → 금액(정수 페소) + Cash 환불 문구", () => {
    const c = resolvePartnerWithdrawConfirmCopy({ fundingSecured: true, feeMinor: 150000 });
    expect(c.key).toBe("owner_ads_partner_withdraw_confirm_body");
    expect(c.params?.amount).toBe("₱1,500");
    expect(render(c, "ko")).toContain("₱1,500");
    expect(render(c, "en")).toContain("₱1,500");
  });
  it("결제 없음(옛 행·이미 환불) → 돌려드릴 이용료 없음, 빈 금액 없음", () => {
    const c = resolvePartnerWithdrawConfirmCopy({ fundingSecured: false, feeMinor: null });
    expect(c.key).toBe("owner_ads_partner_withdraw_confirm_body_no_refund");
    expect(render(c, "ko")).not.toContain("{amount}");
  });
  it("결제 상태 읽기 실패(null) → 단정하지 않는 문구", () => {
    expect(resolvePartnerWithdrawConfirmCopy({ fundingSecured: undefined, feeMinor: undefined }).key).toBe(
      "owner_ads_partner_withdraw_confirm_body_unknown"
    );
  });
});

describe("D6 완료", () => {
  it("환불액 > 0 → 금액 표시", () => {
    const c = resolvePartnerWithdrawDoneCopy(12000);
    expect(c.key).toBe("owner_ads_partner_withdraw_done_refund");
    expect(render(c, "ko")).toContain("₱120");
  });
  it("환불 0 → 취소만 안내", () => {
    expect(resolvePartnerWithdrawDoneCopy(0).key).toBe("owner_ads_partner_withdraw_done");
  });
});
