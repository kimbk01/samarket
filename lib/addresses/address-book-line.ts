import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { addressRecordFromUser, formatAddress } from "@/lib/addresses/address-format";

/**
 * ADDRESS BOOK COMPACT FLOW SSOT — owner compact display.
 *
 * - Continuous comma-joined address string (NOT “forced one visual row”)
 * - Natural wrap by container width (1/2/3+ rows as needed)
 * - Country excluded (PHILIPPINES / Philippines / …)
 * - User detail (unit/room/floor) first; UI bolds `detail` only (inline)
 * - NOT for Community/Trade PUBLIC (use `formatAddress(record, "public")`)
 *
 * 주소 단일 정의 2단계: 문장은 `formatAddress(record, "oneLine")` 하나 — 결제 주문 기록(`toCheckoutDeliveryPayload`)과 같은 값.
 */

export type FormatPhAddressCardOneLineOpts = {
  /**
   * `labelType === "shop"` 이고 예전 버그로 `building_name` 에 매장 표시명이 들어간 경우,
   * 본문 gate 에 POI 역할 건물명과 같은 문자열을 다시 붙이지 않는다.
   */
  suppressGateBuildingIfMatchesSamarketStore?: string | null;
};

export type AddressBookLineSegments = {
  /** User-entered unit/room/floor/detail — bold in UI */
  detail: string | null;
  /** 장소 → 도로 → 바랑가이(코드 있을 때) → 시/군 */
  rest: string | null;
  /** `${detail}, ${rest}` or whichever exists — never includes country */
  plain: string;
};

/**
 * Address book compact segments — detail boldable, country excluded.
 */
export function formatAddressBookLineSegments(
  a: UserAddressDTO | null | undefined,
  opts?: FormatPhAddressCardOneLineOpts | null,
): AddressBookLineSegments | null {
  if (!a?.id) return null;
  const record = addressRecordFromUser(a);
  if (!record) return null;
  const storeHead = opts?.suppressGateBuildingIfMatchesSamarketStore?.trim().toLowerCase() ?? "";
  if (storeHead && a.labelType === "shop" && (record.placeName ?? "").trim().toLowerCase() === storeHead) {
    record.placeName = null;
  }
  const detail = a.unitFloorRoom?.trim() || a.detailAddress?.trim() || null;
  const rest = formatAddress({ ...record, unit: null }, "oneLine");
  const plain = [detail, rest].filter(Boolean).join(", ");
  return plain ? { detail, rest, plain } : null;
}
