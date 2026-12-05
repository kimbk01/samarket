"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { OwnerRoutes } from "@/lib/business/owner-routes";
import { OwnerCta } from "@/lib/business/owner-cta-classes";
import { fetchOwnerPartnerAgreement } from "@/lib/stores/partner/fetch-owner-partner-agreement";
import {
  isPartnerRealStoreKind,
  type PartnerConsentNeed,
} from "@/lib/stores/partner/store-partner-agreement-contract";

/** 동의 필요 이유별 카드 문구 키 (P2·P3, 2026-12-05) */
export const OWNER_PARTNER_CONSENT_CARD_KEYS = {
  first: { title: "owner_partner_first_consent_card_title", body: "owner_partner_first_consent_card_body" },
  new_version: { title: "owner_partner_reconsent_card_title", body: "owner_partner_reconsent_card_body" },
  taxonomy_changed: { title: "owner_partner_taxonomy_card_title", body: "owner_partner_taxonomy_card_body" },
} as const satisfies Record<PartnerConsentNeed, { title: string; body: string }>;

/**
 * 사장님 허브 — 실매장에 입점 계약 동의가 필요할 때만 카드 1개 (설계 v2 §4-5 · P2 이유별 문구).
 * 안내만 — 다른 기능은 막지 않는다. 조회 실패·동의 완료·샘플·시험 매장이면 아무것도 그리지 않는다.
 * 샘플·시험 매장(`store_kind`, `/api/me/stores` 목록 값)은 입점 계약 API 를 부르지도 않는다 (D3).
 */
export function OwnerPartnerAgreementHubCard({ storeId, storeKind }: { storeId: string; storeKind: string | null | undefined }) {
  const eligible = isPartnerRealStoreKind(storeKind);
  const { t, language } = useI18n();
  const locale = language === "en" ? "en" : "ko";
  const [card, setCard] = useState<{ need: PartnerConsentNeed; version: string } | null>(null);

  useEffect(() => {
    const sid = storeId.trim();
    if (!sid || !eligible) return;
    let cancelled = false;
    void fetchOwnerPartnerAgreement(sid, locale).then((json) => {
      if (cancelled) return;
      const need = json?.consentNeed ?? null;
      const version = json?.current?.terms?.version ?? null;
      setCard(need && version ? { need, version } : null);
    });
    return () => {
      cancelled = true;
    };
  }, [storeId, locale, eligible]);

  if (!card || !eligible) return null;
  const keys = OWNER_PARTNER_CONSENT_CARD_KEYS[card.need];
  return (
    <div
      className="mb-3 rounded-ui-rect border border-sam-warning/30 bg-sam-warning-soft p-4"
      data-owner-partner-hub-card="1"
    >
      <h2 className="sam-text-body-lg font-semibold text-sam-fg">{t(keys.title)}</h2>
      <p className="mt-1 sam-text-body text-sam-fg">{t(keys.body, { version: card.version })}</p>
      <Link href={OwnerRoutes.partnerAgreement(storeId)} className={`mt-3 inline-flex ${OwnerCta.primary}`}>
        {t("owner_partner_hub_card_btn")}
      </Link>
    </div>
  );
}
