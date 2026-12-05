import { NextResponse } from "next/server";
import { withDerivedAddressLocation } from "@/lib/addresses/address-location-ssot.server";
import { addressRecordFromUser, formatAddress } from "@/lib/addresses/address-format";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { isAdminMemberUuidSearch } from "@/lib/admin-users/admin-member-list-query";
import { rowToUserAddressDTO } from "@/lib/addresses/user-address-mapper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ADDRESS_SELECT =
  "id,user_id,label_type,linked_store_id,nickname,recipient_name,phone_number,country_code,country_name,province,city_municipality,barangay,district,street_address,building_name,unit_floor_room,landmark,latitude,longitude,place_id,formatted_address,road_address,detail_address,delivery_note,full_address,neighborhood_name,app_region_id,app_city_id,canonical_lgu_id,barangay_code,use_for_life,use_for_trade,use_for_delivery,is_default_master,is_default_life,is_default_trade,is_default_delivery,is_active,sort_order,last_used_at,created_at,updated_at";

/** 전체 단계 3줄(제목·주소·세부) — 빈 줄 제외 */
function fullAddressLines(dto: Parameters<typeof addressRecordFromUser>[0]): string[] {
  const f = formatAddress(addressRecordFromUser(dto), "full");
  return [f.title, f.address, f.detail].filter((x): x is string => Boolean(x));
}

/** READ ONLY. listUserAddresses is also read-only; this route selects member rows directly. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const gate = await requireAdminPermission("users");
  if (!gate.ok) return gate.response;

  const { id } = await params;
  const userId = id?.trim() ?? "";
  if (!userId || !isAdminMemberUuidSearch(userId)) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  /** 주소 = 회원 주소록만 (주소 단일 정의 2단계 D12) — profiles 예전 주소 칸은 주소로 쓰지 않는다 */
  const { data: rows, error: addressError } = await gate.sb
    .from("user_addresses")
    .select(ADDRESS_SELECT)
    .eq("user_id", userId)
    .eq("is_active", true);

  if (addressError) {
    console.error("[/api/admin/users/[id]/addresses GET]", "address_load_failed", addressError.message);
    return NextResponse.json({ ok: false, error: "address_load_failed", code: "address_load_failed" }, { status: 500 });
  }

  const addresses = (rows ?? [])
    .map((row) => withDerivedAddressLocation(rowToUserAddressDTO(row as Record<string, unknown>)))
    .filter((dto) => dto.userId);
  /** 회원 지역 = 대표 주소(주소 SSOT, 2026-11-09). profiles.region_* 는 대표 주소와 동기되지 않는 예전 값이라 지역으로 쓰지 않는다 */
  const master = addresses.find((a) => a.isDefaultMaster) ?? null;

  return NextResponse.json({
    ok: true,
    profileAddress: {
      regionCode: master?.canonicalLguId ?? null,
      regionName: master ? formatAddress(addressRecordFromUser(master), "public") : null,
      lines: master ? fullAddressLines(master) : [],
    },
    addresses,
  });
}
