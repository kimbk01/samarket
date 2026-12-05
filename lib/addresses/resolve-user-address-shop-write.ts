import type { SupabaseClient } from "@supabase/supabase-js";
import { computeStoreLocationColumns } from "@/lib/stores/store-location-columns.server";
import type { UserAddressDTO, UserAddressWritePayload } from "@/lib/addresses/user-address-types";
import { encodeShopAddressNickname } from "@/lib/addresses/shop-address-nickname";
import { refreshStoreOrdersCheckoutGeoAfterStoreLocationChanged } from "@/lib/stores/sync-store-orders-checkout-geo";
import { afterCanonicalStoreLocationWrite } from "@/lib/stores/after-canonical-store-location-write";
import { assertStoreLocationPatchConsistent } from "@/lib/stores/store-location-patch-consistency";
import { parseFiniteLatitude, parseFiniteLongitude } from "@/lib/geo/parse-finite-geographic-coord";

type StoreRow = Record<string, unknown>;

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function addressLineHead(v: string | null): string {
  return v?.split(",")[0]?.trim() || v || "";
}

function hasPayloadStorePlaceSnapshot(p: UserAddressWritePayload): boolean {
  return (
    !!p.placeId?.trim() &&
    typeof p.latitude === "number" &&
    parseFiniteLatitude(p.latitude) != null &&
    typeof p.longitude === "number" &&
    parseFiniteLongitude(p.longitude) != null &&
    !!(p.formattedAddress?.trim() || p.fullAddress?.trim())
  );
}

export async function assertNoDuplicateShopLinkedAddress(
  sb: SupabaseClient<any>,
  userId: string,
  storeId: string,
  excludeAddressId?: string
): Promise<void> {
  const { data, error } = await sb
    .from("user_addresses")
    .select("id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .eq("linked_store_id", storeId.trim());
  if (error) throw new Error("address_update_failed");
  for (const row of data ?? []) {
    const rid = String((row as { id?: unknown }).id ?? "");
    if (excludeAddressId && rid === excludeAddressId) continue;
    throw new Error("shop_address_duplicate");
  }
}

async function loadOwnedApprovedStoreRow(
  sb: SupabaseClient<any>,
  userId: string,
  storeId: string,
): Promise<StoreRow | null> {
  const sid = storeId.trim();
  if (!sid) return null;
  const { data, error } = await sb
    .from("stores")
    .select(
      "id,owner_user_id,approval_status,lat,lng,place_id,formatted_address,detail_address,address_line1,address_line2,region,city,district,store_name,slug",
    )
    .eq("id", sid)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as StoreRow;
  if (String(row.owner_user_id ?? "").trim() !== userId.trim()) return null;
  if (String(row.approval_status ?? "").trim() !== "approved") return null;
  return row;
}

type OwnedStoreSnapshot = {
  lat: number;
  lng: number;
  placeId: string | null;
  formattedAddress: string | null;
  roadLine: string;
  fullLine: string;
  buildingName: string | null;
  streetAddress: string | null;
  province: string | null;
  cityMunicipality: string | null;
};

/** 이미 읽은 매장 행 → 주소 스냅샷(추가 조회 없음). 좌표가 없으면 null. */
function snapshotFromStoreRow(row: StoreRow): OwnedStoreSnapshot | null {
  const lat = parseFiniteLatitude(row.lat);
  const lng = parseFiniteLongitude(row.lng);
  if (lat == null || lng == null) return null;

  const line1 = str(row.address_line1);
  const line2 = str(row.address_line2);
  const city = str(row.city);
  const region = str(row.region);
  const formatted = str(row.formatted_address);
  const composed =
    formatted ||
    [line1, line2, city, region].filter(Boolean).join(", ").trim() ||
    line1 ||
    "";
  const roadLine =
    formatted?.split(",")[0]?.trim() ||
    line1 ||
    composed.split(",")[0]?.trim() ||
    composed;

  return {
    lat,
    lng,
    placeId: str(row.place_id),
    formattedAddress: formatted,
    roadLine: roadLine || composed,
    fullLine: composed,
    /** `stores.store_name` 은 프로필명이지 구글 POI 건물명이 아님 — user_addresses.building_name 과 혼동 금지 */
    buildingName: null,
    streetAddress: line1,
    province: str(row.region),
    cityMunicipality: str(row.city) || str(row.district),
  };
}

/**
 * 승인된 본인 매장 좌표·주소 스냅샷. 본인 매장이 아니거나 미승인이면 null.
 */
export async function loadOwnedStoreSnapshotForAddress(
  sb: SupabaseClient<any>,
  userId: string,
  storeId: string
): Promise<OwnedStoreSnapshot | null> {
  const sid = storeId.trim();
  if (!sid) return null;
  const row = await loadOwnedApprovedStoreRow(sb, userId, sid);
  if (!row) return null;
  return snapshotFromStoreRow(row);
}

function sameCoord(a: unknown, b: unknown): boolean {
  const x = num(a);
  const y = num(b);
  if (x == null || y == null) return x === y;
  return Math.abs(x - y) < 1e-7;
}

function sameText(a: unknown, b: unknown): boolean {
  return (str(a) ?? "") === (str(b) ?? "");
}

/**
 * O2 (주소 감사 2026-12-06 §8) — 매장 연결 주소 수정이 매장 위치(장소 id·좌표·도로)를 **실제로 바꾸는지**.
 * 비교 기준 = 들어온 수정값(`p` 에 있는 칸만) vs 저장된 주소 행. 화면은 수정 때 칸 전체를 보내므로 「칸이 왔다」가 아니라 「값이 다르다」로 판단.
 * 메모·호수·받는 사람만 고친 저장은 false → 매장 행 다시 쓰기·노출 재계산·홈 매장 캐시 비움이 일어나지 않는다.
 * 다른 매장으로 연결을 바꾸거나 일반 주소를 매장 주소로 바꾸면 true(매장 쪽 값과의 비교는 동기화 함수가 한 번 더 한다).
 */
export function shopAddressLocationChangedVsStored(
  p: Partial<UserAddressWritePayload>,
  stored: Pick<
    UserAddressDTO,
    "labelType" | "linkedStoreId" | "placeId" | "latitude" | "longitude" | "streetAddress" | "roadAddress"
  >,
): boolean {
  if (stored.labelType !== "shop") return p.labelType === "shop";
  if (p.linkedStoreId !== undefined && !sameText(p.linkedStoreId, stored.linkedStoreId)) return true;
  if (p.placeId !== undefined && !sameText(p.placeId, stored.placeId)) return true;
  if (p.latitude !== undefined && !sameCoord(p.latitude, stored.latitude)) return true;
  if (p.longitude !== undefined && !sameCoord(p.longitude, stored.longitude)) return true;
  if (p.streetAddress !== undefined && !sameText(p.streetAddress, stored.streetAddress)) return true;
  if (p.roadAddress !== undefined && !sameText(p.roadAddress, stored.roadAddress)) return true;
  return false;
}

/**
 * 주소 값으로 매장 위치를 맞춘다. 반환 = 쓴 뒤의 매장 행(안 썼으면 받은 행 그대로) — 스냅샷을 다시 읽지 않게.
 * O2: 매장 행의 장소 id·좌표·도로(address_line1)가 이미 같으면 쓰지 않는다(노출 재계산·홈 매장 캐시 비움도 없음).
 */
async function syncApprovedStoreAddressFromAddressPayload(
  sb: SupabaseClient<any>,
  storeRow: StoreRow,
  p: UserAddressWritePayload,
): Promise<StoreRow> {
  const sid = String(storeRow.id ?? "").trim();
  if (!sid || !hasPayloadStorePlaceSnapshot(p)) return storeRow;

  const formatted = (p.formattedAddress ?? p.fullAddress ?? "").trim();
  const road = (p.roadAddress ?? p.streetAddress ?? addressLineHead(formatted)).trim();
  const detail = (p.detailAddress ?? p.unitFloorRoom ?? "").trim();
  const lat = Number(p.latitude);
  const lng = Number(p.longitude);
  if (
    sameText(storeRow.place_id, p.placeId) &&
    sameCoord(storeRow.lat, lat) &&
    sameCoord(storeRow.lng, lng) &&
    sameText(storeRow.address_line1, road || null)
  ) {
    return storeRow;
  }
  const patch = {
    place_id: p.placeId!.trim(),
    formatted_address: formatted,
    detail_address: detail || null,
    lat,
    lng,
    district: road || null,
    address_line1: road || null,
    address_line2: detail || null,
    region: p.province?.trim() || str(storeRow.region),
    city: p.cityMunicipality?.trim() || str(storeRow.city),
    /** 주소 SSOT 3단계: 매장 바랑가이·시/군 PSGC (회원 주소와 같은 기준) */
    ...computeStoreLocationColumns({
      region: p.province?.trim() || str(storeRow.region),
      city: p.cityMunicipality?.trim() || str(storeRow.city),
      address_line1: road || null,
      formatted_address: formatted,
      barangayHint: p.barangay ?? null,
    }),
  };

  /** Owner/Admin PATCH 와 같은 Policy A 검사 — place_id 는 formatted + 범위 내 lat/lng 동반. */
  const locCheck = assertStoreLocationPatchConsistent(
    {
      place_id: str(storeRow.place_id),
      formatted_address: str(storeRow.formatted_address),
      address_line1: str(storeRow.address_line1),
      lat: storeRow.lat,
      lng: storeRow.lng,
    },
    {
      place_id: patch.place_id,
      formatted_address: patch.formatted_address,
      address_line1: patch.address_line1,
      lat: patch.lat,
      lng: patch.lng,
    }
  );
  if (locCheck !== "ok") throw new Error("coordinates_invalid");

  const latChanged = num(storeRow.lat) !== lat;
  const lngChanged = num(storeRow.lng) !== lng;
  const { error } = await sb.from("stores").update(patch).eq("id", sid);
  if (error) throw new Error("address_update_failed");

  await afterCanonicalStoreLocationWrite({
    sb,
    storeId: sid,
    patch,
    slug: str(storeRow.slug),
    ownerUserId: str(storeRow.owner_user_id) ?? str(storeRow.ownerUserId),
  });

  if (latChanged || lngChanged) {
    await refreshStoreOrdersCheckoutGeoAfterStoreLocationChanged(sb, sid);
  }
  return { ...storeRow, ...patch };
}

/**
 * 매장 행이면 DB에 넣을 좌표·place·닉네임을 매장 스냅샷으로 정규화한다.
 * `opts.syncStore === false` — 이번 저장이 매장 위치를 바꾸지 않음(O2 · `shopAddressLocationChangedVsStored`) → 매장 행을 쓰지 않는다.
 */
export async function resolveUserAddressWritePayloadForShop(
  sb: SupabaseClient<any>,
  userId: string,
  p: UserAddressWritePayload,
  excludeAddressId?: string,
  opts?: { syncStore?: boolean },
): Promise<UserAddressWritePayload> {
  if (p.labelType !== "shop") {
    return { ...p, linkedStoreId: null };
  }
  const sid = (p.linkedStoreId ?? "").trim();
  if (!sid) {
    throw new Error("shop_store_required");
  }
  await assertNoDuplicateShopLinkedAddress(sb, userId, sid, excludeAddressId);
  const storeRow = await loadOwnedApprovedStoreRow(sb, userId, sid);
  if (!storeRow) {
    throw new Error("shop_owner_required");
  }

  const currentStoreRow =
    opts?.syncStore !== false && hasPayloadStorePlaceSnapshot(p)
      ? await syncApprovedStoreAddressFromAddressPayload(sb, storeRow, p)
      : storeRow;

  /** 이미 읽은(또는 방금 쓴) 매장 행으로 스냅샷 — 매장 다시 읽기 없음 */
  const snap = snapshotFromStoreRow(currentStoreRow);
  if (!snap) {
    throw new Error("shop_place_required");
  }
  const placeId = snap.placeId?.trim() ?? "";
  if (!placeId) {
    throw new Error("shop_place_required");
  }

  if (hasPayloadStorePlaceSnapshot(p)) {
    const userFormatted = (p.formattedAddress ?? p.fullAddress ?? "").trim();
    const userRoad = (p.roadAddress ?? p.streetAddress ?? addressLineHead(userFormatted)).trim();
    const snapFormatted = (snap.formattedAddress ?? snap.fullLine).trim();
    const formatted = userFormatted || snapFormatted;
    const road = userRoad || snap.roadLine || formatted;
    return {
      ...p,
      labelType: "shop",
      linkedStoreId: sid,
      nickname: encodeShopAddressNickname(sid),
      latitude: snap.lat,
      longitude: snap.lng,
      placeId,
      formattedAddress: formatted,
      roadAddress: road,
      fullAddress: formatted || snap.fullLine,
      streetAddress: (p.streetAddress?.trim() || road || snap.streetAddress || "").trim() || null,
      /** 구글 장소의 건물·POI 이름 — `stores.store_name`(프로필)과 별개 */
      buildingName: p.buildingName?.trim() || null,
      province: p.province?.trim() || snap.province,
      cityMunicipality: p.cityMunicipality?.trim() || snap.cityMunicipality,
    };
  }

  const formatted = (snap.formattedAddress ?? snap.fullLine).trim();
  const road = (snap.roadLine || formatted).trim();

  return {
    ...p,
    labelType: "shop",
    linkedStoreId: sid,
    nickname: encodeShopAddressNickname(sid),
    latitude: snap.lat,
    longitude: snap.lng,
    placeId,
    formattedAddress: formatted,
    roadAddress: road || formatted,
    fullAddress: formatted || snap.fullLine,
    streetAddress: snap.streetAddress ?? road.slice(0, 400),
    buildingName: p.buildingName?.trim() || null,
    province: snap.province ?? p.province ?? null,
    cityMunicipality: snap.cityMunicipality ?? p.cityMunicipality ?? null,
  };
}

/** PATCH 시 매장 스냅샷을 다시 덮어쓸지 — 배달 메모만 고칠 때는 false */
export function shouldApplyShopSnapshotToUpdatePatch(
  p: Partial<import("@/lib/addresses/user-address-types").UserAddressWritePayload>,
  dto: import("@/lib/addresses/user-address-types").UserAddressDTO
): boolean {
  if (p.labelType === "shop" || p.linkedStoreId !== undefined) return true;
  if (dto.labelType !== "shop") return false;
  return (
    p.placeId !== undefined ||
    p.latitude !== undefined ||
    p.longitude !== undefined ||
    p.formattedAddress !== undefined
  );
}

export function shopResolvedToAddressPatch(
  r: UserAddressWritePayload
): Partial<import("@/lib/addresses/user-address-types").UserAddressWritePayload> {
  return {
    labelType: "shop",
    linkedStoreId: r.linkedStoreId,
    nickname: r.nickname,
    latitude: r.latitude,
    longitude: r.longitude,
    placeId: r.placeId,
    formattedAddress: r.formattedAddress,
    roadAddress: r.roadAddress,
    fullAddress: r.fullAddress,
    streetAddress: r.streetAddress,
    buildingName: r.buildingName,
    province: r.province,
    cityMunicipality: r.cityMunicipality,
  };
}
