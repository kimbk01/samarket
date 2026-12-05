/**
 * 작성 중 주소(`CanonicalAddressDraft`) → 주소 문장 함수 record — 주소 단일 정의 2단계
 * (docs/audit/address-ssot-design-2026-12-06.md §2·§5). 지도 확인·저장 화면 요약·거래 약속 장소가 같은 어댑터.
 *
 * - `barangayCode`: 화면이 **확정한 코드가 있을 때만** 넘긴다(없으면 바랑가이를 그리지 않음 — §4-1).
 * - `unit`: 저장 화면의 세부 입력.
 *
 * Client-safe.
 */
import type { AddressRecord } from "@/lib/addresses/address-format";
import type { CanonicalAddressDraft } from "@/lib/addresses/canonical-address-draft";

export function addressRecordFromDraft(
  draft: CanonicalAddressDraft | null | undefined,
  extra?: { barangayCode?: string | null; unit?: string | null },
): AddressRecord | null {
  if (!draft) return null;
  return {
    country: draft.countryCode ?? "PH",
    province: draft.province,
    cityText: draft.cityMunicipality,
    barangay: draft.barangay,
    barangayCode: extra?.barangayCode ?? null,
    neighborhood: draft.neighborhoodName,
    street: draft.streetAddress,
    placeName: draft.placeName,
    unit: extra?.unit ?? null,
    legacyLine: draft.formattedAddress,
  };
}
