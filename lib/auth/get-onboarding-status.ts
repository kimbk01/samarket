import type { SupabaseClient } from "@supabase/supabase-js";
import { hasCanonicalDefaultMasterAddress } from "@/lib/addresses/user-address-service";
import { hasStoreTermsConsent, type RequiredStoreConsentVersions } from "@/lib/auth/store-member-policy";
import { hasVerifiedPhone } from "@/lib/auth/post-login-profile-policy";
import { hasActiveAdminMembershipOrLegacyRole } from "@/lib/admin/admin-membership";
import { isPrivilegedAdminRole, normalizeAdminRole } from "@/lib/auth/admin-policy";
import {
  deriveDibaySignupStatus,
  isDibayIdComplete,
  isDibayProfileComplete,
} from "@/lib/auth/dibay-signup-status";
import type { DibayOnboardingStatusValue } from "@/lib/auth/dibay-signup-status";
import {
  resolveRequiredConsentVersions,
  resolveRequiredConsentVersionsStrict,
} from "@/lib/legal/resolve-required-consent-versions";
import { requiredConsentForClient } from "@/lib/legal/client-required-consent";
import { nextRegistrationStep, type DibayRegistrationStep } from "@/lib/auth/dibay-registration-steps";

/**
 * SAMarket 사용자 온보딩 상태 — 콜백·게이트·라우팅 분기에 공통으로 사용한다.
 *
 * - `consentComplete`/`signupComplete`: 약관·개인정보 동의 (proxy 동의 관문·D5 클레임 계약)
 * - `registrationComplete`/`registrationNextStep`: 가입 = 동의 + 전화 인증 + 대표 주소 (2026-11-24 가입 SSOT — 화면 관문 기준)
 */
export type OnboardingStatus = {
  profileExists: boolean;
  usernameComplete: boolean;
  dibayIdComplete: boolean;
  nicknameComplete: boolean;
  consentComplete: boolean;
  addressComplete: boolean;
  phoneVerified: boolean;
  profileComplete: boolean;
  signupComplete: boolean;
  /** 가입 완료 = 동의 + 전화 인증 + 대표 주소 (`dibay-registration-steps`) */
  registrationComplete: boolean;
  /** 첫 미완료 가입 단계 — 완료면 null */
  registrationNextStep: DibayRegistrationStep | null;
  isPrivilegedAdmin: boolean;
  dibayId: string | null;
  dibayIdLocked: boolean;
  username: string | null;
  usernameConfirmed: boolean;
  termsAcceptedAt: string | null;
  termsVersion: string | null;
  privacyAcceptedAt: string | null;
  privacyVersion: string | null;
  onboardingCompletedAt: string | null;
  onboardingStatus: DibayOnboardingStatusValue | null;
  displayName: string | null;
  avatarUrl: string | null;
  /**
   * Consent versions `consentComplete` was judged against (CMS published ko, STORE_* fallback).
   * Downstream re-derivations (destination, signup-status) must reuse this — never STORE_* alone.
   */
  requiredConsent?: RequiredStoreConsentVersions | null;
};

type ProfileRowSubset = {
  id: string | null;
  username: string | null;
  username_confirmed: boolean | null;
  dibay_id: string | null;
  dibay_id_locked: boolean | null;
  display_name?: string | null;
  avatar_url?: string | null;
  nickname: string | null;
  email: string | null;
  role: string | null;
  phone_verified: boolean | null;
  phone_verified_at: string | null;
  phone_verification_method: string | null;
  provider: string | null;
  auth_provider: string | null;
  terms_accepted_at: string | null;
  terms_version: string | null;
  privacy_accepted_at: string | null;
  privacy_version: string | null;
  onboarding_completed_at: string | null;
  onboarding_status: string | null;
  /** 저장된 전화번호 — 전화 인증 판정 필수 입력 (DB 함수 2026-11-24 적용 · 재감사 R2) */
  phone: string | null;
};

function pickTrimmedString(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function loadProfileSubset(
  sb: SupabaseClient,
  userId: string
): Promise<ProfileRowSubset | null> {
  const { data, error } = await sb
    .from("profiles")
    .select(
      "id,username,username_confirmed,dibay_id,dibay_id_locked,display_name,avatar_url,nickname,email,role,phone_verified,phone_verified_at,phone_verification_method,provider,auth_provider,terms_accepted_at,terms_version,privacy_accepted_at,privacy_version,onboarding_completed_at,onboarding_status,phone"
    )
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return mapProfileSubset(data as Record<string, unknown>);
}

function mapProfileSubset(row: Record<string, unknown>): ProfileRowSubset {
  return {
    id: pickTrimmedString(row.id),
    username: pickTrimmedString(row.username),
    username_confirmed: row.username_confirmed === true,
    dibay_id: pickTrimmedString(row.dibay_id),
    dibay_id_locked: row.dibay_id_locked === true,
    display_name: pickTrimmedString(row.display_name),
    avatar_url: pickTrimmedString(row.avatar_url),
    nickname: pickTrimmedString(row.nickname),
    email: pickTrimmedString(row.email),
    role: pickTrimmedString(row.role),
    phone_verified: row.phone_verified === true,
    phone_verified_at: pickTrimmedString(row.phone_verified_at),
    phone_verification_method: pickTrimmedString(row.phone_verification_method),
    provider: pickTrimmedString(row.provider),
    auth_provider: pickTrimmedString(row.auth_provider),
    terms_accepted_at: pickTrimmedString(row.terms_accepted_at),
    terms_version: pickTrimmedString(row.terms_version),
    privacy_accepted_at: pickTrimmedString(row.privacy_accepted_at),
    privacy_version: pickTrimmedString(row.privacy_version),
    onboarding_completed_at: pickTrimmedString(row.onboarding_completed_at),
    onboarding_status: pickTrimmedString(row.onboarding_status),
    phone: pickTrimmedString(row.phone),
  };
}

type OnboardingFacts = {
  profile: ProfileRowSubset | null;
  addressComplete: boolean;
  /** 활성 관리자 판정 — null 이면 아직 모름(기존 경로로 조회) */
  privilegedAdmin: boolean | null;
};

/**
 * 순서 4 (docs/audit/supabase-request-fanout-full-root-cause-2026-11-01.md §11): 프로필 · 기본 주소 · 활성 관리자를
 * DB 함수 `member_onboarding_facts` 1회로. 함수가 없거나 실패하면 null → 기존 3회 조회.
 */
async function loadOnboardingFactsViaRpc(sb: SupabaseClient, userId: string): Promise<OnboardingFacts | null> {
  if (typeof (sb as { rpc?: unknown }).rpc !== "function") return null;
  try {
    const { data, error } = await sb.rpc("member_onboarding_facts", { p_user_id: userId });
    if (error || !data || typeof data !== "object") return null;
    const facts = data as { profile?: unknown; has_default_address?: unknown; admin_role?: unknown };
    const profile =
      facts.profile && typeof facts.profile === "object" ? mapProfileSubset(facts.profile as Record<string, unknown>) : null;
    const adminRole = typeof facts.admin_role === "string" ? facts.admin_role : null;
    return {
      profile,
      addressComplete: facts.has_default_address === true,
      privilegedAdmin: isPrivilegedAdminRole(normalizeAdminRole(adminRole)),
    };
  } catch {
    return null;
  }
}

/**
 * DB 함수가 없거나 실패했을 때의 대체 경로.
 * O8 (주소 감사 2026-12-06 §8): 주소 조회를 0.9초 시간 경주로 「주소 없음」 판정하지 않는다(주소가 있는 회원을 주소 단계로 보냈고 타이머도 남았다).
 * 주소 조회 실패 = 「모름」 → 막지 않는다(주소 완료로 둔다). 주소가 정말 없으면 조회가 false 를 돌려준다.
 */
async function loadOnboardingFactsLegacy(sb: SupabaseClient, userId: string): Promise<OnboardingFacts> {
  const [profileSettled, addressSettled] = await Promise.allSettled([
    loadProfileSubset(sb, userId),
    hasCanonicalDefaultMasterAddress(sb, userId),
  ]);
  return {
    profile: profileSettled.status === "fulfilled" ? profileSettled.value : null,
    addressComplete: addressSettled.status === "fulfilled" ? addressSettled.value : true,
    privilegedAdmin: null,
  };
}

/**
 * 사용자 ID 로 온보딩 상태를 조회한다 (DB 함수 1회 · 실패 시 기존 2~3회).
 */
export async function getOnboardingStatus(
  sb: SupabaseClient,
  userId: string,
  opts?: {
    /**
     * 필수 약관 버전을 한 번도 읽지 못했으면 기본 버전으로 판정하지 않고 `RequiredConsentVersionsUnavailableError` 를 던진다
     * (가입 후속 감사 B10) — 가입 관문 판정·이동(signup-status·mandatory-address-gate·단계 화면·동의 화면)만 쓴다.
     * 기본(false)은 기존과 같음 — 통화·쓰기 API 등 다른 호출처 동작 불변.
     */
    strictConsentVersions?: boolean;
  },
): Promise<OnboardingStatus> {
  const facts = (await loadOnboardingFactsViaRpc(sb, userId)) ?? (await loadOnboardingFactsLegacy(sb, userId));
  const profile = facts.profile;
  const profileExists = profile?.id !== null && profile?.id !== undefined;
  const required = opts?.strictConsentVersions
    ? await resolveRequiredConsentVersionsStrict()
    : await resolveRequiredConsentVersions();
  const consentComplete = hasStoreTermsConsent(
    {
      terms_accepted_at: profile?.terms_accepted_at ?? null,
      terms_version: profile?.terms_version ?? null,
      privacy_accepted_at: profile?.privacy_accepted_at ?? null,
      privacy_version: profile?.privacy_version ?? null,
    },
    required,
  );
  const dibayIdComplete = isDibayIdComplete(profile ?? undefined);
  const usernameComplete = dibayIdComplete;
  const nicknameComplete = Boolean(
    (profile?.display_name && profile.display_name.length > 0) ||
      (profile?.nickname && profile.nickname.length > 0)
  );
  const isPrivilegedAdmin = profileExists
    ? (facts.privilegedAdmin ??
      (await hasActiveAdminMembershipOrLegacyRole(sb, userId, profile?.role ?? null).catch(() => false)))
    : false;
  const phoneVerified =
    isPrivilegedAdmin ||
    hasVerifiedPhone({
      role: profile?.role ?? null,
      privilegedAdmin: isPrivilegedAdmin,
      phone_verified: profile?.phone_verified ?? false,
      phone_verified_at: profile?.phone_verified_at ?? null,
      phone_verification_method: profile?.phone_verification_method ?? null,
      provider: profile?.provider ?? profile?.auth_provider ?? null,
      auth_provider: profile?.auth_provider ?? null,
      email: profile?.email ?? null,
      phone: profile?.phone ?? null,
    });

  const addressComplete = facts.addressComplete;

  const signup = deriveDibaySignupStatus(profile ?? undefined, {
    hasSession: profileExists,
    privilegedAdmin: isPrivilegedAdmin,
    requiredConsent: required,
  });

  const registrationNextStep = profileExists
    ? nextRegistrationStep({
        consentComplete: signup.consentComplete,
        phoneVerified,
        addressComplete,
        isPrivilegedAdmin,
      })
    : "terms";

  return {
    profileExists,
    usernameComplete,
    dibayIdComplete,
    nicknameComplete,
    consentComplete,
    addressComplete,
    phoneVerified,
    profileComplete: profileExists && isDibayProfileComplete(profile ?? undefined),
    signupComplete: signup.signupComplete,
    registrationComplete: registrationNextStep === null,
    registrationNextStep,
    isPrivilegedAdmin,
    dibayId: profile?.dibay_id ?? null,
    dibayIdLocked: profile?.dibay_id_locked === true,
    username: profile?.username ?? null,
    usernameConfirmed: profile?.username_confirmed === true,
    termsAcceptedAt: profile?.terms_accepted_at ?? null,
    termsVersion: profile?.terms_version ?? null,
    privacyAcceptedAt: profile?.privacy_accepted_at ?? null,
    privacyVersion: profile?.privacy_version ?? null,
    onboardingCompletedAt: profile?.onboarding_completed_at ?? null,
    onboardingStatus: signup.onboardingStatus,
    displayName: profile?.display_name ?? null,
    avatarUrl: profile?.avatar_url ?? null,
    requiredConsent: requiredConsentForClient(required),
  };
}
