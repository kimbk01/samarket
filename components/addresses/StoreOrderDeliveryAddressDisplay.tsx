"use client";

import { addressRecordFromOrder, formatAddress } from "@/lib/addresses/address-format";
import { ADDR_BODY } from "@/lib/ui/address-flow-viber";
import { AddressKindHeadPin } from "@/components/addresses/AddressKindHeadPin";
import { AddressLines } from "@/components/addresses/AddressLines";

const ADDR_LIST_ADDRESS_TEXT = `${ADDR_BODY} text-[12px] leading-snug text-sam-muted`;

export type StoreOrderDeliveryAddressSource = Parameters<typeof addressRecordFromOrder>[0];

/**
 * 저장된 주문 배달지 — 주소 단일 정의 2단계 (설계 §8 배달 주문 · D9).
 * 주문 사본 칸(`delivery_street`·`delivery_place_name`·`delivery_barangay(_code)`·`delivery_lgu_id`·`delivery_detail_address`)
 * → `addressRecordFromOrder` → 전체 단계 3줄. 칸 사본이 없는 예전 주문만 한 줄 사본(`delivery_address_summary`)을 쓴다.
 */
export function StoreOrderDeliveryAddressDisplay(props: {
  order: StoreOrderDeliveryAddressSource;
  emptyFallback?: string;
  className?: string;
}) {
  const { order, emptyFallback, className = "" } = props;
  const record = addressRecordFromOrder(order);
  const full = formatAddress(record, "full");

  if (!full.title && !full.address && !full.detail) {
    return emptyFallback ? (
      <p className={`whitespace-pre-wrap sam-text-helper text-sam-fg ${className}`.trim()}>{emptyFallback}</p>
    ) : null;
  }

  return (
    <div data-copyable="" className={className}>
      <div className={`flex gap-2 ${ADDR_LIST_ADDRESS_TEXT}`}>
        <AddressKindHeadPin kind="general" className="pt-0.5" />
        <div className="min-w-0 flex-1">
          <AddressLines
            record={record}
            titleClassName="block font-bold leading-snug text-sam-fg"
            addressClassName="mt-0.5 block leading-snug text-sam-muted"
            detailClassName="mt-0.5 block leading-snug text-sam-fg"
          />
        </div>
      </div>
    </div>
  );
}
