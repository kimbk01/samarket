import { NextRequest, NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { deriveAddressLocation, type AddressLocationInput } from "@/lib/addresses/address-location-ssot.server";
import {
  MANILA_LGU_ID,
  listManilaSubmunicipalities,
  listPhBarangays,
  matchManilaSubmunicipality,
  matchPhBarangay,
} from "@/lib/addresses/ph-barangay-registry.server";
import type { BarangayOptionsResponse } from "@/lib/addresses/barangay-options-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function text(v: unknown): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s ? s : null;
}

function list(v: unknown): string[] {
  return Array.isArray(v) ? v.map(text).filter((x): x is string => Boolean(x)).slice(0, 8) : [];
}

/**
 * 주소 저장 화면의 바랑가이 줄 — 주소 단일 정의 1단계 (설계 §4-1·시안 ①②③)
 * 저장과 같은 계산(`deriveAddressLocation` 시 코드 → `matchPhBarangay`)으로 자동 확정 여부와 그 시 목록을 함께 준다.
 * 한국 주소는 바랑가이 줄이 없다(빈 응답).
 */
export async function POST(req: NextRequest) {
  const userId = await getRouteUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "login_required" }, { status: 401 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const country = (text(body.countryCode) ?? "PH").toUpperCase();
  if (country !== "PH") {
    const res: BarangayOptionsResponse = {
      ok: true,
      lguId: null,
      matched: null,
      ambiguousCodes: [],
      submunicipalityCode: null,
      barangays: [],
      submunicipalities: [],
    };
    return NextResponse.json(res);
  }
  const input: AddressLocationInput = {
    countryCode: "PH",
    cityMunicipality: text(body.cityMunicipality),
    province: text(body.province),
    formattedAddress: text(body.formattedAddress),
    fullAddress: null,
    roadAddress: null,
    streetAddress: text(body.streetAddress),
    buildingName: null,
    landmark: null,
    barangay: null,
    district: null,
    neighborhoodName: null,
    appRegionId: null,
    appCityId: null,
    canonicalLguId: null,
  };
  const lguId = deriveAddressLocation(input).canonicalLguId;
  const barangays = listPhBarangays(lguId);
  const match = matchPhBarangay(lguId, list(body.barangayCandidates));
  const isManila = lguId === MANILA_LGU_ID;
  const sub =
    match.kind === "matched"
      ? match.barangay.submunicipalityCode
      : isManila
        ? (matchManilaSubmunicipality(list(body.areaCandidates))?.code ?? null)
        : null;
  const res: BarangayOptionsResponse = {
    ok: true,
    lguId,
    matched: match.kind === "matched" ? { code: match.barangay.code, name: match.barangay.name } : null,
    ambiguousCodes: match.kind === "ambiguous" ? match.candidates.map((b) => b.code) : [],
    submunicipalityCode: sub,
    barangays: barangays.map((b) => ({ code: b.code, name: b.name, sub: b.submunicipalityCode })),
    submunicipalities: isManila ? listManilaSubmunicipalities() : [],
  };
  return NextResponse.json(res);
}
