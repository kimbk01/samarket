import { addressRecordFromUser, formatAddress } from "@/lib/addresses/address-format";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";

/**
 * 표시용 한 줄 주소 끝의 국가(필리핀·Philippines 등)를 제거 — 목록·프로필에서 국가는 숨김.
 * `countryName`은 DB 값과 별도로 흔한 필리핀 표기도 함께 시도합니다.
 */
export function stripCountryFromAddressDisplayLine(line: string, countryName?: string | null): string {
  let t = line.trim();
  if (!t) return t;
  const extras = [
    ...(countryName?.trim() ? [countryName.trim()] : []),
    "필리핀",
    "Philippines",
    "the Philippines",
    "Republic of the Philippines",
  ];
  const seen = new Set<string>();
  const names = extras
    .map((x) => x.trim())
    .filter(Boolean)
    .filter((x) => {
      const k = x.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => b.length - a.length);

  let changed = true;
  while (changed) {
    changed = false;
    for (const name of names) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const withComma = new RegExp(`[,，]\\s*${escaped}\\s*$`, "i");
      const withSpace = new RegExp(`\\s+${escaped}\\s*$`, "i");
      let n = t.replace(withComma, "").trim();
      if (n !== t) {
        t = n;
        changed = true;
        break;
      }
      n = t.replace(withSpace, "").trim();
      if (n !== t) {
        t = n;
        changed = true;
        break;
      }
    }
  }
  return t.replace(/[,，]\s*$/, "").trim();
}

export type CheckoutDeliveryPayload = {
  user_address_id: string;
  place_id: string | null;
  recipient_name: string | null;
  phone: string | null;
  app_region_id: string | null;
  app_city_id: string | null;
  summary_line: string;
  address_detail: string;
  delivery_note: string | null;
  latitude: number | null;
  longitude: number | null;
};

export function toCheckoutDeliveryPayload(a: UserAddressDTO): CheckoutDeliveryPayload {
  /** 주소 단일 정의 2단계 — 주문 기록 한 줄도 같은 문장 함수(세부는 따로 칸) */
  const record = addressRecordFromUser(a);
  const summary_line = formatAddress(record ? { ...record, unit: null } : null, "oneLine") ?? "";
  const address_detail = a.unitFloorRoom?.trim() || a.detailAddress?.trim() || "";

  return {
    user_address_id: a.id,
    place_id: a.placeId,
    recipient_name: a.recipientName,
    phone: a.phoneNumber,
    app_region_id: a.appRegionId,
    app_city_id: a.appCityId,
    summary_line,
    address_detail,
    delivery_note: a.deliveryNote,
    latitude: a.latitude,
    longitude: a.longitude,
  };
}
