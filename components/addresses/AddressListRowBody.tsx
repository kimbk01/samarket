"use client";

/**
 * CONTRACT — 내정보 주소관리·배달 홈 주소 시트·마이페이지 시트 공통 본문.
 * 주소 단일 정의 2단계 (docs/audit/address-ssot-design-2026-12-06.md §5·§8 내정보):
 *   `<AddressLines record={addressRecordFromUser(row)} />` — ① 제목(굵게) ② 나머지 주소 ③ 세부.
 *   찾아오는 길·배달 요청은 세부 줄에 섞지 않는다(B2). 한국 주소는 한국 순서(세부 (동, 건물)).
 * 핀: `AddressKindHeadPin` signature green teardrop 통일.
 * DO NOT: nowrap / truncate / line-clamp · 시트마다 별도 포맷.
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { ADDR_BODY, ADDR_LIST_BADGE_BASE } from "@/lib/ui/address-flow-viber";
import { addressRecordFromUser } from "@/lib/addresses/address-format";
import { AddressLines } from "@/components/addresses/AddressLines";
import {
  addressDesignationBadgeClass,
  addressMasterBadgeClass,
  addressStoreLinkedBadgeClass,
} from "@/lib/ui/address-list-styles";
import type { MessageKey } from "@/lib/i18n/messages";

/** 주소 라벨 뱃지 글자 — 집 · 회사 · 기타 · 매장 (S06 행 표시) */
const ADDRESS_LABEL_KIND_KEYS: Record<UserAddressDTO["labelType"], MessageKey> = {
  home: "addr_ui_kind_home",
  office: "addr_ui_kind_office",
  shop: "addr_ui_kind_shop",
  other: "mypage_s07_label_other",
};
import { AddressKindHeadPin } from "@/components/addresses/AddressKindHeadPin";

const ADDR_LIST_ADDRESS_TEXT = `${ADDR_BODY} sam-text-body-secondary leading-snug text-sam-muted`;

export function AddressListRowBody({
  row,
  approvedStoresById,
  addressMainClassName,
  badgeStyle = "legacy",
}: {
  row: UserAddressDTO;
  approvedStoresById?: ReadonlyMap<string, string>;
  addressMainClassName?: string;
  badgeStyle?: "legacy" | "brand";
}) {
  const { t } = useI18n();
  const linkedStoreId = row.linkedStoreId?.trim() ?? "";
  const isStoreAddress =
    row.labelType === "shop" && !!linkedStoreId && (approvedStoresById?.has(linkedStoreId) ?? false);
  const isShopLinked = row.labelType === "shop" && Boolean(linkedStoreId);

  const record = addressRecordFromUser(row);

  const recipientName = row.recipientName?.trim() ?? "";
  const phoneRaw = row.phoneNumber?.trim() ?? "";
  const showRecipientRow = Boolean(recipientName || phoneRaw);

  const headKind = isShopLinked ? "store" : row.isDefaultMaster ? "master" : "general";
  const mainTextClass = addressMainClassName ?? "text-sam-fg";
  const useBrandBadges = badgeStyle === "brand";

  return (
    <>
      {showRecipientRow ?
        <p className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sam-text-xxs">
          {recipientName ?
            <span className="font-bold text-sam-fg">{recipientName}</span>
          : null}
          {phoneRaw ?
            <span className="font-medium text-sam-muted">{phoneRaw}</span>
          : null}
        </p>
      : null}

      <div className="flex min-h-[26px] flex-wrap items-center gap-1.5">
        {(row.countryCode ?? "").trim().toUpperCase() === "KR" ? (
          /** 한국 주소 지원(2026-11-10) — 한국 주소는 국기로 구분 */
          <span aria-label={t("addr_kr_country_kr")} className="text-[16px] leading-none" data-testid="address-row-country-kr">
            🇰🇷
          </span>
        ) : null}
        {useBrandBadges && !isStoreAddress ?
          <span
            className={addressDesignationBadgeClass(row.labelType)}
            translate="no"
            data-testid="address-row-label"
          >
            {t(ADDRESS_LABEL_KIND_KEYS[row.labelType])}
          </span>
        : null}
        {row.isDefaultMaster ?
          <span
            className={
              useBrandBadges
                ? addressMasterBadgeClass()
                : `${ADDR_LIST_BADGE_BASE} border-rose-400/70 bg-rose-50 text-rose-800`
            }
            translate="no"
          >
            {t("addr_v2_current_address")}
          </span>
        : null}
        {isStoreAddress ?
          <span
            className={
              useBrandBadges
                ? addressStoreLinkedBadgeClass()
                : `${ADDR_LIST_BADGE_BASE} border-slate-400/55 bg-slate-200/90 text-slate-900`
            }
            translate="no"
          >
            {t("addr_ui_badge_store_address")}
          </span>
        : null}
      </div>

      <div className={`mt-1.5 flex gap-2 ${ADDR_LIST_ADDRESS_TEXT}`}>
        <AddressKindHeadPin kind={headKind} className="pt-0.5" />
        <div className={`min-w-0 flex-1 break-words ${mainTextClass}`}>
          <AddressLines
            record={record}
            testId="address-row-lines"
            addressClassName="mt-0.5 block leading-snug text-sam-muted"
            detailClassName="mt-0.5 block font-semibold leading-snug text-sam-fg"
          />
        </div>
      </div>
    </>
  );
}
