import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_PROFILE_DUPLICATE_ERROR_CODE,
  ADMIN_PROFILE_DUPLICATE_FIELD,
  classifyAdminProfileDuplicate,
} from "@/lib/admin-users/admin-member-profile-write-error";
import { checkAdminSetPassword, mapSupabaseWeakPasswordError } from "@/lib/auth/admin-set-password-policy";
import { createClient } from "@supabase/supabase-js";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  adminCreateMemberAddressHasSelection,
  buildUserAddressSeedPayload,
  profileGeoFromAdminAddress,
  type AdminCreateMemberAddressInput,
} from "@/lib/admin-users/admin-create-member-address";
import { createUserAddress } from "@/lib/addresses/user-address-service";
import { requireSupabaseEnv } from "@/lib/env/runtime";
import {
  buildProfileRegionNameForStorage,
} from "@/lib/profile/profile-location";
import { REGIONS } from "@/lib/products/form-options";
import { resolveAdminProfilePhone } from "@/lib/phone/verify-phone-number";
import { buildManualMemberAuthEmail } from "@/lib/auth/manual-member-email";
import { escapeIlikePatternFragment } from "@/lib/community-messenger/profile-user-search-filter";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CreateMemberApiField =
  | "username"
  | "password"
  | "nickname"
  | "name"
  | "email"
  | "contactPhone"
  | "address"
  | "addressDetail"
  | "accountType"
  | "form";

function jsonFieldError(
  field: CreateMemberApiField,
  errorKey: string,
  status: number,
  legacyMessage?: string
) {
  return NextResponse.json(
    {
      ok: false,
      field,
      errorKey,
      error: legacyMessage ?? errorKey,
    },
    { status }
  );
}

/** 생성 실패(중복 아님) — DB·Auth 원문은 서버 로그에만 남기고 화면에는 일반 코드 (등록 후속 감사 8번) */
function createFailedResponse() {
  return NextResponse.json(
    { ok: false, error: "create_failed", field: "form", errorKey: "admin_users_err_create_failed" },
    { status: 500 },
  );
}

function parseAddressPayload(raw: unknown): AdminCreateMemberAddressInput | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const lat = o.latitude != null ? Number(o.latitude) : null;
  const lng = o.longitude != null ? Number(o.longitude) : null;
  return {
    placeId: String(o.placeId ?? "").trim(),
    latitude: lat != null && Number.isFinite(lat) ? lat : null,
    longitude: lng != null && Number.isFinite(lng) ? lng : null,
    formattedAddress: String(o.formattedAddress ?? "").trim(),
    roadAddress: String(o.roadAddress ?? "").trim(),
    fullAddress: String(o.fullAddress ?? "").trim(),
    streetAddress: String(o.streetAddress ?? "").trim(),
    unitFloorRoom: String(o.unitFloorRoom ?? "").trim(),
    buildingName: String(o.buildingName ?? "").trim(),
    barangay: String(o.barangay ?? "").trim(),
    cityMunicipality: String(o.cityMunicipality ?? "").trim(),
    province: String(o.province ?? "").trim(),
    neighborhoodName: String(o.neighborhoodName ?? "").trim(),
    deliveryNote: String(o.deliveryNote ?? "").trim(),
    barangayCandidates: textList(o.barangayCandidates),
    areaCandidates: textList(o.areaCandidates),
  };
}

function textList(v: unknown): string[] {
  return Array.isArray(v)
    ? v
        .map((x) => String(x ?? "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];
}

/**
 * 관리자 회원 수동 생성
 * - 일반 회원과 동일하게 Supabase `auth.users` + `public.profiles`(동일 PK = auth uid).
 * - `signInWithPassword`·RLS·`auth.uid()` 는 자가 가입 회원과 같은 경로로 동작.
 */
export async function POST(req: NextRequest) {
  const adminGate = await requireAdminPermission("users");
  if (!adminGate.ok) return adminGate.response;
  const admin = { ok: true as const, userId: adminGate.actor.userId };
  const supabaseEnv = requireSupabaseEnv({ requireServiceKey: true });
  if (!supabaseEnv.ok) {
    return NextResponse.json({ ok: false, error: supabaseEnv.error }, { status: 500 });
  }

  let body: {
    username?: string;
    password?: string;
    nickname?: string;
    email?: string;
    name?: string;
    accountType?: string;
    contactPhone?: string;
    /** @deprecated alias — prefer contactPhone */
    phone?: string;
    contactAddress?: string;
    regionCode?: string;
    cityCode?: string;
    addressStreetLine?: string;
    addressDetail?: string;
    addressPayload?: Record<string, unknown> & { seedNickname?: string };
  };
  try {
    body = await req.json();
  } catch {
    return jsonFieldError("email", "admin_users_err_bad_request", 400);
  }

  const username = String(body.username ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const nickname = String(body.nickname ?? "").trim();
  const emailRaw = String(body.email ?? "").trim().toLowerCase();
  const name = String(body.name ?? "").trim();
  const accountTypeRaw = String(body.accountType ?? "development_member").trim().toLowerCase();
  if (accountTypeRaw === "admin") {
    return jsonFieldError(
      "accountType",
      "use_staff_api_for_admin_create",
      403,
      await adminServerText("admin_api_users_use_staff_api")
    );
  }
  const memberType = "normal";
  const contactPhoneRaw = String(body.contactPhone ?? (body as { phone?: string }).phone ?? "").trim();
  const contactAddressRaw = String(body.contactAddress ?? "").trim();
  const regionIdLegacy = String(body.regionCode ?? "").trim();
  const cityIdLegacy = String(body.cityCode ?? "").trim();
  const streetIn = String(body.addressStreetLine ?? "").trim().slice(0, 500);
  const detailIn = String(body.addressDetail ?? "").trim().slice(0, 500);
  const addressFromBody = parseAddressPayload(body.addressPayload);
  const seedNickname = String(body.addressPayload?.seedNickname ?? "home").trim() || "home";

  /**
   * 가입 = 동의 + 전화 + 대표 주소 (가입 SSOT 2026-11-24 S4 · Owner 2026-10-20 「관리자 수동 인증 = 전화번호 필수」).
   * 관리자가 등록한 번호 = 인증된 번호. 번호 없는 「인증 완료」 생성 금지.
   */
  if (!contactPhoneRaw) {
    return jsonFieldError("contactPhone", "admin_users_err_phone_required", 400);
  }
  const resolvedPhone = resolveAdminProfilePhone(contactPhoneRaw);
  if (!resolvedPhone) {
    return jsonFieldError("contactPhone", "admin_users_member_verify_invalid_phone", 400);
  }
  if (contactAddressRaw.length > 2000) {
    return jsonFieldError("address", "admin_users_err_address_too_long", 400);
  }

  if (!username || username.length < 2 || username.length > 64) {
    return jsonFieldError("username", "admin_users_err_username_length", 400);
  }
  const passwordRule = checkAdminSetPassword(password, "member");
  if (!passwordRule.ok) {
    return jsonFieldError("password", passwordRule.errorKey, 400, passwordRule.error);
  }
  if (!nickname || nickname.length > 20) {
    return jsonFieldError("nickname", "admin_users_err_nickname_length", 400);
  }
  if (!name || name.length > 50) {
    return jsonFieldError("name", "admin_users_err_name_length", 400);
  }
  /** 이메일을 비우면 수동 회원 규칙 `loginId@manual.local`. */
  if (emailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
    return jsonFieldError("email", "admin_users_err_email_invalid", 400);
  }
  if (!["development_member", "operations_member"].includes(accountTypeRaw)) {
    return jsonFieldError("accountType", "admin_users_err_account_type_invalid", 400);
  }

  if (addressFromBody && adminCreateMemberAddressHasSelection(addressFromBody)) {
    if (!addressFromBody.unitFloorRoom.trim()) {
      return jsonFieldError("addressDetail", "addr_ui_detail_required_err", 400);
    }
  } else if (addressFromBody && addressFromBody.placeId.trim()) {
    return jsonFieldError("address", "addr_ui_pick_search_result", 400);
  } else if (!(String(body.regionCode ?? "").trim() && String(body.cityCode ?? "").trim())) {
    /** 대표 주소 필수 — 검색 결과 선택(또는 예전 지역·도시 코드) 없이 만들지 않는다 */
    return jsonFieldError("address", "addr_ui_pick_search_result", 400);
  }

  /** 필리핀 `09…`·한국 `+82…` — 전화 인증과 같은 저장 형식 (resolveAdminProfilePhone). */
  const phoneFields = resolvedPhone.storage;
  /** 대표 주소 연락처 — 필리핀은 기존대로 국내 9…, 한국은 나라가 드러나게 E.164. */
  const addressPhoneNumber =
    resolvedPhone.country === "KR" ? resolvedPhone.e164 : phoneFields.phone_number;
  /** Auth 로그인 식별자는 항상 loginId@manual.local. 연락 이메일은 profiles.email 만. */
  const authEmail = buildManualMemberAuthEmail(username);
  const contactEmail = emailRaw || null;
  const email = authEmail;
  const nowIso = new Date().toISOString();

  let regionId = regionIdLegacy;
  let cityId = cityIdLegacy;
  let profileGeo: ReturnType<typeof profileGeoFromAdminAddress> | null = null;

  if (addressFromBody && adminCreateMemberAddressHasSelection(addressFromBody)) {
    profileGeo = profileGeoFromAdminAddress(addressFromBody);
    const inferred = profileGeo.region_code?.includes("|")
      ? profileGeo.region_code.split("|", 2)
      : null;
    if (inferred?.[0]) regionId = inferred[0];
    if (inferred?.[1]) cityId = inferred[1];
  }

  const region_name =
    profileGeo?.region_name ?? buildProfileRegionNameForStorage(regionId, cityId);
  const address_street_line = profileGeo?.address_street_line ?? (streetIn || null);
  const address_detail = profileGeo?.address_detail ?? (detailIn || null);
  const latitude = profileGeo?.latitude ?? null;
  const longitude = profileGeo?.longitude ?? null;
  const full_address = profileGeo?.full_address ?? null;

  const supabase = createClient(supabaseEnv.url, supabaseEnv.serviceKey, {
    auth: { persistSession: false },
  });
  const { data: nicknameRows } = await supabase
    .from("profiles")
    .select("id")
    .ilike("nickname", escapeIlikePatternFragment(nickname))
    .limit(1);
  if (Array.isArray(nicknameRows) && nicknameRows.length > 0) {
    return jsonFieldError("nickname", "admin_users_err_nickname_taken", 409);
  }
  const { data: created, error: authError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      nickname,
      full_name: name,
      username,
      login_id: username,
      provider: "admin_manual",
      auth_provider: "admin_manual",
      manual_account_type: accountTypeRaw,
    },
  });

  const id = created.user?.id;
  const weakPassword = authError ? mapSupabaseWeakPasswordError(authError) : null;
  if (weakPassword) {
    return NextResponse.json(
      {
        ok: false,
        field: "password",
        error: weakPassword.error,
        reasons: weakPassword.reasons,
        errorKey: weakPassword.errorKey,
      },
      { status: 422 },
    );
  }
  if (authError || !id) {
    const raw = String(authError?.message ?? "").trim();
    const lower = raw.toLowerCase();
    if (
      lower.includes("already been registered") ||
      lower.includes("already registered") ||
      lower.includes("user already exists") ||
      lower.includes("email_exists") ||
      lower.includes("duplicate")
    ) {
      /** Auth 로그인 주소 = `<아이디>@manual.local` — 실제 원인은 아이디 칸(전체 감사 B3) */
      return jsonFieldError(
        "username",
        "admin_users_err_username_taken",
        409,
        ADMIN_PROFILE_DUPLICATE_ERROR_CODE.username
      );
    }
    console.error("[admin/users/create] auth user create failed", { message: raw || null });
    return createFailedResponse();
  }

  const profileRow: Record<string, unknown> = {
    id,
    email: contactEmail,
    auth_login_email: authEmail,
    display_name: nickname,
    username,
    nickname,
    realname: name,
    role: "user",
    ["is_admin"]: false,
    member_type: memberType,
    member_status: "active",
    verified_member_at: nowIso,
    manual_account_type: accountTypeRaw,
    is_special_member: false,
    phone: phoneFields.phone,
    phone_country_code: phoneFields.phone_country_code,
    phone_number: phoneFields.phone_number,
    phone_verified: true,
    phone_verification_status: "verified",
    phone_verified_at: nowIso,
    phone_verification_method: "admin_manual",
    status: "verified_user",
    preferred_country: "PH",
    provider: "admin_manual",
    auth_provider: "admin_manual",
    created_by_admin: admin.userId,
    last_login_at: nowIso,
    /** 주소 SSOT: profiles.region_* 는 쓰지 않는다 — 지역은 아래 대표 주소(createUserAddress) 하나 (2026-11-09) */
    address_street_line,
    address_detail,
    latitude,
    longitude,
    full_address,
    /**
     * 약관·개인정보 동의는 기록하지 않는다 — 법적 동의는 회원 본인이 첫 로그인 때 동의 화면에서 (가입 SSOT S4).
     * 관리자가 대신 동의를 기록하던 예전 동작 제거.
     */
  };
  const { error: profileError } = await (supabase as any).from("profiles").upsert(profileRow);
  if (profileError) {
    await supabase.auth.admin.deleteUser(id);
    /** 중복 → 409 + 칸·문구 (전체 감사 B3 · 등록 후속 감사 8번: 제약 이름으로만 판정) */
    const kind = classifyAdminProfileDuplicate(profileError.message, (profileError as { code?: string }).code);
    if (kind) {
      const mapped = ADMIN_PROFILE_DUPLICATE_FIELD[kind];
      return jsonFieldError(mapped.field, mapped.errorKey, 409, ADMIN_PROFILE_DUPLICATE_ERROR_CODE[kind]);
    }
    console.error("[admin/users/create] profile upsert failed", {
      code: (profileError as { code?: string }).code ?? null,
      message: profileError.message,
    });
    return createFailedResponse();
  }

  // 혜택·이벤트 선택 동의도 회원 본인이 첫 로그인 동의 화면에서 고른다(기록 없음 = 그 화면이 묻는다 · 가입 SSOT S4).

  const shouldSeedAddress =
    (addressFromBody && adminCreateMemberAddressHasSelection(addressFromBody)) ||
    (regionId && cityId);

  /**
   * 대표 주소 저장 실패 = 생성 취소 (가입 SSOT S4) — 주소 없는 수동 회원을 만들지 않는다.
   * Auth 사용자 삭제 → profiles·user_addresses 는 FK ON DELETE CASCADE(운영 2026-11-24 확인).
   */
  let addressSeedFailed = !shouldSeedAddress;
  if (shouldSeedAddress) {
    try {
      const regionMeta = REGIONS.find((r) => r.id === regionId);
      const cityMeta = regionMeta?.cities.find((c) => c.id === cityId);
      const provinceLabel = addressFromBody?.province || regionMeta?.name || null;
      const cityLabel = addressFromBody?.cityMunicipality || cityMeta?.name || null;

      if (addressFromBody && adminCreateMemberAddressHasSelection(addressFromBody)) {
        const payload = buildUserAddressSeedPayload(addressFromBody, {
          recipientName: name || nickname,
          phoneNumber: addressPhoneNumber,
          regionId,
          cityId,
        });
        payload.nickname = seedNickname;
        await createUserAddress(supabase as any, id, payload);
      } else if (regionId && cityId) {
        const streetParts = [streetIn, detailIn].filter(Boolean).join(", ").trim();
        const contactLine = contactAddressRaw.trim();
        const localityLine =
          provinceLabel && cityLabel ? `${provinceLabel} ${cityLabel}`.trim() : (region_name ?? "").trim();
        const fullAddress =
          [contactLine, streetParts, localityLine].filter((s) => s.length > 0).join(" · ").trim() ||
          localityLine ||
          "Philippines";

        await createUserAddress(supabase as any, id, {
          labelType: "home",
          nickname: seedNickname,
          recipientName: name || nickname,
          phoneNumber: addressPhoneNumber,
          countryCode: "PH",
          countryName: "Philippines",
          province: provinceLabel,
          cityMunicipality: cityLabel,
          streetAddress: streetIn || null,
          unitFloorRoom: detailIn || null,
          fullAddress,
          appRegionId: regionId,
          appCityId: cityId,
          useForLife: true,
          useForTrade: true,
          useForDelivery: true,
          isDefaultMaster: true,
          isDefaultLife: false,
          isDefaultTrade: false,
          isDefaultDelivery: false,
        });
      }
    } catch (seedErr) {
      console.error("[admin/users/create] representative address seed failed", seedErr);
      addressSeedFailed = true;
    }
  }
  if (addressSeedFailed) {
    await supabase.auth.admin.deleteUser(id).catch((delErr: unknown) => {
      console.error("[admin/users/create] rollback after address failure failed", delErr);
    });
    return jsonFieldError("address", "admin_users_err_address_seed_failed", 500);
  }

  void appendAuditLog(supabase, {
    actor_type: "admin",
    actor_id: admin.userId,
    target_type: "member",
    target_id: id,
    action: "admin_member_create",
    after_json: {
      username,
      nickname,
      accountType: accountTypeRaw,
      // never password
    },
  });

  return NextResponse.json({
    ok: true,
    user: {
      id,
      username,
      nickname,
      name,
      email,
      role: "user",
      memberType,
      accountType: accountTypeRaw,
      phoneVerified: true,
    },
  });
}
