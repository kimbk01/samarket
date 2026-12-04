import { NextRequest, NextResponse } from "next/server";
import { memberTempPasswordGate } from "@/lib/admin-users/member-temp-password-gate";
import { loadMasterPublicCityLabelsByUserIds } from "@/lib/addresses/master-public-city-labels.server";
import { checkAdminSetPassword, mapSupabaseWeakPasswordError } from "@/lib/auth/admin-set-password-policy";
import { type SupabaseClient } from "@supabase/supabase-js";
import { resolvePhoneVerificationDisplayStatus } from "@/lib/profile/admin-phone-verification-sync";
import { isMemberNicknameTaken, validateMemberNicknameInput } from "@/lib/profile/member-nickname-policy";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { assertMemberPasswordChangeAllowed } from "@/lib/admin-users/member-auth-target";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { userHasRecentWarn } from "@/lib/admin/admin-user-server";
import { mapProfileStatusToModeration } from "@/lib/admin-users/moderation-status";
import { adminMembershipRoleFromRow } from "@/lib/admin-users/member-role-badges";
import {
  resolveAdminAuthProvider,
  type AdminAuthListUser,
} from "@/lib/admin-users/resolve-admin-auth-provider";
import {
  resolveAdminDisplayEmail,
  resolveAdminLoginIdentifier,
  resolveAdminProviderUserId,
  type AdminLinkedIdentity,
} from "@/lib/admin-users/resolve-admin-user-display";
import {
  linkedProvidersFromIdentities,
  loadLinkedIdentitiesMapChunked,
  resolveProfileLessAdminNickname,
} from "@/lib/admin-users/admin-users-list-server";
import { rowToUserAddressDTO } from "@/lib/addresses/user-address-mapper";
import { formatUserAddressFull } from "@/lib/addresses/user-address-display-ssot";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import type { AdminUserDetail } from "@/lib/types/admin-user";
import { getOnboardingStatus } from "@/lib/auth/get-onboarding-status";
import { buildManualMemberAuthEmail } from "@/lib/auth/manual-member-email";
import { pickContactEmailForProfile } from "@/lib/auth/synthetic-auth-email";
import { manualLoginIdFromAuthEmail } from "@/lib/admin-users/member-sns-account";
import { resolveMemberPasswordResetSupported } from "@/lib/admin-users/member-password-eligibility";
import { findAuthUserByEmail } from "@/lib/auth/naver-oauth";
import { normalizeAdminAuthProvider as normalizeStoreAuthProviderForDetail } from "@/lib/admin-users/resolve-admin-auth-provider";
import {
  ensureManualLoginEmailAligned,
  resolveContactEmailCredentialPatch,
} from "@/lib/auth/manual-member-login-credential";
import { syncPhoneVerifiedServerCache } from "@/lib/auth/phone-otp-server-sync";
import {
  buildPhoneVerifiedMemberPatch,
  buildPhoneVerificationResetPatch,
  promoteLifecycleAfterAdminPhoneVerified,
  hasPhoneForAdminManualVerify,
  loadProfilePhoneRowSlice,
} from "@/lib/profile/admin-phone-verification-sync";
import { resolveAdminProfilePhone } from "@/lib/phone/verify-phone-number";
import {
  ADMIN_PROFILE_DUPLICATE_ERROR_CODE,
  classifyAdminProfileDuplicate,
} from "@/lib/admin-users/admin-member-profile-write-error";
import { resolveProfilePhoneStored, type ProfilePhoneRowSlice } from "@/lib/profile/resolve-profile-phone";
import { isAdminManualProvider } from "@/lib/auth/store-member-policy";
import { isValidDibayIdFormat, normalizeDibayIdInput } from "@/lib/auth/dibay-id-policy";
import {
  applyUsersPatchPrivilegeChange,
  parseUsersPatchMemberType,
  type UsersPatchMemberTypeInput,
} from "@/lib/admin/users-patch-privilege";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { invalidateTradeSellerPublicSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PHONE_VERIFICATION_STATUSES = ["unverified", "pending", "verified", "rejected"] as const;

/**
 * 프로필 저장 오류 → 오류 코드 (전체 감사 B3: 모든 중복을 「닉네임 중복」으로 보이던 결함). 화면이 코드로 문구를 고른다.
 * 어떤 고유 제약인지는 제약 이름으로만 판정 — 모르면 원문(일반 실패 문구로 표시).
 */

type TestUserForEnsure = {
  username?: string | null;
  display_name?: string | null;
  role?: string | null;
  contact_phone?: string | null;
  password?: string | null;
};

/** test_users 기준으로 Supabase Auth에 동일 UUID 사용자가 없으면 생성 */
async function ensureAuthUserFromTestRow(sb: SupabaseClient, userId: string, tu: TestUserForEnsure) {
  const username = String(tu.username ?? "").trim().toLowerCase();
  if (username.length < 2) {
    return {
      ok: false as const,
      error: "invalid_test_username",
      status: 400,
      message: await adminServerText("admin_api_users_test_username_missing"),
    };
  }

  const pwd = String(tu.password ?? "").trim();
  const password = pwd.length >= 4 ? pwd : `Samarket${userId.replace(/-/g, "").slice(0, 14)}!9`;
  const nickname = String(tu.display_name ?? "").trim() || username;

  const payloadBase = {
    id: userId,
    password,
    email_confirm: true,
    user_metadata: {
      nickname,
      username,
      login_id: username,
      auth_provider: "manual_admin_backfill",
    },
  };

  let email = buildManualMemberAuthEmail(username);
  let { error: createErr } = await sb.auth.admin.createUser({
    ...payloadBase,
    email,
  } as never);

  if (
    createErr &&
    /email|duplicate|already registered/i.test(String(createErr.message ?? ""))
  ) {
    email = buildManualMemberAuthEmail(
      `${username}+${userId.replace(/-/g, "").slice(0, 12)}`
    );
    ({ error: createErr } = await sb.auth.admin.createUser({
      ...payloadBase,
      email,
    } as never));
  }

  const refetch = await sb.auth.admin.getUserById(userId);
  if (refetch.data?.user) {
    return { ok: true as const, user: refetch.data.user };
  }

  if (
    createErr &&
    !/already|exists|registered/i.test(String(createErr.message ?? ""))
  ) {
    return {
      ok: false as const,
      error: createErr.message || "auth_create_failed",
      status: 500,
      message: createErr.message,
    };
  }

  return {
    ok: false as const,
    error: "auth_create_failed",
    status: 500,
    message: createErr?.message ?? await adminServerText("admin_api_users_auth_create_failed"),
  };
}

/**
 * profiles 없음 → (필요 시 test_users로 동일 UUID Auth 생성) → profiles upsert
 */
async function _ensureProfileRow(
  sb: SupabaseClient,
  userId: string
): Promise<
  | { ok: true; profile: { id: string; role: string | null }; createdNew: boolean }
  | { ok: false; error: string; status: number; message?: string }
> {
  const { data: existing, error: exErr } = await sb
    .from("profiles")
    .select("id, role")
    .eq("id", userId)
    .maybeSingle();
  if (exErr) return { ok: false, error: exErr.message, status: 500 };
  if (existing) {
    return { ok: true, profile: existing as { id: string; role: string | null }, createdNew: false };
  }

  const { data: testUser, error: tuErr } = await sb
    .from("test_users")
    .select("username, display_name, role, contact_phone, password")
    .eq("id", userId)
    .maybeSingle();
  if (tuErr) return { ok: false, error: tuErr.message, status: 500 };

  const tu = testUser as TestUserForEnsure | null;

  let authUser = (await sb.auth.admin.getUserById(userId)).data?.user ?? null;

  if (!authUser) {
    if (!tu) {
      return {
        ok: false,
        error: "no_manual_row",
        status: 404,
        message: await adminServerText("admin_api_users_no_manual_row"),
      };
    }
    const ensured = await ensureAuthUserFromTestRow(sb, userId, tu);
    if (!ensured.ok) {
      return {
        ok: false,
        error: ensured.error,
        status: ensured.status,
        message: ensured.message,
      };
    }
    authUser = ensured.user;
  }

  const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;

  const usernameRaw =
    (
      tu?.username?.trim() ||
      (typeof meta.username === "string" && meta.username) ||
      (typeof meta.login_id === "string" && meta.login_id) ||
      ""
    ).trim() || null;

  const nickname = (
    tu?.display_name?.trim() ||
    (typeof meta.nickname === "string" && meta.nickname) ||
    usernameRaw ||
    authUser.email?.split("@")[0] ||
    userId.slice(0, 8)
  ).trim();

  const email =
    authUser.email?.trim() ||
    (usernameRaw
      ? buildManualMemberAuthEmail(usernameRaw)
      : buildManualMemberAuthEmail(userId));

  const tr = String(tu?.role ?? "member").trim().toLowerCase();
  // AD-10 / AD-03: 프로필 보정은 일반 회원 기본값만 만든다 — test_users.role 로 권한 미러
  // (profiles.role·is_admin·관리자 티어·manual_account_type=admin)를 쓰지 않는다. 관리자 권한 SSOT = admin_memberships (Staff API).
  const role = "user";
  const member_type = tr === "special" || tr === "premium" ? "premium" : "normal";
  const is_special_member = tr === "special" || tr === "premium";
  const phoneRaw = tu?.contact_phone?.trim() || null;
  const nowIso = new Date().toISOString();
  const phone_verification_status = tu ? "verified" : phoneRaw ? "pending" : "unverified";
  /** 필리핀 `09…`·한국 `+82…` — 회원 수정·생성과 같은 저장 형식 (resolveAdminProfilePhone). */
  const resolvedPhone = phoneRaw ? resolveAdminProfilePhone(phoneRaw) : null;
  const phoneFields = resolvedPhone
    ? { ...resolvedPhone.storage }
    : { phone: null, phone_country_code: null, phone_number: null };

  const row: Record<string, unknown> = {
    id: userId,
    email,
    auth_login_email: email,
    username: usernameRaw,
    nickname,
    role,
    is_admin: false,
    member_type,
    member_status: tu ? "active" : "pending",
    manual_account_type: "operations_member",
    is_special_member,
    phone: phoneFields.phone,
    phone_country_code: phoneFields.phone_country_code,
    phone_number: phoneFields.phone_number,
    phone_verified: Boolean(tu),
    phone_verification_status,
    phone_verified_at: tu ? nowIso : null,
    verified_member_at: tu ? nowIso : null,
    phone_verification_method: tu ? "admin_manual" : null,
    status: "verified_user",
    preferred_country: "PH",
    provider:
      (typeof meta.provider === "string" && meta.provider) ||
      (tu ? "admin_manual" : "email"),
    auth_provider:
      (typeof meta.auth_provider === "string" && meta.auth_provider) ||
      (tu ? "admin_manual" : "email"),
  };

  const { error: upErr } = await sb.from("profiles").upsert(row);
  if (upErr) return { ok: false, error: upErr.message, status: 500 };

  const { data: created } = await sb.from("profiles").select("id, role").eq("id", userId).maybeSingle();
  if (!created) return { ok: false, error: "profile_upsert_missing", status: 500 };
  return { ok: true, profile: created as { id: string; role: string | null }, createdNew: true };
}

function phoneStatusToPatch(status: (typeof PHONE_VERIFICATION_STATUSES)[number]): Record<string, unknown> {
  switch (status) {
    case "verified":
      return {
        phone_verified: true,
        phone_verification_status: "verified",
        phone_verified_at: new Date().toISOString(),
        phone_verification_method: "admin_manual",
        member_status: "active",
        verified_member_at: new Date().toISOString(),
        status: "verified_user",
        preferred_country: "PH",
      };
    case "pending":
      return {
        phone_verified: false,
        phone_verification_status: "pending",
        phone_verified_at: null,
        phone_verification_method: null,
        member_status: "pending",
      };
    case "rejected":
      return {
        phone_verified: false,
        phone_verification_status: "rejected",
        phone_verified_at: null,
        phone_verification_method: null,
        member_status: "pending",
      };
    case "unverified":
      return {
        phone_verified: false,
        phone_verification_status: "unverified",
        phone_verified_at: null,
        phone_verification_method: null,
        member_status: "pending",
      };
  }
}

type AdminUserDetailRow = AdminUserDetail;

const AUTH_ONLY_ADDRESS_SELECT =
  "id,user_id,label_type,nickname,recipient_name,phone_number,country_code,country_name,province,city_municipality,barangay,district,street_address,building_name,unit_floor_room,landmark,latitude,longitude,full_address,neighborhood_name,app_region_id,app_city_id,use_for_life,use_for_trade,use_for_delivery,is_default_master,is_default_life,is_default_trade,is_default_delivery,is_active,sort_order,created_at,updated_at";

function locationLineFromUserAddress(dto: UserAddressDTO | null | undefined): string {
  if (!dto) return "";
  return formatUserAddressFull(dto)?.trim() ?? "";
}

function pickAdminLocationAddressForUser(rows: UserAddressDTO[]): UserAddressDTO | null {
  for (let i = 0; i < rows.length; i += 1) {
    const cur = rows[i];
    if (cur.isDefaultMaster) return cur;
  }
  return null;
}

async function loadAuthOnlyContactAddress(
  sb: SupabaseClient,
  userId: string
): Promise<string | null> {
  const { data: rows, error } = await sb
    .from("user_addresses")
    .select(AUTH_ONLY_ADDRESS_SELECT)
    .eq("user_id", userId)
    .eq("is_active", true);
  if (error || !Array.isArray(rows)) return null;
  const dtos = rows
    .map((row) => rowToUserAddressDTO(row as Record<string, unknown>))
    .filter((dto) => dto.userId);
  const best = pickAdminLocationAddressForUser(dtos);
  const line = locationLineFromUserAddress(best);
  return line || null;
}

/** profiles·test_users 없이 auth.users 만 있는 회원 — 목록 GET과 동일 read-only fallback */
async function buildAuthOnlyAdminUserDetail(
  sb: SupabaseClient,
  rawId: string,
  authUser: AdminAuthListUser
): Promise<AdminUserDetailRow> {
  const email = typeof authUser.email === "string" ? authUser.email.trim() : "";
  const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
  const linkedIdentitiesMap = await loadLinkedIdentitiesMapChunked(sb, [rawId]).catch(
    () => new Map<string, AdminLinkedIdentity[]>()
  );
  const linkedIdentities = linkedIdentitiesMap.get(rawId) ?? null;
  const authProvider = resolveAdminAuthProvider({
    authUser,
    profile: null,
    linkedProviders: linkedProvidersFromIdentities(linkedIdentities ?? undefined),
  });
  const providerUserId = resolveAdminProviderUserId({
    provider: authProvider,
    authUser,
    profile: null,
    linkedIdentities,
  });
  const loginIdentifier = resolveAdminLoginIdentifier({
    provider: authProvider,
    authUser,
    profile: null,
    testUser: null,
    linkedIdentities,
    providerUserId,
  });
  const displayEmail = resolveAdminDisplayEmail({
    authUser,
    profile: null,
    linkedIdentities,
    provider: authProvider,
  });
  const nicknameMeta =
    (typeof meta.nickname === "string" && meta.nickname.trim()) ||
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    "";
  const fallbackName = resolveProfileLessAdminNickname({
    userMetadata: meta,
    authEmail: email,
    loginIdentifier,
    userId: rawId,
  });
  const contactAddress = await loadAuthOnlyContactAddress(sb, rawId);

  return {
    id: rawId,
    username: null,
    email: displayEmail ?? null,
    role: "user",
    display_name: nicknameMeta || null,
    nickname: fallbackName,
    contact_phone: null,
    contact_address: contactAddress,
    phone_verified: false,
    phone_verified_at: null,
    phone_verification_status: "unverified",
    member_status: "pending",
    member_type: "normal",
    status: null,
    deleted_at: null,
    moderation_status: "warned",
    verified_member_at: null,
    created_at:
      typeof authUser.created_at === "string" && authUser.created_at ? authUser.created_at : null,
    hasProfile: false,
  };
}

/**
 * 관리자: profiles + test_users 단건 (+ auth-only read fallback)
 * GET /api/admin/users/:id
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdminPermission("users");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  const rawId = id?.trim();
  if (!rawId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  const supabase = gate.sb;
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select(
      "id, username, dibay_id, dibay_id_locked, dibay_id_auto_assigned, dibay_id_initial, dibay_id_changed_once, dibay_id_changed_at, email, auth_login_email, role, display_name, nickname, phone, phone_verified, phone_verified_at, phone_verification_status, phone_verification_method, provider, auth_provider, member_status, member_type, status, deleted_at, verified_member_at, created_at, last_login_at, region_code, region_name, address_street_line, address_detail, trust_score"
    )
    .eq("id", rawId)
    .maybeSingle();

  if (profileError) {
    return internalErrorResponse("load_failed", "[/api/admin/users/[id] GET]", profileError);
  }

  if (profile) {
    const prof = profile as {
      region_code?: string | null;
      region_name?: string | null;
      address_street_line?: string | null;
      address_detail?: string | null;
      status?: string | null;
      deleted_at?: string | null;
      member_type?: string | null;
      username?: string | null;
      dibay_id?: string | null;
      dibay_id_locked?: boolean | null;
      dibay_id_auto_assigned?: boolean | null;
      dibay_id_initial?: string | null;
      dibay_id_changed_once?: boolean | null;
      dibay_id_changed_at?: string | null;
      email?: string | null;
      auth_login_email?: string | null;
      role?: string | null;
      display_name?: string | null;
      nickname?: string | null;
      phone?: string | null;
      phone_verified?: boolean | null;
      phone_verified_at?: string | null;
      phone_verification_status?: string | null;
      phone_verification_method?: string | null;
      provider?: string | null;
      auth_provider?: string | null;
      member_status?: string | null;
      verified_member_at?: string | null;
      created_at?: string | null;
      last_login_at?: string | null;
      trust_score?: number | null;
    };
    // 가입 방식 = 목록과 같은 판정: user_auth_identities 우선, 관리자 생성(@manual.local) 인식 (설계안 ④)
    const detailLinked =
      (await loadLinkedIdentitiesMapChunked(supabase, [rawId]).catch(() => new Map<string, AdminLinkedIdentity[]>())).get(
        rawId,
      ) ?? [];
    const detailManualLoginId = manualLoginIdFromAuthEmail(prof.auth_login_email);
    const signupProvider = resolveAdminAuthProvider({
      profile: prof,
      linkedProviders: linkedProvidersFromIdentities(detailLinked),
      isManualTestUser:
        normalizeStoreAuthProviderForDetail(prof.auth_provider ?? prof.provider) === "manual" ||
        (detailManualLoginId !== null && !detailLinked.some((row) => row.provider !== "email")),
    });
    /** 대표 주소 SSOT = user_addresses.is_default_master (앱 게이트와 동일) — 레거시 profiles.region_* 는 사용하지 않음 (감사 #9) */
    const defaultMasterAddress = await loadAuthOnlyContactAddress(supabase as SupabaseClient, rawId).catch(() => null);
    const hasWarn = await userHasRecentWarn(supabase, rawId).catch(() => false);
    const moderationStatus = mapProfileStatusToModeration(
      prof.status,
      prof.deleted_at,
      hasWarn
    );
    /** 관리자 멤버십 — 전화 인증 판정(관리자 = 인증)에 쓰므로 user 를 만들기 전에 읽는다 (등록 감사 B7) */
    const { data: membershipRow } = await supabase
      .from("admin_memberships")
      .select("id, role, status, admin_tier, granted_at, bootstrap_seed")
      .eq("user_id", rawId)
      .eq("status", "active")
      .maybeSingle();
    /** 목록과 같은 기준 — 활성 멤버십 역할이 admin·super_admin */
    const detailPhoneGate = {
      ...prof,
      phone: prof.phone ?? null,
      privilegedAdmin:
        Boolean(membershipRow) && adminMembershipRoleFromRow((membershipRow as { role?: string | null }).role) !== null,
    };
    const detailPhoneStatus = resolvePhoneVerificationDisplayStatus(detailPhoneGate);
    const user: AdminUserDetailRow = {
      id: rawId,
      username: prof.username ?? null,
      dibay_id: prof.dibay_id ?? null,
      dibay_id_locked: prof.dibay_id_locked === true,
      dibay_id_auto_assigned: prof.dibay_id_auto_assigned === true,
      dibay_id_initial: prof.dibay_id_initial ?? null,
      dibay_id_changed_once: prof.dibay_id_changed_once === true,
      dibay_id_changed_at: prof.dibay_id_changed_at ?? null,
      /** 실제 로그인 아이디 — 관리자 발급 로그인 주소(`<id>@manual.local`)의 앞부분. SNS 회원은 null (F1: username 은 자동 아이디로 바뀔 수 있어 쓰지 않음) */
      manual_login_id: detailManualLoginId,
      // 연락 이메일만 — 내부 로그인 주소(native·@manual.local)는 내보내지 않는다 (설계안 ①)
      email: pickContactEmailForProfile(prof.email) ?? null,
      signup_provider: signupProvider,
      role: String(prof.role ?? "user").trim() || "user",
      display_name: prof.display_name ?? null,
      nickname: prof.nickname ?? null,
      contact_phone: prof.phone ?? null,
      contact_address: defaultMasterAddress,
      phone_verified: detailPhoneStatus === "verified",
      phone_verified_at: prof.phone_verified_at ?? null,
      /** 앱 게이트(hasVerifiedPhone)와 같은 판정 — 원시 status 컬럼만 보지 않는다 (감사 #8) */
      phone_verification_status: detailPhoneStatus,
      member_status: prof.member_status ?? null,
      member_type: prof.member_type ?? null,
      status: prof.status ?? null,
      deleted_at: prof.deleted_at ?? null,
      moderation_status: moderationStatus,
      verified_member_at: prof.verified_member_at ?? null,
      created_at: prof.created_at ?? null,
      last_login_at: prof.last_login_at ?? null,
      /** 회원 지역 = 대표 주소 시/군 (주소 SSOT · profiles.region_name 미사용, 2026-11-09) */
      region_name: (await loadMasterPublicCityLabelsByUserIds(supabase, [rawId]).catch(() => new Map<string, string | null>())).get(rawId) ?? null,
      hasProfile: true,
      trust_score:
        prof.trust_score != null && Number.isFinite(Number(prof.trust_score))
          ? Number(prof.trust_score)
          : null,
      /** 가입 단계 — 앱 가입 관문과 같은 판정 (가입 SSOT S4). 읽기 실패면 표시하지 않는다(undefined). */
      /** 탈퇴·삭제 회원은 표시하지 않음(전체 감사 A14) */
      registration_next_step: prof.deleted_at
        ? undefined
        : await getOnboardingStatus(supabase, rawId)
            .then((st) => st.registrationNextStep)
            .catch(() => undefined),
    };

    const { data: storeRows } = await supabase
      .from("stores")
      .select("id, store_name, slug, approval_status, is_visible, created_at")
      .eq("owner_user_id", rawId)
      .order("created_at", { ascending: false });

    return NextResponse.json({
      ok: true,
      user,
      stores: Array.isArray(storeRows) ? storeRows : [],
      adminMembership: membershipRow ?? null,
      activity: { status: "not_implemented" },
    });
  }

  const { data: testUser, error: testUserError } = await supabase
    .from("test_users")
    .select("id, username, role, display_name, contact_phone, contact_address, created_at")
    .eq("id", rawId)
    .maybeSingle();

  if (testUserError) {
    return internalErrorResponse("load_failed", "[/api/admin/users/[id] GET]", testUserError);
  }
  if (!testUser) {
    const { data: authData, error: authLoadError } = await supabase.auth.admin.getUserById(rawId);
    if (authLoadError || !authData?.user) {
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }
    const user = await buildAuthOnlyAdminUserDetail(
      supabase,
      rawId,
      authData.user as AdminAuthListUser
    );
    return NextResponse.json({ ok: true, user });
  }

  const role = String(testUser.role ?? "user").trim() || "user";
  const fromTestAddr = (testUser.contact_address as string | null | undefined)?.trim() ?? "";
  const user: AdminUserDetailRow = {
    id: rawId,
    username: (testUser.username ?? null) as string | null,
    email: null,
    role,
    display_name: (testUser.display_name ?? null) as string | null,
    nickname: (testUser.display_name ?? null) as string | null,
    contact_phone: (testUser.contact_phone ?? null) as string | null,
    contact_address: fromTestAddr || null,
    phone_verified: false,
    phone_verified_at: null,
    phone_verification_status: "unverified",
    member_status: "pending",
    member_type: "normal",
    status: null,
    deleted_at: null,
    moderation_status: "normal",
    verified_member_at: null,
    created_at: (testUser.created_at ?? null) as string | null,
    hasProfile: false,
  };

  return NextResponse.json({ ok: true, user });
}

/**
 * 회원 구분(memberType)·전화 인증 상태 — profiles 반영
 * Admin authority is never changed here; use the dedicated Staff API.
 * PATCH /api/admin/users/:id
 * body: { memberType?: 'normal'|'premium', phoneVerificationStatus?: ... }
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdminPermission("users");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  const userId = id?.trim();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  let body: {
    memberType?: string;
    phoneVerificationStatus?: string;
    nickname?: string;
    dibayId?: string;
    /** 관리자 아이디 변경 사유 — admin_set_dibay_id 가 같은 트랜잭션에서 audit_logs 에 기록 */
    dibayIdReason?: string;
    /** 관리자 생성 회원: @ID 변경 시 실제 로그인 아이디(@manual.local)도 같이 변경 (설계안 ⑧ G3) */
    syncManualLoginId?: boolean;
    phone?: string;
    email?: string;
    password?: string;
    /** 임시 비밀번호 사유 (재감사 v2 §4-6 · 결정 3) */
    reason?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const memberTypeRaw = body.memberType;
  const phoneRaw = body.phoneVerificationStatus;
  const nicknameRaw = body.nickname;
  const dibayIdRaw = body.dibayId;
  const phoneRawValue = body.phone;
  const emailRaw = body.email;
  const hasMember =
    memberTypeRaw !== undefined &&
    memberTypeRaw !== null &&
    String(memberTypeRaw).trim() !== "";
  const hasPhone =
    phoneRaw !== undefined && phoneRaw !== null && String(phoneRaw).trim() !== "";
  const hasPhoneNumber =
    phoneRawValue !== undefined && phoneRawValue !== null;
  const hasNickname =
    nicknameRaw !== undefined && nicknameRaw !== null && String(nicknameRaw).trim() !== "";
  const hasDibayId = dibayIdRaw !== undefined && dibayIdRaw !== null;
  const hasEmail = emailRaw !== undefined && emailRaw !== null;
  const passwordRaw = body.password;
  const hasPassword = passwordRaw !== undefined && passwordRaw !== null && String(passwordRaw).length > 0;

  // R4: memberType / phoneVerificationStatus are not profile-edit mutations.
  // Privilege → R6; verification approve/reset → /phone-verification (S15).
  if (hasMember) {
    return NextResponse.json(
      { ok: false, error: "member_type_not_via_profile_edit" },
      { status: 400 },
    );
  }
  if (hasPhone) {
    return NextResponse.json(
      { ok: false, error: "phone_verification_via_s15" },
      { status: 400 },
    );
  }

  if (!hasNickname && !hasDibayId && !hasPhoneNumber && !hasEmail && !hasPassword) {
    return NextResponse.json({ ok: false, error: "nothing_to_update" }, { status: 400 });
  }

  let nextPassword: string | null = null;
  let passwordReason: string | null = null;
  if (hasPassword) {
    // 재감사 v2 §4-6 · 결정 3: 임시 비밀번호 = 최고관리자 전용 + 사유 필수 (auth route 와 같은 판정)
    const tempGate = memberTempPasswordGate(gate.actor, body.reason);
    if (!tempGate.ok) return tempGate.response;
    passwordReason = tempGate.reason;
    const pwd = String(passwordRaw);
    const passwordRule = checkAdminSetPassword(pwd, "member");
    if (!passwordRule.ok) {
      return NextResponse.json(
        { ok: false, error: passwordRule.error, errorKey: passwordRule.errorKey },
        { status: 400 },
      );
    }
    nextPassword = pwd;
  }

  let requestedMemberType: UsersPatchMemberTypeInput | null = null;
  if (hasMember) {
    const parsed = parseUsersPatchMemberType(memberTypeRaw);
    if (parsed && typeof parsed === "object" && "error" in parsed) {
      return NextResponse.json({ ok: false, error: "invalid_member_type" }, { status: 400 });
    }
    requestedMemberType = parsed;
  }

  let phoneStatus: (typeof PHONE_VERIFICATION_STATUSES)[number] | null = null;
  if (hasPhone) {
    const p = String(phoneRaw).trim().toLowerCase();
    if (!PHONE_VERIFICATION_STATUSES.includes(p as (typeof PHONE_VERIFICATION_STATUSES)[number])) {
      return NextResponse.json({ ok: false, error: "invalid_phone_status" }, { status: 400 });
    }
    phoneStatus = p as (typeof PHONE_VERIFICATION_STATUSES)[number];
  }

  let nextNickname: string | null = null;
  if (hasNickname) {
    /** 회원 공개 이름 SSOT 와 같은 검증(2~20자) — lib/profile/member-nickname-policy */
    const checked = validateMemberNicknameInput(nicknameRaw);
    if (!checked.ok) return NextResponse.json({ ok: false, error: checked.message }, { status: checked.status });
    nextNickname = checked.nickname;
  }

  let nextDibayId: string | null | undefined = undefined;
  if (hasDibayId) {
    const normalized = normalizeDibayIdInput(dibayIdRaw);
    if (!normalized) {
      /** 공개 아이디 삭제 금지 — 비우면 친구 검색·표시가 끊긴다 */
      return NextResponse.json({ ok: false, error: "dibay_id_required" }, { status: 400 });
    } else if (!isValidDibayIdFormat(normalized)) {
      return NextResponse.json({ ok: false, error: "invalid_dibay_id" }, { status: 400 });
    } else {
      nextDibayId = normalized;
    }
  }
  /** 관리자 아이디 변경 사유 필수 (감사 기록) — DB admin_set_dibay_id 도 동일하게 거부 */
  const dibayIdReason = typeof body.dibayIdReason === "string" ? body.dibayIdReason.trim() : "";
  if (nextDibayId) {
    if (!dibayIdReason) {
      return NextResponse.json({ ok: false, error: "dibay_id_reason_required" }, { status: 400 });
    }
    if (dibayIdReason.length > 300) {
      return NextResponse.json({ ok: false, error: "dibay_id_reason_too_long" }, { status: 400 });
    }
  }

  let nextPhonePatch: Record<string, unknown> | null = null;
  if (hasPhoneNumber) {
    const rawPhone = String(phoneRawValue ?? "").trim();
    if (!rawPhone) {
      nextPhonePatch = { phone: null, phone_country_code: null, phone_number: null };
    } else {
      const resolvedPhone = resolveAdminProfilePhone(rawPhone);
      if (!resolvedPhone) {
        return NextResponse.json({ ok: false, error: "invalid_phone" }, { status: 400 });
      }
      nextPhonePatch = { ...resolvedPhone.storage };
    }
  }

  let nextEmail: string | null | undefined = undefined;
  if (hasEmail) {
    const email = String(emailRaw ?? "").trim().toLowerCase();
    nextEmail = email || null;
    if (email && !email.includes("@")) {
      return NextResponse.json({ ok: false, error: "invalid_email" }, { status: 400 });
    }
  }

  const { sb } = gate;

  const [{ data: initialProfile, error: profileError }, authLookup] = await Promise.all([
    sb
      .from("profiles")
      .select("id, dibay_id, username, email, auth_login_email, provider, auth_provider, phone, phone_country_code, phone_number")
      .eq("id", userId)
      .maybeSingle(),
    sb.auth.admin.getUserById(userId),
  ]);
  const currentAuthEmail =
    String(authLookup.data?.user?.email ?? "").trim().toLowerCase() || null;

  if (profileError) {
    return internalErrorResponse("save_failed", "[/api/admin/users/[id] PATCH]", profileError);
  }
  if (!initialProfile) {
    return NextResponse.json({ ok: false, error: "profile_required" }, { status: 403 });
  }

  const privilegeResult = await applyUsersPatchPrivilegeChange(sb, {
    userId,
    requestedMemberType,
  });
  if (!privilegeResult.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: privilegeResult.error,
        ...(privilegeResult.message ? { message: privilegeResult.message } : {}),
      },
      { status: privilegeResult.status }
    );
  }

  if (
    privilegeResult.memberTypePatch === null &&
    privilegeResult.privilegeHandled === false &&
    !hasMember &&
    phoneStatus === null &&
    nextNickname === null &&
    nextDibayId === undefined &&
    nextPhonePatch === null &&
    nextEmail === undefined &&
    nextPassword === null
  ) {
    return NextResponse.json({ ok: false, error: "nothing_to_update" }, { status: 400 });
  }

  /**
   * 공개 아이디 — admin_set_dibay_id 한 트랜잭션: dibay_id·username 동시 갱신 + 사유·실행자·전후 값 감사 기록.
   * 회원 본인 1회 변경권 컬럼은 건드리지 않는다(정책 C). 다른 필드 저장보다 먼저 실행해 실패 시 아무것도 쓰지 않는다.
   */
  /** 닉네임 중복도 RPC(아이디 변경) 전에 확인 — 일부만 저장되고 409 를 돌려주는 상태 방지 */
  if (nextNickname !== null && (await isMemberNicknameTaken(sb, userId, nextNickname))) {
    return NextResponse.json(
      { ok: false, error: ADMIN_PROFILE_DUPLICATE_ERROR_CODE.nickname },
      { status: 409 },
    );
  }

  /**
   * 설계안 ⑧ G3 — 관리자 생성 회원은 @ID 와 실제 로그인 아이디(xxx@manual.local)가 따로 남는다.
   * 관리자가 「로그인 아이디도 같이 변경」을 고르면 RPC 전에 대상·중복을 확인하고, RPC 성공 후 Auth 로그인 주소를 바꾼다.
   */
  const syncManualLoginId = body.syncManualLoginId === true && Boolean(nextDibayId);
  const nextManualLoginEmail = syncManualLoginId && nextDibayId ? buildManualMemberAuthEmail(nextDibayId) : null;
  if (syncManualLoginId && nextManualLoginEmail) {
    const syncLinked = (await loadLinkedIdentitiesMapChunked(sb, [userId]).catch(() => new Map())).get(userId) ?? [];
    const isAdminCreated = resolveMemberPasswordResetSupported({
      authUserPresent: Boolean(authLookup.data?.user),
      authEmail: currentAuthEmail,
      profileAuthLoginEmail: (initialProfile as { auth_login_email?: string | null }).auth_login_email ?? null,
      profileAuthProvider: (initialProfile as { auth_provider?: string | null }).auth_provider ?? null,
      profileProvider: (initialProfile as { provider?: string | null }).provider ?? null,
      linkedSnsProviders: syncLinked.map((row: { provider: string }) => row.provider),
    });
    if (!isAdminCreated) {
      return NextResponse.json(
        { ok: false, error: "login_id_sync_not_manual", message: await adminServerText("admin_api_users_login_id_manual_only") },
        { status: 400 },
      );
    }
    if (nextManualLoginEmail !== currentAuthEmail) {
      const [authOwner, profileOwner] = await Promise.all([
        findAuthUserByEmail(sb, nextManualLoginEmail).catch(() => null),
        sb.from("profiles").select("id").eq("auth_login_email", nextManualLoginEmail).neq("id", userId).limit(1),
      ]);
      const takenByAuth = Boolean(authOwner && authOwner.id !== userId);
      const takenByProfile = Array.isArray(profileOwner.data) && profileOwner.data.length > 0;
      if (takenByAuth || takenByProfile) {
        return NextResponse.json(
          { ok: false, error: "login_id_taken", message: await adminServerText("admin_api_users_login_id_taken") },
          { status: 409 },
        );
      }
    }
  }

  if (nextDibayId) {
    const { data: rpcData, error: rpcError } = await sb.rpc("admin_set_dibay_id", {
      p_target_user_id: userId,
      p_dibay_id: nextDibayId,
      p_actor_user_id: gate.actor.userId,
      p_reason: dibayIdReason,
    });
    if (rpcError) {
      return NextResponse.json({ ok: false, error: "dibay_id_update_failed" }, { status: 500 });
    }
    const rpc = (rpcData ?? {}) as { ok?: boolean; error?: string };
    if (rpc.ok !== true) {
      const code = String(rpc.error ?? "dibay_id_update_failed");
      const status =
        code === "dibay_id_taken" || code === "dibay_id_similar_taken"
          ? 409
          : code === "profile_missing"
            ? 404
            : code === "forbidden"
              ? 500
              : 400;
      return NextResponse.json({ ok: false, error: code }, { status });
    }
    /** 아이디만 바꿔도(patch 비어 있음) 회원 공개 신원·판매자 공개 정보 공유 칸을 지운다 (2026-12-05 재감사) */
    invalidateTradeSellerPublicSharedCache([userId]);
    if (syncManualLoginId && nextManualLoginEmail && nextManualLoginEmail !== currentAuthEmail) {
      const { error: loginErr } = await sb.auth.admin.updateUserById(userId, {
        email: nextManualLoginEmail,
        email_confirm: true,
      });
      if (loginErr) {
        return NextResponse.json(
          {
            ok: false,
            error: "login_id_update_failed",
            message: await adminServerText("admin_api_users_login_id_update_failed"),
          },
          { status: 500 },
        );
      }
      await sb.from("profiles").update({ auth_login_email: nextManualLoginEmail }).eq("id", userId);
      void appendAuditLog(sb, {
        actor_type: "admin",
        actor_id: gate.actor.userId,
        target_type: "member",
        target_id: userId,
        action: "admin_member_login_id_change",
        before_json: { login_email: currentAuthEmail },
        after_json: { login_email: nextManualLoginEmail, reason: dibayIdReason, via: "users_patch_dibay_id" },
      });
    }
  }

  const patch: Record<string, unknown> = {};
  if (privilegeResult.memberTypePatch) {
    Object.assign(patch, privilegeResult.memberTypePatch);
  }
  if (phoneStatus !== null) {
    if (phoneStatus === "verified") {
      const phoneRow = await loadProfilePhoneRowSlice(sb, userId);
      if (!hasPhoneForAdminManualVerify(phoneRow, nextPhonePatch)) {
        return NextResponse.json({ ok: false, error: "phone_required" }, { status: 400 });
      }
      Object.assign(patch, buildPhoneVerifiedMemberPatch({ method: "admin_manual", phoneRow }));
    } else {
      Object.assign(patch, phoneStatusToPatch(phoneStatus));
    }
  }
  if (nextNickname !== null) {
    patch.nickname = nextNickname;
    patch.display_name = nextNickname;
  }
  /**
   * 관리자가 번호를 바꾸거나 지웠다 (전체 감사 B4).
   * - 지움 → 전화 인증 해제(번호 없는 「인증됨」 금지)
   * - 다른 번호로 바꿈 → 회원 본인 OTP 로 인증한 회원은 인증 해제(새 번호는 확인 안 됨).
   *   관리자 생성 회원은 「관리자가 등록한 번호 = 인증」(Owner 2026-10-20) 그대로.
   * - 같은 요청에서 인증 상태도 바꾸면(phoneStatus) 그쪽이 우선.
   */
  let phoneChangeAudit: Record<string, unknown> | null = null;
  if (nextPhonePatch !== null) {
    Object.assign(patch, nextPhonePatch);
    const beforePhone = resolveProfilePhoneStored(initialProfile as ProfilePhoneRowSlice);
    const afterPhone = typeof nextPhonePatch.phone === "string" ? nextPhonePatch.phone : null;
    if ((beforePhone ?? null) !== (afterPhone ?? null)) {
      const manual = isAdminManualProvider(initialProfile as { provider?: string | null; auth_provider?: string | null; email?: string | null });
      const resetVerification = phoneStatus === null && (!afterPhone || !manual);
      if (resetVerification) Object.assign(patch, buildPhoneVerificationResetPatch());
      const last4 = (v: string | null | undefined) => (v ? String(v).replace(/\D/g, "").slice(-4) : null);
      phoneChangeAudit = {
        phone_before_last4: last4(beforePhone),
        phone_after_last4: last4(afterPhone),
        verification_reset: resetVerification,
      };
    }
  }
  let authEmailUpdate: string | undefined = undefined;
  if (nextEmail !== undefined) {
    const contactPlan = resolveContactEmailCredentialPatch({
      nextContactEmail: nextEmail,
      profile: {
        provider: (initialProfile as { provider?: string | null } | null)?.provider ?? null,
        auth_provider: (initialProfile as { auth_provider?: string | null } | null)?.auth_provider ?? null,
        username: (initialProfile as { username?: string | null } | null)?.username ?? null,
        email: (initialProfile as { email?: string | null } | null)?.email ?? null,
        auth_login_email: (initialProfile as { auth_login_email?: string | null } | null)?.auth_login_email ?? null,
      },
      authEmail: currentAuthEmail,
    });
    Object.assign(patch, contactPlan.profilePatch);
    authEmailUpdate = contactPlan.authEmailUpdate;
  }

  if (Object.keys(patch).length > 0) {
    const { error: updateError } = await sb.from("profiles").update(patch).eq("id", userId);
    if (updateError) {
      /** 중복 → 409 + 코드 · 그 외 DB 오류 → 일반 코드(원문은 서버 로그만, 등록 후속 감사 8번) */
      const kind = classifyAdminProfileDuplicate(updateError.message, (updateError as { code?: string }).code);
      if (kind) {
        return NextResponse.json({ ok: false, error: ADMIN_PROFILE_DUPLICATE_ERROR_CODE[kind] }, { status: 409 });
      }
      console.error("[admin/users/:id] profile update failed", {
        userId,
        code: (updateError as { code?: string }).code ?? null,
        message: updateError.message,
      });
      return NextResponse.json({ ok: false, error: "update_failed" }, { status: 500 });
    }
    /** 이름·사진이 바뀌었을 수 있다 — 뒤 단계가 실패해도 거래 상세 판매자 공개 정보 공유 캐시는 지운다 */
    invalidateTradeSellerPublicSharedCache([userId]);
  }
  /**
   * 닉네임 예비 표 맞춤 (2026-12-04 감사) — `test_users.display_name` 은 profiles 행이 없을 때 쓰는 예비 이름.
   * 어드민 변경이 이 표를 안 고쳐 예전 이름이 남았다. 행이 있을 때만 같은 값으로(실패해도 profiles 저장은 유지).
   */
  if (nextNickname !== null) {
    const { error: tuErr } = await sb.from("test_users").update({ display_name: nextNickname }).eq("id", userId);
    if (tuErr) {
      console.error("[admin/users/:id] test_users display_name sync failed", { userId, code: tuErr.code ?? null });
    }
  }
  /** 인증 완료로 바꿨을 때만 계정 상태 승격 — 정지·차단·탈퇴 회원은 그대로(전체 감사 B1) */
  const lifecyclePromoted =
    phoneStatus === "verified" ? await promoteLifecycleAfterAdminPhoneVerified(sb, userId) : false;

  /** 인증 상태를 바꿨거나 번호가 바뀌었으면(인증 해제 포함 — 전체 감사 B4) 서버 캐시의 예전 「인증됨」을 비운다 */
  if (phoneStatus !== null || phoneChangeAudit !== null) {
    await syncPhoneVerifiedServerCache(userId);
  }

  if (nextPassword) {
    const targetGuard = await assertMemberPasswordChangeAllowed(sb, {
      targetUserId: userId,
      actorUserId: gate.actor.userId,
      actorIsSuperAdmin: gate.actor.isSuperAdmin,
    });
    if (!targetGuard.ok) {
      void appendAuditLog(sb, {
        actor_type: "admin",
        actor_id: gate.actor.userId,
        target_type: "member",
        target_id: userId,
        action: "PASSWORD_TEMP_SET_DENIED",
        after_json: {
          error: targetGuard.error,
          status: targetGuard.status,
          detail: "detail" in targetGuard ? targetGuard.detail ?? null : null,
          targetClass: "targetClass" in targetGuard ? targetGuard.targetClass ?? null : null,
          via: "users_patch",
          reason: passwordReason,
        },
      });
      return NextResponse.json(
        {
          ok: false,
          error: targetGuard.error,
          message:
            targetGuard.error === "membership_lookup_failed"
              ? await adminServerText("admin_api_users_pw_membership_lookup_failed")
              : targetGuard.error === "membership_unavailable"
                ? await adminServerText("admin_api_users_pw_membership_unavailable")
                : undefined,
        },
        { status: targetGuard.status },
      );
    }
  }

  /** profiles 변경과 Auth 로그인 자격(이메일·비번·닉네임)을 함께 맞춤.
   * 수동/관리자 계정: 연락 이메일로 Auth.email 을 옮기지 않는다.
   */
  const authPatch: {
    email?: string;
    password?: string;
    email_confirm?: boolean;
    user_metadata?: Record<string, unknown>;
  } = {};
  if (authEmailUpdate) {
    authPatch.email = authEmailUpdate;
    authPatch.email_confirm = true;
  }
  if (nextPassword) {
    authPatch.password = nextPassword;
  }
  if (nextNickname !== null) {
    authPatch.user_metadata = { nickname: nextNickname, full_name: nextNickname };
  }
  if (Object.keys(authPatch).length > 0) {
    const { error: authErr } = await sb.auth.admin.updateUserById(userId, authPatch as never);
    const weakPassword = authErr && nextPassword ? mapSupabaseWeakPasswordError(authErr) : null;
    if (weakPassword) {
      void appendAuditLog(sb, {
        actor_type: "admin",
        actor_id: gate.actor.userId,
        target_type: "member",
        target_id: userId,
        action: "PASSWORD_TEMP_SET_REJECTED",
        after_json: { reasons: weakPassword.reasons, via: "users_patch", reason: passwordReason },
      });
      return NextResponse.json(
        { ok: false, error: weakPassword.error, reasons: weakPassword.reasons, errorKey: weakPassword.errorKey },
        { status: 422 },
      );
    }
    if (authErr) {
      /** 프로필은 이미 저장됨 — 부분 반영을 감사 기록에 남긴다(전체 감사 B4) */
      void appendAuditLog(sb, {
        actor_type: "admin",
        actor_id: gate.actor.userId,
        target_type: "member",
        target_id: userId,
        action: "admin_member_profile_update",
        after_json: {
          fields: Object.keys(body).filter((k) => k !== "password" && k !== "reason"),
          partial: "auth_update_failed",
          ...(phoneChangeAudit ?? {}),
        },
      });
      console.error("[/api/admin/users/[id] PATCH]", "auth_update_failed", authErr.message);
      return NextResponse.json(
        {
          ok: false,
          error: "auth_update_failed",
        },
        { status: 500 }
      );
    }
    if (nextPassword) {
      void ensureManualLoginEmailAligned(sb, userId);
      void appendAuditLog(sb, {
        actor_type: "admin",
        actor_id: gate.actor.userId,
        target_type: "member",
        target_id: userId,
        action: "PASSWORD_TEMP_SET",
        after_json: { via: "users_patch", reason: passwordReason },
      });
    }
  }

  const changedFields = Object.keys(body).filter((k) => k !== "password" && k !== "reason");
  void appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: gate.actor.userId,
    target_type: "member",
    target_id: userId,
    action: "admin_member_profile_update",
    after_json: {
      fields: changedFields,
      ...(phoneChangeAudit ?? {}),
      ...(phoneStatus === "verified" ? { lifecycle_promoted: lifecyclePromoted } : {}),
      // never password
    },
  });

  return NextResponse.json({ ok: true });
}
