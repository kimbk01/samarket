import type {
  PartnerConsentNeed,
  StorePartnerAgreementSource,
  StorePartnerTermsDocument,
  StorePartnerTermsOffer,
} from "@/lib/stores/partner/store-partner-agreement-contract";

/** 사장님 「입점 계약」 조회 (클라이언트) — 허브 카드·입점 계약 화면 공용. 실패 = null */

export type OwnerPartnerAgreementItem = {
  id: string;
  version: string;
  locale: "ko" | "en";
  source: StorePartnerAgreementSource;
  agreedAt: string;
  freeUntil: string | null;
  feePercentAfter: number | null;
  fixedFeePhpAfter?: number | null;
  documentId: string;
};

export type OwnerPartnerTaxonomyName = { slug: string; name: string; nameEn: string | null };

export type OwnerPartnerAgreementResponse = {
  ok?: boolean;
  error?: string;
  agreements?: OwnerPartnerAgreementItem[];
  documents?: Record<string, StorePartnerTermsDocument>;
  taxonomy?: { category: OwnerPartnerTaxonomyName | null; topic: OwnerPartnerTaxonomyName | null };
  /** null = 샘플·시험 매장 (조건 계산 안 함 · D3) */
  current?: StorePartnerTermsOffer | null;
  /** 동의 필요 이유 (null = 필요 없음 · 샘플·시험 매장 포함) — P2·P3 */
  consentNeed?: PartnerConsentNeed | null;
  /** 실매장만 true — false 면 입점 계약 대상 아님 안내 (P2) */
  partnerEligible?: boolean;
  needsReconsent?: boolean;
};

export async function fetchOwnerPartnerAgreement(
  storeId: string,
  locale: "ko" | "en"
): Promise<OwnerPartnerAgreementResponse | null> {
  try {
    const res = await fetch(
      `/api/me/stores/${encodeURIComponent(storeId)}/partner-agreement?locale=${locale}`,
      { credentials: "include", cache: "no-store" }
    );
    const json = (await res.json().catch(() => null)) as OwnerPartnerAgreementResponse | null;
    return res.ok && json?.ok ? json : null;
  } catch {
    return null;
  }
}
