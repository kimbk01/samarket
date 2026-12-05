"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { getUserAddressDesignationPlainText } from "@/components/addresses/UserAddressDesignationTitle";
import { addressRecordFromUser, formatAddress } from "@/lib/addresses/address-format";
import { ADDR_BODY } from "@/lib/ui/address-flow-viber";
import { AddressKindHeadPin } from "@/components/addresses/AddressKindHeadPin";
import { AddressLines } from "@/components/addresses/AddressLines";

const ADDR_BADGE_BASE =
  "inline-flex shrink-0 items-center rounded-[4px] border px-2 py-0.5 text-[10px] font-bold leading-snug";

/** 본문 설명 줄 — `AddressRowCard` 와 동일 */
const ADDR_LIST_ADDRESS_TEXT = `${ADDR_BODY} text-[12px] leading-snug text-sam-muted`;

function ProfileFallbackBody(props: {
  primaryLines: string[];
  detailLine: string | null;
  emptyFallback?: string;
}) {
  const { primaryLines, detailLine, emptyFallback } = props;
  const hasBody = primaryLines.length > 0 || detailLine;

  if (!hasBody) {
    return emptyFallback ? (
      <p className="mt-1 whitespace-pre-wrap sam-text-helper font-normal leading-relaxed text-sam-fg">
        {emptyFallback}
      </p>
    ) : null;
  }

  const detailAlreadyInPrimary =
    detailLine &&
    primaryLines.some(
      (line) =>
        line.toLowerCase() === detailLine.toLowerCase() ||
        line.toLowerCase().includes(detailLine.toLowerCase()),
    );

  return (
    <>
      <div className={`mt-1.5 flex gap-2 ${ADDR_LIST_ADDRESS_TEXT}`}>
        <AddressKindHeadPin kind="general" className="pt-0.5" />
        <div className="min-w-0 flex-1">
          {primaryLines.length > 0 ? (
            primaryLines.map((line, i) => (
              <p key={`${i}:${line}`} className="min-w-0 whitespace-pre-wrap text-sam-fg [overflow-wrap:anywhere]">
                {line}
              </p>
            ))
          ) : (
            <span className="text-sam-fg">—</span>
          )}
        </div>
      </div>
      {detailLine && !detailAlreadyInPrimary ? (
        <ProfileDetailLabeledLine detail={detailLine} />
      ) : null}
    </>
  );
}

function ProfileDetailLabeledLine({
  detail,
  labelKey = "addr_ui_detail_address_label",
}: {
  detail: string;
  labelKey?: "addr_ui_detail_address_label" | "addr_v2_landmark_label" | "addr_v3_delivery_note_label";
}) {
  const { t } = useI18n();
  return (
    <div className="mt-2 flex min-w-0 max-w-full flex-nowrap items-end gap-2">
      <span className="shrink-0 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-sam-primary">
        {t(labelKey)}
      </span>
      <span
        className="min-w-0 flex-1 border-b border-sam-primary-border/55 pb-0.5 text-left text-[12px] font-bold text-sam-fg [overflow-wrap:anywhere]"
        translate="no"
      >
        {detail}
      </span>
    </div>
  );
}

/** 주소록 `AddressRowCard` 와 동일 뱃지·본문 규칙(장바구니 배송지 라디오) */
export function StoreCartCheckoutAddressRowBody(props: {
  row: UserAddressDTO | null;
  /** `labelType === "shop"` 일 때 매장명(있으면) */
  linkedSamarketStoreDisplayName?: string | null;
  /** 저장 주소 없이 프로필·checkout-contact 만 있을 때 */
  profileFallback?: {
    primaryLines: string[];
    detailLine: string | null;
  } | null;
  emptyFallback?: string;
}) {
  const { t } = useI18n();
  const { row, linkedSamarketStoreDisplayName, profileFallback, emptyFallback } = props;

  if (row) {
    const designationPlain = getUserAddressDesignationPlainText(row, {
      linkedSamarketStoreDisplayName,
    });
    const linkedStoreId = row.linkedStoreId?.trim() ?? "";
    const isStoreAddress = row.labelType === "shop" && Boolean(linkedStoreId);
    const isShopLinked = row.labelType === "shop" && Boolean(linkedStoreId);

    /**
     * 주소 단일 정의 2단계 (설계 §8 배달 장바구니 · D8): 전체 단계 3줄 + 찾아오는 길·배달 요청은 아래 따로
     * (세부 줄에 섞지 않음 — 설계 §5 규칙).
     */
    const baseRecord = addressRecordFromUser(row);
    /** 매장 연결 주소 — 건물 칸에 매장 이름이 들어간 행은 머리말(매장 이름)과 겹치므로 제목에서 뺀다 (주소록 줄과 같은 규칙) */
    const storeHead = linkedSamarketStoreDisplayName?.trim().toLowerCase() ?? "";
    const addressRecord =
      baseRecord && isShopLinked && storeHead && (baseRecord.placeName ?? "").trim().toLowerCase() === storeHead
        ? { ...baseRecord, placeName: null }
        : baseRecord;
    const full = formatAddress(addressRecord, "full");
    const landmark = row.landmark?.trim() || null;
    const deliveryNote = row.deliveryNote?.trim() || null;

    const headKind = isShopLinked ? "store" : row.isDefaultMaster ? "master" : "general";

    const hasBody = Boolean(full.title || full.address || full.detail);

    const recipientName = row.recipientName?.trim() ?? "";
    const phoneRaw = row.phoneNumber?.trim() ?? "";
    const showRecipientRow = Boolean(recipientName || phoneRaw);

    if (!hasBody) {
      return emptyFallback ? (
        <p className="mt-1 whitespace-pre-wrap sam-text-helper font-normal leading-relaxed text-sam-fg">
          {emptyFallback}
        </p>
      ) : null;
    }

    return (
      <>
        {showRecipientRow ? (
          <p className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12px]">
            {recipientName ? <span className="font-bold text-sam-fg">{recipientName}</span> : null}
            {phoneRaw ? <span className="font-medium text-sam-muted">{phoneRaw}</span> : null}
          </p>
        ) : null}

        <div className="flex min-h-[26px] flex-wrap items-center gap-1.5">
          <span
            className={`${ADDR_BADGE_BASE} border-sam-border bg-white text-sam-fg`}
            translate="no"
          >
            {designationPlain}
          </span>
          {row.isDefaultMaster ? (
            <span
              className={`${ADDR_BADGE_BASE} border-rose-400/70 bg-rose-50 text-rose-800`}
              translate="no"
            >
              {t("addr_ui_badge_default_address")}
            </span>
          ) : null}
          {isStoreAddress ? (
            <span
              className={`${ADDR_BADGE_BASE} border-slate-400/55 bg-slate-200/90 text-slate-900`}
              translate="no"
            >
              {t("addr_ui_badge_store_address")}
            </span>
          ) : null}
        </div>

        <div className={`mt-1.5 flex gap-2 ${ADDR_LIST_ADDRESS_TEXT}`}>
          <AddressKindHeadPin kind={headKind} className="pt-0.5" />
          <div className="min-w-0 flex-1 whitespace-normal break-words">
            <AddressLines
              record={addressRecord}
              titleClassName="block font-bold leading-snug text-sam-fg"
              addressClassName="mt-0.5 block leading-snug text-sam-muted"
              detailClassName="mt-0.5 block leading-snug text-sam-fg"
            />
          </div>
        </div>

        {landmark ? <ProfileDetailLabeledLine detail={landmark} labelKey="addr_v2_landmark_label" /> : null}
        {deliveryNote ? <ProfileDetailLabeledLine detail={deliveryNote} labelKey="addr_v3_delivery_note_label" /> : null}
      </>
    );
  }

  if (profileFallback) {
    return <ProfileFallbackBody {...profileFallback} emptyFallback={emptyFallback} />;
  }

  return emptyFallback ? (
    <p className="mt-1 whitespace-pre-wrap sam-text-helper font-normal leading-relaxed text-sam-fg">
      {emptyFallback}
    </p>
  ) : null;
}
