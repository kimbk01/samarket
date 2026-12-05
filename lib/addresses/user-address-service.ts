import type { SupabaseClient } from "@supabase/supabase-js";
import {
  payloadToInsertRow,
  payloadToUpdatePatch,
  rowToUserAddressDTO,
  userAddressDtoToWritePayload,
} from "@/lib/addresses/user-address-mapper";
import type {
  UserAddressDTO,
  UserAddressDefaultsDTO,
  UserAddressWritePayload,
} from "@/lib/addresses/user-address-types";
import { normalizeAddressNicknameKey } from "@/lib/addresses/address-nickname-key";
import { randomUUID } from "node:crypto";
import {
  LOCATION_ONLY_PENDING_NICKNAME_PREFIX,
  decodeLocationOnlyAddressNicknameId,
  encodeLocationOnlyAddressNickname,
} from "@/lib/addresses/location-only-address-nickname";
import { validatePlacesAddressPayload } from "@/lib/addresses/address-api-validation";
import {
  resolveUserAddressWritePayloadForShop,
  shopAddressLocationChangedVsStored,
  shouldApplyShopSnapshotToUpdatePatch,
  shopResolvedToAddressPatch,
} from "@/lib/addresses/resolve-user-address-shop-write";
import { isPostgresUniqueViolation } from "@/lib/postgres/unique-violation";
import {
  normalizeAddressClientRequestId,
  USER_ADDRESS_CLIENT_REQUEST_UNIQUE_INDEX,
} from "@/lib/addresses/address-client-request-id";
import {
  cleanAddressText,
  deriveAddressLocation,
  withDerivedAddressLocation,
  type AddressLocationInput,
} from "@/lib/addresses/address-location-ssot.server";
import { normalizeAddressWrite } from "@/lib/addresses/normalize-address-write.server";

const SEL =
  "id,user_id,label_type,linked_store_id,nickname,recipient_name,phone_number,country_code,country_name,province,city_municipality,barangay,district,street_address,building_name,unit_floor_room,landmark,latitude,longitude,place_id,formatted_address,road_address,detail_address,delivery_note,full_address,neighborhood_name,app_region_id,app_city_id,canonical_lgu_id,barangay_code,submunicipality_code,postal_code,precision,use_for_life,use_for_trade,use_for_delivery,is_default_master,is_default_life,is_default_trade,is_default_delivery,is_active,sort_order,last_used_at,created_at,updated_at";

/**
 * MASTER LOCATION SSOT — 행이 대표(master)가 될 때마다(대표 지정·첫 주소·대표 승계) 호출.
 * 1) 그 행의 위치값(앱 지역 ID·LGU)을 `deriveAddressLocation` 으로 다시 계산해 기록한다.
 *    (2026-11-09: 2026-04 폼으로 시/군 없이 저장된 주소를 대표로 지정해도 값이 비어 있던 결함)
 *    - LGU 는 비어 있을 때만 채운다(계산 실패 시 기존 값을 지우지 않음). 시/군 칸(표시 필드)은 바꾸지 않는다.
 *    - 앱 지역 ID 는 주소 문장 계산값이 있으면 그 값으로 맞춘다.
 * 2) 예전 생활·거래·배달 기본 표시(is_default_life/trade/delivery)를 이 회원 전체에서 끈다 — 기준은 대표 하나뿐.
 */
async function persistMasterAddressLocation(
  sb: SupabaseClient<any>,
  userId: string,
  addressId: string
): Promise<void> {
  const id = String(addressId ?? "").trim();
  if (!id) return;
  const { data, error } = await sb
    .from("user_addresses")
    .select(SEL)
    .eq("id", id)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (!error && data) {
    const dto = rowToUserAddressDTO(data as Record<string, unknown>);
    const d = deriveAddressLocation(dto);
    const patch: Record<string, unknown> = {};
    if (!cleanAddressText(dto.canonicalLguId) && d.canonicalLguId) patch.canonical_lgu_id = d.canonicalLguId;
    if (d.appRegionId && d.appCityId && (d.appRegionId !== dto.appRegionId || d.appCityId !== dto.appCityId)) {
      patch.app_region_id = d.appRegionId;
      patch.app_city_id = d.appCityId;
    }
    if (Object.keys(patch).length > 0) {
      const { error: upErr } = await sb.from("user_addresses").update(patch).eq("id", id).eq("user_id", userId);
      if (upErr) console.error("[persistMasterAddressLocation]", upErr.message);
    }
  }
  /**
   * 표시가 남은 행만 끈다 — 다른 행 updated_at(목록 정렬)을 건드리지 않게.
   * O3 (주소 감사 2026-12-06 §8): 예전에는 회원의 모든 행(삭제 행 포함)을 읽은 뒤 한 줄씩 UPDATE 했다 → 조건부 UPDATE 한 문장.
   * 삭제 행은 삭제 때 표시를 이미 끈다(`deleteUserAddress`) — 활성 행만 대상.
   */
  const { error: flagErr } = await sb
    .from("user_addresses")
    .update({ is_default_life: false, is_default_trade: false, is_default_delivery: false })
    .eq("user_id", userId)
    .eq("is_active", true)
    .or("is_default_life.eq.true,is_default_trade.eq.true,is_default_delivery.eq.true");
  if (flagErr) console.error("[persistMasterAddressLocation:legacy_flags]", flagErr.message);
}

function sortAddressList(rows: UserAddressDTO[]): UserAddressDTO[] {
  return [...rows].sort((a, b) => {
    const score = (x: UserAddressDTO) => (x.isDefaultMaster ? 0 : 4);
    const d = score(a) - score(b);
    if (d !== 0) return d;
    const au = a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0;
    const bu = b.lastUsedAt ? new Date(b.lastUsedAt).getTime() : 0;
    if (bu !== au) return bu - au;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

/** `labelType === shop` 이고 매장에 연결된 행 — 대표(마스터) 자동 지정 후보에서 제외한다. */
function isLinkedSamarketStoreAddressRow(dto: {
  labelType: UserAddressDTO["labelType"];
  linkedStoreId?: string | null;
}): boolean {
  return dto.labelType === "shop" && Boolean(String(dto.linkedStoreId ?? "").trim());
}

/** 일반(비매장연결) 주소가 하나라도 있으면 true — 매장만으로는 대표를 빼앗지 않도록 판별 */
async function userHasNonStoreLinkedAddress(sb: SupabaseClient<any>, userId: string): Promise<boolean> {
  const { data, error } = await sb
    .from("user_addresses")
    .select("label_type,linked_store_id")
    .eq("user_id", userId)
    .eq("is_active", true);
  if (error) throwUserAddressWriteError(error, "address_update_failed");
  for (const r of data ?? []) {
    const row = r as Record<string, unknown>;
    const lt = String(row.label_type ?? "");
    const lid = String(row.linked_store_id ?? "").trim();
    const isStore = lt === "shop" && Boolean(lid);
    if (!isStore) return true;
  }
  return false;
}

const ERR_STORE_CANNOT_BE_MASTER = "store_cannot_be_master";

async function assertStoreAddressNotForcedAsMasterWhenGeneralExists(
  sb: SupabaseClient<any>,
  userId: string,
  dto: { labelType: UserAddressDTO["labelType"]; linkedStoreId?: string | null },
): Promise<void> {
  if (!isLinkedSamarketStoreAddressRow(dto)) return;
  if (await userHasNonStoreLinkedAddress(sb, userId)) {
    throw new Error(ERR_STORE_CANNOT_BE_MASTER);
  }
}

/** Partial unique index — one active address per (user, linked store). Not a default-flag conflict. */
const LINKED_STORE_UNIQUE_INDEX = "user_addresses_user_active_linked_store_unique";

function throwUserAddressWriteError(
  error: { message?: string; code?: string; details?: string | null } | null,
  fallback: string,
): never {
  const msg = String(error?.message ?? fallback);
  if (`${msg} ${String(error?.details ?? "")}`.includes(LINKED_STORE_UNIQUE_INDEX)) {
    throw new Error("shop_address_duplicate");
  }
  if (isPostgresUniqueViolation(error) || /user_addresses_one_(master|life|trade|delivery)/i.test(msg)) {
    throw new Error("address_default_conflict");
  }
  console.error("[user-address-write]", fallback, msg);
  throw new Error(fallback);
}

/** INSERT must not carry default flags — unique indexes `user_addresses_one_*` fire on insert. */
export function userAddressInsertPayloadWithoutDefaultFlags(
  p: UserAddressWritePayload,
): UserAddressWritePayload {
  return {
    ...p,
    isDefaultMaster: false,
    isDefaultLife: false,
    isDefaultTrade: false,
    isDefaultDelivery: false,
  };
}

/** 매장 연결 행이 대표인데 일반 주소가 있으면 대표 플래그만 일반 주소 한 건으로 옮긴다. */
async function repairStoreLinkedMasterWhenGeneralAddressExists(
  sb: SupabaseClient<any>,
  userId: string,
  list: UserAddressDTO[],
): Promise<boolean> {
  const master = list.find((x) => x.isDefaultMaster);
  if (!master) return false;
  if (!isLinkedSamarketStoreAddressRow(master)) return false;
  /** 목록(활성 행 전체)으로 판정 — 같은 사실을 DB 에 다시 묻지 않는다 */
  const nonStore = list.filter((a) => !isLinkedSamarketStoreAddressRow(a));
  if (nonStore.length === 0) return false;
  const ordered = [...nonStore].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
  const pick = ordered[0];
  await setUserAddressMasterAtomic(sb, userId, pick.id);
  await persistMasterAddressLocation(sb, userId, pick.id);
  return true;
}

/**
 * READ ONLY. GET must not invent a master or rewrite flags.
 * Default repair belongs on create / update / delete / set-default writers.
 */
export async function listUserAddresses(
  sb: SupabaseClient<any>,
  userId: string
): Promise<UserAddressDTO[]> {
  const { data, error } = await sb
    .from("user_addresses")
    .select(SEL)
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("updated_at", { ascending: false });
  if (error) {
    console.error("[listUserAddresses]", error.message);
    throw new Error("load_failed");
  }
  // 조회 SSOT — 위치값은 `withDerivedAddressLocation` 결과만 내보낸다(DB 쓰기 없음)
  return sortAddressList(
    (data ?? []).map((r) => withDerivedAddressLocation(rowToUserAddressDTO(r as Record<string, unknown>))),
  );
}

/**
 * POST-WRITE invariant: store-linked row must not remain master when a general address exists. Not GET repair.
 * 반환 = 쓰기 뒤 최종 목록 — 쓰기 함수는 이 목록 하나로 응답한다(O4: 같은 행 다시 읽기 없음 · O5: 화면이 이 목록으로 기본값을 채움).
 * 대표를 고친 드문 경우만 목록을 한 번 더 읽는다(대표·위치 칸이 바뀌었으므로).
 */
async function repairStoreLinkedMasterAfterWrite(
  sb: SupabaseClient<any>,
  userId: string,
): Promise<UserAddressDTO[]> {
  const list = await listUserAddresses(sb, userId);
  const repaired = await repairStoreLinkedMasterWhenGeneralAddressExists(sb, userId, list);
  return repaired ? await listUserAddresses(sb, userId) : list;
}

/** 쓰기 결과 — 저장된 행 + 쓰기 뒤 활성 목록(정렬·위치값 = GET 목록과 같은 SSOT) */
export type UserAddressWriteResult = {
  address: UserAddressDTO;
  addresses: UserAddressDTO[];
};

function pickWrittenRow(list: UserAddressDTO[], id: string, fallback: UserAddressDTO): UserAddressDTO {
  return list.find((x) => x.id === id) ?? fallback;
}

/**
 * 제품 기본주소 완료 — 활성 `is_default_master` 행만.
 * region_name / 프로필 geo / “아무 주소나 있음” 은 완료가 아니다.
 */
export async function hasCanonicalDefaultMasterAddress(
  sb: SupabaseClient<any>,
  userId: string
): Promise<boolean> {
  const { data, error } = await sb
    .from("user_addresses")
    .select("id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .eq("is_default_master", true)
    .limit(1);
  if (error) {
    console.error("[hasCanonicalDefaultMasterAddress]", error.message);
    throw new Error("load_failed");
  }
  return Boolean(data && data.length > 0);
}

/** Alias of `hasCanonicalDefaultMasterAddress`. Geo fallback / list-side write 금지. */
export async function isMandatoryAddressGateSatisfied(
  sb: SupabaseClient<any>,
  userId: string
): Promise<boolean> {
  return hasCanonicalDefaultMasterAddress(sb, userId);
}

export async function getUserAddressDefaults(
  sb: SupabaseClient<any>,
  userId: string
): Promise<UserAddressDefaultsDTO> {
  return userAddressDefaultsFromList(await listUserAddresses(sb, userId));
}

/** 목록 → 기본값(추가 조회 없음) — GET 기본값·쓰기 응답이 같은 계산을 쓴다 */
export function userAddressDefaultsFromList(list: UserAddressDTO[]): UserAddressDefaultsDTO {
  return {
    master: list.find((x) => x.isDefaultMaster) ?? null,
    life: list.find((x) => x.isDefaultLife) ?? null,
    trade: list.find((x) => x.isDefaultTrade) ?? null,
    delivery: list.find((x) => x.isDefaultDelivery) ?? null,
    activeCount: list.length,
  };
}

export { pickAddressRowForDeliveryRouting } from "@/lib/addresses/pick-address-row-for-delivery-routing";

/** 거래 글 위치(일괄 지역 변경 포함)는 `lib/trade/location/resolve-trade-post-location.server.ts` 한 곳 — 주소 SSOT */

/**
 * 같은 사용자 내 주소 표시 이름 중복 방지. 반환값은 DB에 넣을 trim 된 표시 문자열.
 */
async function assertAddressNicknameUnique(
  sb: SupabaseClient<any>,
  userId: string,
  rawNickname: string,
  excludeAddressId?: string
): Promise<string> {
  const display = rawNickname.trim();
  const key = normalizeAddressNicknameKey(display);
  if (!key) {
    throw new Error("nickname_required");
  }
  const locOnlyForRow = decodeLocationOnlyAddressNicknameId(display);
  if (locOnlyForRow != null) {
    const selfId = excludeAddressId?.trim() ?? "";
    if (!selfId || locOnlyForRow !== selfId) {
      throw new Error("nickname_reserved_format");
    }
  }
  const { data, error } = await sb
    .from("user_addresses")
    .select("id,nickname")
    .eq("user_id", userId)
    .eq("is_active", true);
  if (error) throwUserAddressWriteError(error, "address_update_failed");
  for (const row of data ?? []) {
    const rid = String((row as { id: unknown }).id ?? "");
    if (excludeAddressId && rid === excludeAddressId) continue;
    const nk = normalizeAddressNicknameKey(String((row as { nickname?: unknown }).nickname ?? ""));
    if (nk === key) {
      throw new Error("nickname_duplicate");
    }
  }
  return display;
}

/**
 * 대표 주소 지정 — 기존 대표 해제 + 대상 지정을 DB 한 트랜잭션으로 (`user_address_set_master`, service_role 전용).
 * 해제·지정을 별도 문장으로 실행하면 실패·동시 요청 시 활성 대표 0건이 생긴다 (ADDR-DATA-004).
 */
async function setUserAddressMasterAtomic(
  sb: SupabaseClient<any>,
  userId: string,
  addressId: string,
): Promise<void> {
  const { data, error } = await sb.rpc("user_address_set_master", {
    p_user_id: userId,
    p_address_id: addressId,
  });
  if (error) throwUserAddressWriteError(error, "address_set_master_failed");
  const result = data as { ok?: boolean; error?: string } | null;
  if (result?.ok !== true) {
    throw new Error(result?.error === "address_not_found" ? "address_not_found" : "address_set_master_failed");
  }
}

async function applyDefaultFlagsOnCreate(
  sb: SupabaseClient<any>,
  userId: string,
  addressId: string,
  p: UserAddressWritePayload
): Promise<void> {
  if (p.isDefaultMaster) {
    await setUserAddressMasterAtomic(sb, userId, addressId);
    await persistMasterAddressLocation(sb, userId, addressId);
  }
}

async function userHasActiveMasterForWrite(
  sb: SupabaseClient<any>,
  userId: string,
  fallback: string,
): Promise<boolean> {
  const { data, error } = await sb
    .from("user_addresses")
    .select("id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .eq("is_default_master", true)
    .limit(1);
  if (error) throwUserAddressWriteError(error, fallback);
  return Boolean(data && data.length > 0);
}

/**
 * 활성 대표(`is_default_master`)가 없으면 방금 만든 주소를 대표로 지정한다.
 * (개수==1 판정은 동시 첫 생성 2건에서 대표가 0건이 되는 경합이 있어 "대표 없음" 기준으로 판정)
 * 매장 연결 행이 대표가 된 경우 일반 주소 우선 규칙은 이후 `repairStoreLinkedMasterAfterWrite` 가 맞춘다.
 */
async function ensureSomeoneDefaultIfFirst(
  sb: SupabaseClient<any>,
  userId: string,
  addressId: string,
  p: UserAddressWritePayload
): Promise<void> {
  if (p.isDefaultMaster) return;
  if (await userHasActiveMasterForWrite(sb, userId, "address_create_failed")) return;
  await setUserAddressMasterAtomic(sb, userId, addressId);
  await persistMasterAddressLocation(sb, userId, addressId);
}

export async function markUserAddressUsed(
  sb: SupabaseClient<any>,
  userId: string,
  id: string,
): Promise<void> {
  const { error } = await sb
    .from("user_addresses")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("is_active", true);
  if (error) throwUserAddressWriteError(error, "address_update_failed");
}

export async function setUserAddressAsDefault(
  sb: SupabaseClient<any>,
  userId: string,
  id: string,
  opts?: { master?: boolean; life?: boolean; trade?: boolean; delivery?: boolean },
): Promise<UserAddressDTO> {
  const { data: exists, error: e0 } = await sb
    .from("user_addresses")
    .select("id,label_type,linked_store_id")
    .eq("id", id)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (e0) throwUserAddressWriteError(e0, "address_set_master_failed");
  if (!exists) throw new Error("address_not_found");
  const targetPick = rowToUserAddressDTO(exists as Record<string, unknown>);

  const next = {
    master: opts?.master === true,
    life: opts?.life === true,
    trade: opts?.trade === true,
    delivery: opts?.delivery === true,
  };
  if (!next.master && !next.life && !next.trade && !next.delivery) {
    next.master = true;
  }
  if (next.life || next.trade || next.delivery) {
    next.master = true;
  }
  if (next.master) {
    await assertStoreAddressNotForcedAsMasterWhenGeneralExists(sb, userId, targetPick);
  }
  if (next.master) {
    await setUserAddressMasterAtomic(sb, userId, id);
    await persistMasterAddressLocation(sb, userId, id);
  }
  const list = await repairStoreLinkedMasterAfterWrite(sb, userId);
  const done = list.find((x) => x.id === id);
  if (!done) throw new Error("address_set_master_failed");
  return done;
}

export type { CheckoutDeliveryPayload } from "@/lib/addresses/user-address-format";
export { toCheckoutDeliveryPayload } from "@/lib/addresses/user-address-format";

/** 같은 client_request_id 로 이미 만든 주소 — 재시도·연타 시 새 행 대신 반환 (ADDR-DATA-003) */
async function findUserAddressByClientRequestId(
  sb: SupabaseClient<any>,
  userId: string,
  clientRequestId: string,
): Promise<UserAddressDTO | null> {
  const { data, error } = await sb
    .from("user_addresses")
    .select(SEL)
    .eq("user_id", userId)
    .eq("client_request_id", clientRequestId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throwUserAddressWriteError(error, "address_create_failed");
  return data ? rowToUserAddressDTO(data as Record<string, unknown>) : null;
}

export async function createUserAddress(
  sb: SupabaseClient<any>,
  userId: string,
  p: UserAddressWritePayload,
  opts?: { clientRequestId?: string | null },
): Promise<UserAddressDTO> {
  return (await createUserAddressWithList(sb, userId, p, opts)).address;
}

/** 새 주소 저장 + 쓰기 뒤 목록 (POST `/api/me/addresses` 응답 = 저장 행 + 목록) */
export async function createUserAddressWithList(
  sb: SupabaseClient<any>,
  userId: string,
  p: UserAddressWritePayload,
  opts?: { clientRequestId?: string | null },
): Promise<UserAddressWriteResult> {
  if (!p.useForLife && !p.useForTrade && !p.useForDelivery) {
    throw new Error("use_case_required");
  }
  const clientRequestId = normalizeAddressClientRequestId(opts?.clientRequestId);
  if (clientRequestId) {
    const replay = await findUserAddressByClientRequestId(sb, userId, clientRequestId);
    if (replay) {
      // 앞선 요청이 INSERT 후 대표 지정 단계에서 실패했을 수 있다 — 이번 입력·대표 지정을 끝까지 반영
      /** 위치 전용 임시 이름은 이 행 id 로 (첫 요청과 같은 값) */
      const replayInput: UserAddressWritePayload = String(p.nickname ?? "").trim().startsWith(LOCATION_ONLY_PENDING_NICKNAME_PREFIX)
        ? { ...p, nickname: encodeLocationOnlyAddressNickname(replay.id) }
        : p;
      const updated = await updateUserAddressWithList(sb, userId, replay.id, replayInput);
      if (updated.address.isDefaultMaster || replayInput.isDefaultMaster) return updated;
      if (await userHasActiveMasterForWrite(sb, userId, "address_create_failed")) return updated;
      await setUserAddressMasterAtomic(sb, userId, replay.id);
      await persistMasterAddressLocation(sb, userId, replay.id);
      const addresses = await repairStoreLinkedMasterAfterWrite(sb, userId);
      return { address: pickWrittenRow(addresses, replay.id, updated.address), addresses };
    }
  }
  const resolved = await resolveUserAddressWritePayloadForShop(sb, userId, p);
  const invalid = validatePlacesAddressPayload(resolved);
  if (invalid) {
    throw new Error(invalid);
  }
  /**
   * 새 행 id 를 서버가 먼저 정한다 — 위치 전용 이름(`__sam_tmp:` 임시)을 만들 때 바로 `__sam_loc:{id}` 로 바꿔
   * 저장 뒤 이름 보정 두 번째 요청이 없게 (설계 §3-2 · O4). 예전 앱의 보정 PATCH 는 같은 값이라 그대로 통과.
   */
  const newId = randomUUID();
  const rawNick = (resolved.nickname ?? "").trim();
  const nickInput = rawNick.startsWith(LOCATION_ONLY_PENDING_NICKNAME_PREFIX)
    ? encodeLocationOnlyAddressNickname(newId)
    : rawNick;
  const displayNick = await assertAddressNicknameUnique(sb, userId, nickInput, newId);
  const pNick: UserAddressWritePayload = { ...resolved, nickname: displayNick };
  // 저장 SSOT — 위치값은 서버가 주소로 계산한다(화면이 보낸 지역 ID 는 계산 실패 때만)
  const loc = deriveAddressLocation({ ...pNick, canonicalLguId: null } as AddressLocationInput);
  /** 주소 SSOT 2단계: 시/군 LGU 를 확정하지 못한 주소는 저장하지 않는다 — 모든 화면의 지역 기준이 이 값 하나 */
  if (!loc.canonicalLguId) throw new Error("address_city_unresolved");
  /** 주소 단일 정의 1단계 — 나라·세부·바랑가이(목록 대조)·정밀도·우편번호는 서버 한 곳에서 */
  const normalized = normalizeAddressWrite({
    full: pNick,
    incoming: pNick,
    lguId: loc.canonicalLguId,
    locationChanged: true,
  });
  const pWithNick: UserAddressWritePayload = { ...pNick, ...normalized };
  const row = payloadToInsertRow(userId, userAddressInsertPayloadWithoutDefaultFlags(pWithNick));
  row.app_region_id = loc.appRegionId;
  row.app_city_id = loc.appCityId;
  row.canonical_lgu_id = loc.canonicalLguId;
  row.id = newId;
  if (clientRequestId) row.client_request_id = clientRequestId;
  const { data, error } = await sb.from("user_addresses").insert(row).select(SEL).single();
  if (error) {
    const raced =
      clientRequestId &&
      `${String(error.message ?? "")} ${String((error as { details?: string | null }).details ?? "")}`.includes(
        USER_ADDRESS_CLIENT_REQUEST_UNIQUE_INDEX,
      )
        ? await findUserAddressByClientRequestId(sb, userId, clientRequestId)
        : null;
    if (raced) {
      const addresses = await listUserAddresses(sb, userId);
      return { address: pickWrittenRow(addresses, raced.id, raced), addresses };
    }
    throwUserAddressWriteError(error, "address_create_failed");
  }
  const dto = rowToUserAddressDTO(data as Record<string, unknown>);
  await applyDefaultFlagsOnCreate(sb, userId, dto.id, pWithNick);
  await ensureSomeoneDefaultIfFirst(sb, userId, dto.id, pWithNick);
  /** O4: 목록 1번만 — 같은 행 다시 읽기 없음(목록에 그 행이 들어 있다) */
  const addresses = await repairStoreLinkedMasterAfterWrite(sb, userId);
  return { address: pickWrittenRow(addresses, dto.id, dto), addresses };
}

export async function updateUserAddress(
  sb: SupabaseClient<any>,
  userId: string,
  id: string,
  p: Partial<UserAddressWritePayload>
): Promise<UserAddressDTO> {
  return (await updateUserAddressWithList(sb, userId, id, p)).address;
}

/** 주소 수정 + 쓰기 뒤 목록 (PATCH `/api/me/addresses/[id]` 응답 = 저장 행 + 목록) */
export async function updateUserAddressWithList(
  sb: SupabaseClient<any>,
  userId: string,
  id: string,
  p: Partial<UserAddressWritePayload>
): Promise<UserAddressWriteResult> {
  const { data: ex, error: e0 } = await sb
    .from("user_addresses")
    .select(SEL)
    .eq("id", id)
    .eq("user_id", userId)
    .eq("is_active", true)
    .single();
  if (e0 || !ex) throw new Error("address_not_found");
  const dto = rowToUserAddressDTO(ex as Record<string, unknown>);
  const base = userAddressDtoToWritePayload(dto);
  const mergedFull: UserAddressWritePayload = { ...base, ...p };
  /** O2: 매장 행은 이번 수정이 장소·좌표·도로를 실제로 바꿀 때만 다시 쓴다(합친 행에 장소가 있다는 이유로 쓰지 않음) */
  const resolved = await resolveUserAddressWritePayloadForShop(sb, userId, mergedFull, id, {
    syncStore: shopAddressLocationChangedVsStored(p, dto),
  });

  if (p.isDefaultMaster === true) {
    await assertStoreAddressNotForcedAsMasterWhenGeneralExists(sb, userId, resolved);
  }

  let merged: Partial<UserAddressWritePayload> = { ...p };
  if (resolved.labelType === "shop" && shouldApplyShopSnapshotToUpdatePatch(p, dto)) {
    merged = { ...p, ...shopResolvedToAddressPatch(resolved) };
  }
  if (p.labelType !== undefined && p.labelType !== "shop") {
    merged = { ...merged, linkedStoreId: null };
  }

  if (merged.nickname !== undefined) {
    const displayNick = await assertAddressNicknameUnique(sb, userId, String(merged.nickname), id);
    merged = { ...merged, nickname: displayNick };
  } else if (resolved.labelType === "shop" && shouldApplyShopSnapshotToUpdatePatch(p, dto) && resolved.nickname) {
    const displayNick = await assertAddressNicknameUnique(sb, userId, String(resolved.nickname), id);
    merged = { ...merged, nickname: displayNick };
  }

  const patch = payloadToUpdatePatch(merged);
  delete patch.is_default_master;
  delete patch.is_default_life;
  delete patch.is_default_trade;
  delete patch.is_default_delivery;

  const touchesCityIdentity =
    "city_municipality" in patch ||
    "province" in patch ||
    "place_id" in patch ||
    "latitude" in patch ||
    "longitude" in patch;
  const touchesGeo =
    "place_id" in patch ||
    "latitude" in patch ||
    "longitude" in patch ||
    "formatted_address" in patch ||
    "road_address" in patch ||
    "full_address" in patch ||
    "detail_address" in patch ||
    "unit_floor_room" in patch;
  if (touchesGeo) {
    const candidate = { ...base, ...merged } as UserAddressWritePayload;
    const inv = validatePlacesAddressPayload(candidate);
    if (inv) throw new Error(inv);
  }

  if (touchesCityIdentity || touchesGeo || "app_region_id" in patch || "app_city_id" in patch) {
    // 저장 SSOT — 바뀐 주소로 위치값을 다시 계산(예전 지역 ID 가 남지 않게 · 2026-11-09 A6)
    const next = { ...base, ...merged, canonicalLguId: null } as AddressLocationInput;
    const loc = deriveAddressLocation(next);
    const norm0 = (v: string | null | undefined) => cleanAddressText(v);
    const cityOrProvinceChanged0 =
      norm0(next.cityMunicipality) !== norm0(dto.cityMunicipality) || norm0(next.province) !== norm0(dto.province);
    /**
     * 주소 SSOT 2단계: 시/군이 바뀌었는데 LGU 를 확정하지 못하면 저장 거부.
     * 시/군 그대로(핀만 이동 등)면 기존 LGU 유지 — 판정 실패로 지우지 않는다.
     */
    /**
     * H4 (2026-11-09): 시/군·도를 실제로 바꾼 수정만 거부. 호수·메모만 바꾼 예전 주소(저장된 LGU 없음)는 그대로 저장한다
     * — 화면은 항상 시/군을 함께 보내므로 「칸이 왔다」가 아니라 「값이 바뀌었다」로 판단.
     */
    if (!loc.canonicalLguId && cityOrProvinceChanged0) {
      throw new Error("address_city_unresolved");
    }
    patch.app_region_id = loc.appRegionId;
    patch.app_city_id = loc.appCityId;
    const norm = (v: string | null | undefined) => cleanAddressText(v);
    const cityOrProvinceChanged =
      norm(loc.cityMunicipality) !== norm(dto.cityMunicipality) || norm(next.province) !== norm(dto.province);
    // MASTER LGU SSOT: never clear an existing id on failed resolve (pin-only / same city edits).
    if (loc.canonicalLguId || cityOrProvinceChanged) {
      patch.canonical_lgu_id = loc.canonicalLguId;
    }
  }

  {
    /**
     * 주소 단일 정의 1단계 — 위치가 실제로 바뀐 저장(좌표·장소 id 값이 다름)만 바랑가이·정밀도를 다시 정한다.
     * 화면은 수정 때도 칸 전체를 보내므로 「칸이 왔다」가 아니라 「값이 바뀌었다」로 판단(호수만 바꾼 예전 주소의 바랑가이를 지우지 않게).
     */
    const nextFull = { ...base, ...merged } as UserAddressWritePayload;
    const same = (a: number | null | undefined, b: number | null | undefined) =>
      a == null || b == null ? (a ?? null) === (b ?? null) : Math.abs(Number(a) - Number(b)) < 1e-7;
    /** 핀·나라가 바뀜 → 바랑가이 다시 대조. 장소만 바뀜(「이 건물이 아니에요」) → 정밀도만 다시, 바랑가이 유지 */
    const pinMoved =
      !same(nextFull.latitude, dto.latitude) ||
      !same(nextFull.longitude, dto.longitude) ||
      cleanAddressText(nextFull.countryCode) !== cleanAddressText(dto.countryCode);
    const locationChanged = pinMoved || cleanAddressText(nextFull.placeId) !== cleanAddressText(dto.placeId);
    const lguId =
      "canonical_lgu_id" in patch ? ((patch.canonical_lgu_id as string | null) ?? null) : (dto.canonicalLguId ?? null);
    const normalized = normalizeAddressWrite({ full: nextFull, incoming: merged, lguId, locationChanged, pinMoved });
    Object.assign(patch, payloadToUpdatePatch(normalized));
  }

  if (Object.keys(patch).length > 0) {
    const { error } = await sb.from("user_addresses").update(patch).eq("id", id).eq("user_id", userId);
    if (error) throwUserAddressWriteError(error, "address_update_failed");
  }
  if (p.isDefaultMaster === true) {
    await setUserAddressMasterAtomic(sb, userId, id);
    await persistMasterAddressLocation(sb, userId, id);
  }
  /** O4: 목록 1번만 — 같은 행 다시 읽기 없음 */
  const addresses = await repairStoreLinkedMasterAfterWrite(sb, userId);
  const written = addresses.find((x) => x.id === id);
  if (!written) throw new Error("address_not_found");
  return { address: written, addresses };
}

export async function deleteUserAddress(
  sb: SupabaseClient<any>,
  userId: string,
  id: string
): Promise<void> {
  await deleteUserAddressWithList(sb, userId, id);
}

/**
 * 주소 삭제 + 삭제 뒤 목록 (DELETE `/api/me/addresses/[id]` 응답 = 목록).
 * 대표를 지우면 남은 주소 하나를 대표로 — O12: 일반 주소가 있으면 매장 연결 주소를 대표로 올리지 않는다
 * (예전: 가장 최근 행이 매장이면 대표로 올렸다가 수리 단계가 바로 내림 = 대표 지정 2번).
 */
export async function deleteUserAddressWithList(
  sb: SupabaseClient<any>,
  userId: string,
  id: string
): Promise<{ addresses: UserAddressDTO[] }> {
  const { data: cur, error: e0 } = await sb
    .from("user_addresses")
    .select("id,is_default_master,is_default_life,is_default_trade,is_default_delivery")
    .eq("id", id)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (e0) throwUserAddressWriteError(e0, "address_delete_failed");
  if (!cur) throw new Error("address_not_found");

  // 비활성 행에 기본 플래그를 남기지 않는다 (ADDR-DATA-011 재발 방지)
  const { error } = await sb
    .from("user_addresses")
    .update({
      is_active: false,
      is_default_master: false,
      is_default_life: false,
      is_default_trade: false,
      is_default_delivery: false,
    })
    .eq("id", id)
    .eq("user_id", userId);
  if (error) throwUserAddressWriteError(error, "address_delete_failed");

  /** 남은 활성 목록 1번 — 승계 대상 고르기와 응답 목록을 같은 조회로 */
  const rest = await listUserAddresses(sb, userId);
  const wasMaster = !!(cur as Record<string, unknown>).is_default_master;
  if (!wasMaster || rest.length === 0) {
    const repaired = await repairStoreLinkedMasterWhenGeneralAddressExists(sb, userId, rest);
    return { addresses: repaired ? await listUserAddresses(sb, userId) : rest };
  }
  /** 승계 순서: 일반 주소 중 가장 최근 수정 → (일반 주소가 없을 때만) 매장 연결 주소 중 가장 최근 수정 */
  const byRecent = [...rest].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
  const next = byRecent.find((a) => !isLinkedSamarketStoreAddressRow(a)) ?? byRecent[0]!;
  await setUserAddressMasterAtomic(sb, userId, next.id);
  await persistMasterAddressLocation(sb, userId, next.id);
  /**
   * 응답 목록은 방금 읽은 목록에 대표 변경만 반영 — 다시 읽지 않는다.
   * 위치값은 조회 SSOT(`withDerivedAddressLocation`)가 이미 계산한 값이라 `persistMasterAddressLocation` 이 쓴 값과 같다.
   */
  return {
    addresses: sortAddressList(
      rest.map((a) => ({
        ...a,
        isDefaultMaster: a.id === next.id,
        isDefaultLife: false,
        isDefaultTrade: false,
        isDefaultDelivery: false,
      })),
    ),
  };
}
