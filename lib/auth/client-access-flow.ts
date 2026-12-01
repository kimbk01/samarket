"use client";

import { POST_LOGIN_PATH } from "@/lib/auth/post-login-path";
import { buildLoginPath } from "@/lib/auth/safe-next-path";
import type { Profile } from "@/lib/types/profile";
import { isPhoneVerificationRequiredError } from "@/lib/auth/phone-verification-required-detect";
import { isClientSignupComplete, profileToDibaySignupInput } from "@/lib/auth/client-signup-gate";
import { deriveDibaySignupStatus, resolveDibaySignupRoute } from "@/lib/auth/dibay-signup-status";
import { getClientRequiredConsentVersions } from "@/lib/legal/client-required-consent";
import { getMyProfile } from "@/lib/profile/getMyProfile";
import { setSupabaseProfileCache } from "@/lib/auth/supabase-profile-cache";
import { profileRowToClientProfile } from "@/lib/auth/profile-row-to-client-profile";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { openPhoneVerificationRequiredSheet } from "@/lib/auth/phone-verification-required-client";
import { openLoginRequiredSheet } from "@/lib/auth/require-auth-action";
import { isAccountDependentPath, sanitizeLoginNextPath } from "@/lib/auth/auth-route-classification";
import { registrationGuidanceMessage } from "@/lib/auth/registration-guidance-fetch-gate.client";

type RouterLike = {
  push: (href: string) => void;
  replace?: (href: string) => void;
};

function currentHrefFallback(): string {
  if (typeof window === "undefined") return POST_LOGIN_PATH;
  const href = `${window.location.pathname}${window.location.search}`;
  if (isAccountDependentPath(window.location.pathname)) {
    return POST_LOGIN_PATH;
  }
  return sanitizeLoginNextPath(href) ?? POST_LOGIN_PATH;
}

/**
 * 클라이언트에서 로그인 페이지로 보낼 때.
 * `next` 는 `sanitizeNextPath` 검증 후 안전한 내부 경로일 때만 부착된다.
 */
export function buildLoginHref(next?: string): string {
  return buildLoginPath(next);
}

export function buildPhoneVerificationHref(next?: string): string {
  const target = next?.trim() || currentHrefFallback();
  return `/mypage/required/phone?returnTo=${encodeURIComponent(target)}`;
}

export function buildConsentHref(next?: string): string {
  const target = next?.trim() || currentHrefFallback();
  return `/auth/onboarding/terms?next=${encodeURIComponent(target)}`;
}

export function buildDibayIdHref(next?: string): string {
  const target = next?.trim() || currentHrefFallback();
  return `/mypage/required/dibay-id?returnTo=${encodeURIComponent(target)}`;
}

export function buildAddressEditHref(next?: string): string {
  const target = next?.trim() || currentHrefFallback();
  return `/mypage/addresses?returnTo=${encodeURIComponent(target)}`;
}

export function buildProfileSetupHrefForNext(next?: string): string {
  const target = next?.trim() || currentHrefFallback();
  return `/mypage?returnTo=${encodeURIComponent(target)}`;
}

export function resolveClientSignupGateHref(
  user: Profile,
  next?: string
): string {
  const status = deriveDibaySignupStatus(profileToDibaySignupInput(user), {
    hasSession: true,
    requiredConsent: getClientRequiredConsentVersions(),
  });
  return resolveDibaySignupRoute(status, next?.trim() || currentHrefFallback());
}

/** 한국어 문장(옛 응답) + 오류 코드 `unauthorized`·`login_required`(재감사 2026-11-27 코드 응답) 모두 인식 */
export function isLoginRequiredError(error: string | null | undefined): boolean {
  const msg = String(error ?? "").toLowerCase();
  return msg.includes("로그인이 필요") || msg.includes("unauthorized") || msg.trim() === "login_required";
}

export { isPhoneVerificationRequiredError };

/** API 403 `signup_incomplete` (약관·개인정보 동의 미완) — code 또는 서버 안내 문구. */
export function isSignupIncompleteError(error: string | null | undefined): boolean {
  const msg = String(error ?? "").trim();
  if (!msg) return false;
  return (
    msg.toLowerCase().includes("signup_incomplete") ||
    msg.includes("처리방침 동의 후 이용") ||
    msg.includes("연령 확인(만 14세 이상) 후 이용")
  );
}

/**
 * F4 (2026-11-27) — 서버의 약관·개인정보 동의 미완 거절: 403 `signup_incomplete` + `step` 없음.
 * (`step` 이 phone·address 면 가입 진행 중 거절 — 「가입 이어하기」 창이 따로 처리한다.)
 * 전화 OTP·새 주소 등록 화면은 이때 오류 문구 대신 `redirectForBlockedAction` 으로 동의 화면에 보낸다.
 */
export function isConsentRequiredApiRejection(
  status: number,
  json: { code?: unknown; step?: unknown } | null | undefined,
): boolean {
  return status === 403 && json?.code === "signup_incomplete" && (json.step == null || json.step === "");
}

export function redirectForBlockedAction(
  router: RouterLike,
  error: string | null | undefined,
  next?: string
): boolean {
  const returnNext = next?.trim() || currentHrefFallback();
  /**
   * 가입 진행 중(전화·주소) 거절(요청 단계 장치가 문장을 바꾼 응답)은 이미 「가입 이어하기」 창이 열렸다 — 화면을 옮기지 않는다
   * (보던 화면·쓰던 글 유지, 설계 2026-11-21 §5-3 ②). 동의 미완은 아래 그대로 동의 화면.
   */
  if (String(error ?? "").trim() === registrationGuidanceMessage()) {
    return true;
  }
  if (isLoginRequiredError(error)) {
    /** 사용 중 로그인이 풀림 — 화면과 무관한 공통 문구 (예전: 어느 화면이든 「메신저」 문구, 2026-12-01 정정) */
    openLoginRequiredSheet({ actionType: "session_expired", next: returnNext });
    return true;
  }
  /** P2-1 (SG-09): 동의 미완 403 은 전화 인증보다 먼저 — 동의 화면으로 복구한다. */
  if (isSignupIncompleteError(error)) {
    const href = buildConsentHref(returnNext);
    if (typeof router.replace === "function") {
      router.replace(href);
    } else {
      router.push(href);
    }
    return true;
  }
  if (isPhoneVerificationRequiredError(error)) {
    openPhoneVerificationRequiredSheet({ next: returnNext });
    return true;
  }
  return false;
}

/**
 * 로그인 + 약관 동의만 확인. @id·프로필·전화·주소는 requireAuthAction / requireProfileCompletion.
 */
export function ensureClientAccessOrRedirect(
  router: RouterLike,
  user: Profile | null | undefined,
  next?: string
): boolean {
  if (!user?.id) {
    /** 호출처 = 거래 글쓰기·수정 화면 — 「프로필 수정」 문구가 아니라 글 등록 문구 (2026-12-01 정정) */
    openLoginRequiredSheet({ actionType: "trade_create_item", next: next?.trim() || currentHrefFallback() });
    return false;
  }
  if (!isClientSignupComplete(user)) {
    const href = resolveClientSignupGateHref(user, next);
    if (typeof router.replace === "function") {
      router.replace(href);
    } else {
      router.push(href);
    }
    return false;
  }
  return true;
}

/**
 * 프로필 캐시가 비어 있어도 쿠키 세션이 살아 있으면 `/api/me/profile` 로 복구한 뒤 게이트를 통과시킨다.
 */
export async function ensureClientAccessOrRedirectAsync(
  router: RouterLike,
  next?: string
): Promise<boolean> {
  let user = getCurrentUser();
  if (!user?.id && typeof window !== "undefined") {
    try {
      const row = await getMyProfile();
      if (row?.id) {
        user = profileRowToClientProfile(row);
        setSupabaseProfileCache(user);
      }
    } catch {
      /* 세션 없음·네트워크 */
    }
  }
  return ensureClientAccessOrRedirect(router, user, next);
}
