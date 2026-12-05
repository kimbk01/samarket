/**
 * 디픽 파트너 P2·P3·P6·P9 순수 함수 — 설계 docs/audit/dipick-audit-2026-12-05/design-partner.md
 */
import { describe, expect, it } from "vitest";
import {
  agreementMatchesTaxonomy,
  normalizeStorePartnerAgreementRow,
  parsePartnerFeeResult,
  resolvePartnerConsentNeed,
  STORE_PARTNER_AGREEMENT_SELECT,
  STORE_PARTNER_AGREEMENT_SOURCES,
} from "@/lib/stores/partner/store-partner-agreement-contract";
import { partnerMembershipDiscountEligible } from "@/lib/stores/advertising/delivery-ad-commercial-contract";

const ag = (over: Partial<{ documentVersion: string; storeCategoryId: string | null; storeTopicId: string | null }> = {}) => ({
  documentVersion: "1.0",
  storeCategoryId: "cat-1",
  storeTopicId: "top-1",
  ...over,
});

describe("P2 resolvePartnerConsentNeed", () => {
  const base = { storeKind: "real", currentVersion: "1.0", storeCategoryId: "cat-1", storeTopicId: "top-1" };
  it("샘플·시험 매장 → null (카드 없음)", () => {
    expect(resolvePartnerConsentNeed({ ...base, storeKind: "sample", agreements: [] })).toBeNull();
    expect(resolvePartnerConsentNeed({ ...base, storeKind: "test", agreements: [] })).toBeNull();
  });
  it("게시본 없음 → null", () => {
    expect(resolvePartnerConsentNeed({ ...base, currentVersion: null, agreements: [] })).toBeNull();
  });
  it("동의 0건 → first", () => {
    expect(resolvePartnerConsentNeed({ ...base, agreements: [] })).toBe("first");
  });
  it("옛 버전만 → new_version", () => {
    expect(resolvePartnerConsentNeed({ ...base, currentVersion: "1.1", agreements: [ag()] })).toBe("new_version");
  });
  it("현재 버전이지만 업종 다름 → taxonomy_changed · 같으면 null", () => {
    expect(resolvePartnerConsentNeed({ ...base, agreements: [ag({ storeTopicId: "top-2" })] })).toBe("taxonomy_changed");
    expect(resolvePartnerConsentNeed({ ...base, agreements: [ag()] })).toBeNull();
  });
});

describe("P3 동의 출처 revision · 업종 일치", () => {
  it("source 목록에 revision · 행 파싱", () => {
    expect(STORE_PARTNER_AGREEMENT_SOURCES).toContain("revision");
    const row = normalizeStorePartnerAgreementRow({ id: "a", store_id: "s", legal_document_id: "d", source: "revision" });
    expect(row?.source).toBe("revision");
    expect(normalizeStorePartnerAgreementRow({ id: "a", store_id: "s", legal_document_id: "d", source: "reconsent" })?.source).toBe("reconsent");
    expect(normalizeStorePartnerAgreementRow({ id: "a", store_id: "s", legal_document_id: "d", source: "x" })?.source).toBe("application");
  });
  it("업종 일치 — null 끼리 같음", () => {
    expect(agreementMatchesTaxonomy(ag(), "cat-1", "top-1")).toBe(true);
    expect(agreementMatchesTaxonomy(ag(), "cat-1", "top-2")).toBe(false);
    expect(agreementMatchesTaxonomy(ag({ storeCategoryId: null, storeTopicId: null }), null, null)).toBe(true);
  });
});

describe("P9 고정 수수료 표시·기록", () => {
  it("SQL 결과 fixed_fee 를 버리지 않음", () => {
    expect(parsePartnerFeeResult({ fee_percent: 7, fixed_fee: 5, scope: "default" })).toEqual({ feePercent: 7, fixedFeePhp: 5, scope: "default" });
    expect(parsePartnerFeeResult({ fee_percent: 7, scope: "category" })).toEqual({ feePercent: 7, fixedFeePhp: null, scope: "category" });
    expect(parsePartnerFeeResult({ fee_percent: 7, fixed_fee: -1, scope: "category" }).fixedFeePhp).toBeNull();
  });
  it("동의 행에 fixed_fee_php_after", () => {
    expect(STORE_PARTNER_AGREEMENT_SELECT).toContain("fixed_fee_php_after");
    expect(normalizeStorePartnerAgreementRow({ id: "a", store_id: "s", legal_document_id: "d", fixed_fee_php_after: 3 })?.fixedFeePhpAfter).toBe(3);
  });
});

describe("P6 partnerMembershipDiscountEligible — 할인 자격 한 함수", () => {
  const now = Date.parse("2026-12-05T00:00:00Z");
  const row = (status: string, periodStart: string | null, periodEnd: string | null) => ({ status, periodStart, periodEnd });
  it("끝 = 지금이면 만료 (만료 판정과 같은 경계)", () => {
    expect(partnerMembershipDiscountEligible(row("ACTIVE", "2026-11-05T00:00:00Z", "2026-12-05T00:00:00Z"), now)).toBe(false);
  });
  it("시작 미래 → false · 해지 예정 기간 안 → true · 가입 대기 → false · 끝 없음 → false", () => {
    expect(partnerMembershipDiscountEligible(row("ACTIVE", "2026-12-06T00:00:00Z", "2027-01-05T00:00:00Z"), now)).toBe(false);
    expect(partnerMembershipDiscountEligible(row("CANCEL_PENDING", "2026-11-20T00:00:00Z", "2026-12-20T00:00:00Z"), now)).toBe(true);
    expect(partnerMembershipDiscountEligible(row("PENDING_REVIEW", null, null), now)).toBe(false);
    expect(partnerMembershipDiscountEligible(row("ACTIVE", null, null), now)).toBe(false);
  });
});
