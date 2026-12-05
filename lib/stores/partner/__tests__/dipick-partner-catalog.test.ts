/**
 * 디픽 파트너 문구 — 카탈로그 값 시험 (P5·P11·P13) + 금액 계산 미사용 구조 확인 (P9).
 * 설계: docs/audit/dipick-audit-2026-12-05/design-partner.md
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { storePartnerAgreementMessages as P } from "@/lib/i18n/catalog/store-partner-agreement";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("P11 서약 문구 — 약관 용어 「판매 수수료」·「조리를 시작하는 주문」", () => {
  it("ko 에 「배달 수수료」·「다음날 주문부터」 없음", () => {
    expect(P.ko.partner_free_until_line).not.toContain("배달 수수료");
    expect(P.ko.partner_free_until_line).toContain("판매 수수료");
    expect(P.ko.partner_fee_after_free_line).not.toContain("다음날 주문부터");
    expect(P.en.partner_free_until_line).not.toMatch(/delivery fee/i);
  });
});

describe("P9 서약 화면 — 표시만, 금액 계산 없음 (구조 확인)", () => {
  it("기본 수수료·고정 수수료 키가 있고 서약 파일은 수수료 계산 함수를 쓰지 않는다", () => {
    expect(P.ko.partner_fee_default_line).toContain("기본 수수료");
    expect(P.ko.partner_fee_fixed_line).toContain("{amount}");
    const src = read("components/stores/partner/StorePartnerPledgeFields.tsx");
    expect(src).not.toMatch(/computeStoreSaleCommission/);
    expect(src).toMatch(/offer\.feeScope === "default"/);
    expect(src).toMatch(/offer\.fixedFeePhpAfter/);
  });
});

describe("P13 입점 계약 영어 제목 ≠ Partner 멤버십", () => {
  it("en owner_partner_title = Listing agreement", () => {
    expect(P.en.owner_partner_title).toBe("Listing agreement");
  });
});
