/**
 * 라운지·정보공유 글(community_posts) 공개 지역 — 주소 단일 정의 2단계 (docs/audit/address-ssot-design-2026-12-06.md §5 공개 · §8 정보공유·라운지 D1·D2).
 *
 * 1. 글에 저장된 작성 당시 시 코드(`region_lgu_id`) → `formatAddress(record, "public")`.
 * 2. 코드 없는 예전 글 → `locations.city` 또는 저장 글자(`region_label`)를 정리해 같은 공개 단계로
 *    (「동네」·「필리핀」·도로·건물·세부는 장소로 그리지 않는다).
 * 3. 둘 다 없으면 저장 호환값 `COMMUNITY_PUBLIC_REGION_FALLBACK` — 화면은 `communityRegionLabelText` 가 언어 키로 그린다.
 */
import { addressRecordFromRegion, addressRecordFromUser, formatAddress } from "@/lib/addresses/address-format";
import { getUserAddressDefaults } from "@/lib/addresses/user-address-service";
import {
  COMMUNITY_PUBLIC_REGION_FALLBACK,
  sanitizePublicRegionLabel,
} from "@/lib/addresses/community-public-region-label";

/** 시 코드만으로 공개 지역 이름 (글 쓰기 경로의 region_label 저장값) */
export function communityPublicCityFromLguId(lguId: string | null | undefined): string | null {
  const id = String(lguId ?? "").trim();
  if (!id) return null;
  return formatAddress(addressRecordFromRegion({ cityLguId: id }), "public");
}

export function communityPostPublicRegionLabel(input: {
  regionLguId?: string | null;
  regionLabel?: string | null;
  locationCity?: string | null;
}): string {
  const byCode = communityPublicCityFromLguId(input.regionLguId);
  if (byCode) return byCode;
  const legacyText = sanitizePublicRegionLabel(input.locationCity) ?? sanitizePublicRegionLabel(input.regionLabel);
  const byText = legacyText ? formatAddress(addressRecordFromRegion({ cityText: legacyText }), "public") : null;
  return byText ?? COMMUNITY_PUBLIC_REGION_FALLBACK;
}

/** 조회 행의 `region_lgu_id` (열이 없거나 비면 null) */
export function communityPostRegionLguIdOf(row: unknown): string | null {
  if (!row || typeof row !== "object") return null;
  const v = (row as { region_lgu_id?: unknown }).region_lgu_id;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * 글쓰기 저장값 — 작성자 대표 주소의 시 코드·공개 지역 이름.
 * 화면이 보낸 지역 글자는 기준이 아니다. 시가 없으면 저장 호환값(「동네」) + 코드 null.
 */
export async function resolveCommunityPostRegionForUser(
  sb: Parameters<typeof getUserAddressDefaults>[0],
  userId: string,
): Promise<{ regionLabel: string; regionLguId: string | null }> {
  const { master } = await getUserAddressDefaults(sb, userId);
  const lguId = String(master?.canonicalLguId ?? "").trim() || null;
  const byCode = communityPublicCityFromLguId(lguId);
  if (byCode) return { regionLabel: byCode, regionLguId: lguId };
  const city = sanitizePublicRegionLabel(formatAddress(addressRecordFromUser(master), "public"));
  return { regionLabel: city ?? COMMUNITY_PUBLIC_REGION_FALLBACK, regionLguId: null };
}
