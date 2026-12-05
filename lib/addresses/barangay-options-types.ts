/** `POST /api/me/addresses/barangay-options` 응답 — 화면·서버 공용 타입 (주소 단일 정의 1단계) */
export type BarangayOption = { code: string; name: string; sub: string | null };

export type BarangayOptionsResponse = {
  ok: true;
  /** 저장과 같은 계산으로 정한 시 코드 — 없으면 바랑가이 줄을 보이지 않는다 */
  lguId: string | null;
  /** 구글 level_2 후보가 그 시 목록에서 정확히 1곳일 때 */
  matched: { code: string; name: string } | null;
  /** 여러 곳으로 나뉜 경우(예: Caloocan 176-A~F) — 선택 목록 맨 위에 */
  ambiguousCodes: string[];
  /** Manila 공식 구역(자동) */
  submunicipalityCode: string | null;
  barangays: BarangayOption[];
  submunicipalities: Array<{ code: string; name: string }>;
};

/** 배달에 쓸 수 있는 주소 — 필리핀 + 도로 이상 정밀도 + 바랑가이 코드 + 세부 (설계 §3-2 8번) */
export function isDeliveryReadyAddress(a: {
  countryCode?: string | null;
  precision?: string | null;
  streetAddress?: string | null;
  buildingName?: string | null;
  barangayCode?: string | null;
  unitFloorRoom?: string | null;
  detailAddress?: string | null;
}): boolean {
  if (String(a.countryCode ?? "PH").toUpperCase() !== "PH") return false;
  const precision =
    a.precision ?? (String(a.buildingName ?? "").trim() ? "premise" : String(a.streetAddress ?? "").trim() ? "street" : "area");
  if (precision === "area") return false;
  if (!String(a.barangayCode ?? "").trim()) return false;
  return Boolean(String(a.unitFloorRoom ?? a.detailAddress ?? "").trim());
}
