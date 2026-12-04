"use client";

import type { Profile } from "@/lib/types/profile";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { resolveClientProfileFromSession } from "@/lib/auth/resolve-client-profile-session";
import { isClientSignupComplete } from "@/lib/auth/client-signup-gate";
import { ensureCallCanUseMedia } from "@/lib/community-messenger/call-media-permission-preflight";
import { sanitizeLoginNextPath } from "@/lib/auth/auth-route-classification";
import { POST_LOGIN_PATH } from "@/lib/auth/post-login-path";
import { toProfileActionType } from "@/lib/profile/profile-requirements";
import { requireProfileCompletionClient } from "@/lib/profile/require-profile-completion.client";
import { getSessionPhase, ensureSessionHealthy } from "@/lib/auth/dibay-session-manager";
import { isRecoveringPhase } from "@/lib/auth/dibay-session-policy";
import type { GuestActionType } from "@/lib/auth/guest-access-contract";
import { reportInstallStepOnce } from "@/lib/ads-measurement/install-referral.client";

/** 행동 종류 — 단일 정의 `guest-access-contract.ts` (이유 문구와 함께만 추가) */
export type RequireAuthActionType = GuestActionType;

export type RequireAuthActionOptions = {
  next?: string;
  /** @deprecated profile-requirements 매트릭스 사용 */
  requirePhone?: boolean;
  /** @deprecated profile-requirements 매트릭스 사용 */
  requireAddress?: boolean;
};

export type LoginRequiredDetail = {
  actionType: RequireAuthActionType;
  next?: string;
  token?: string;
  /** 아이디 로그인 칸을 펼친 채 연다 — 계정 충돌 창 「아이디로 로그인」(로그인 창이 닫혀 있을 때) */
  openIdLogin?: boolean;
};

export const DIBAY_LOGIN_REQUIRED_EVENT = "dibay:login-required" as const;
export const DIBAY_LOGIN_REQUIRED_DISMISS_EVENT = "dibay:login-required-dismiss" as const;

type PendingAction = () => void | Promise<void>;

const pendingActions = new Map<string, PendingAction>();

/** OAuth handoff 직후 시트 재오픈 — openLoginRequiredSheet 시 저장 */
let lastLoginRequiredDetail: LoginRequiredDetail | null = null;

export function clearStoredLoginRequiredDetail(): void {
  lastLoginRequiredDetail = null;
}

export function getStoredLoginRequiredDetailForTests(): LoginRequiredDetail | null {
  return lastLoginRequiredDetail;
}

export function clearPendingAuthActions(): void {
  pendingActions.clear();
}

function buildConsentHrefForAction(next?: string): string {
  const target = next?.trim() || currentHrefFallback();
  return `/auth/onboarding/terms?next=${encodeURIComponent(target)}`;
}

function currentHrefFallback(): string {
  if (typeof window === "undefined") return POST_LOGIN_PATH;
  const href = `${window.location.pathname}${window.location.search}`;
  return sanitizeLoginNextPath(href) ?? POST_LOGIN_PATH;
}

function createPendingToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `auth-action-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function dispatchLoginRequired(detail: LoginRequiredDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<LoginRequiredDetail>(DIBAY_LOGIN_REQUIRED_EVENT, { detail }));
}

export function openLoginRequiredSheet(detail: LoginRequiredDetail): void {
  const next = detail.next?.trim()
    ? sanitizeLoginNextPath(detail.next) ?? undefined
    : undefined;
  const normalized = { ...detail, next };
  lastLoginRequiredDetail = normalized;
  dispatchLoginRequired(normalized);
  // 설치 단계 측정 — 로그인 창이 왜 떴는지(설계 install-funnel-measurement-design-2026-12-04 M3)
  void reportInstallStepOnce("login_prompt", detail.actionType, { guestOnly: true });
}

/**
 * 화면 자체가 비회원 기준으로 그려진 곳(서버가 정한 초대·비공개 글 안내, 모임 상세 캐시, 401 로 정한 「로그인」 안내)의 로그인 버튼 —
 * 로그인 창으로 로그인한 뒤 **같은 주소를 새로 연다**(예전 「/login 갔다 돌아오기」와 같은 결과: 회원 기준으로 다시 그림).
 * 회원 상태를 구독하는 화면(홈·배달·telRING·알림)은 저절로 바뀌므로 `requireAuthAction` 그대로 쓴다.
 */
export function requireLoginAndReload(actionType: RequireAuthActionType, next?: string): Promise<boolean> {
  const target =
    next?.trim() || (typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/");
  return requireAuthAction(
    actionType,
    () => {
      if (typeof window !== "undefined") window.location.replace(target);
    },
    { next: target },
  );
}

/**
 * 서버가 「로그인 안 됨」(401)이라고 답했거나 비회원 확정 상태에서 받은 푸시처럼, 클라이언트 프로필 판정 없이 바로
 * 로그인 창을 열어야 할 때 — 앱 안 입구는 `requireAuthAction` 이고, 이것은 그 예외(서버 판정 우선)다.
 * 화면 코드는 `openLoginRequiredSheet` 를 직접 부르지 않고 이 함수를 쓴다 (CI 계약).
 */
export function promptLoginAfterUnauthorized(
  actionType: RequireAuthActionType,
  next?: string,
  opts: { reloadAfterLogin?: boolean } = {},
): void {
  if (!opts.reloadAfterLogin) {
    openLoginRequiredSheet({ actionType, next });
    return;
  }
  /**
   * 401 로 「로그인」 안내를 그린 화면(주문·매장 주문·문의·선물권) — 기기에 옛 프로필 캐시가 남아 있어도 로그인 창을 연다
   * (클라이언트 판정을 거치지 않음). 로그인 뒤 같은 주소를 새로 연다 — 가입 단계가 남았으면 서버(proxy)가 단계 화면으로 보낸다.
   */
  const target =
    next?.trim() || (typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/");
  const token = createPendingToken();
  pendingActions.set(token, () => {
    if (typeof window !== "undefined") window.location.replace(target);
  });
  openLoginRequiredSheet({ actionType, next: target, token });
}

export function dismissLoginRequiredSheet(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DIBAY_LOGIN_REQUIRED_DISMISS_EVENT));
}

/** OAuth 실패 시 직전 로그인 시트 복원 (actionType·token·next 유지) */
export function reopenLoginRequiredSheet(): void {
  if (!lastLoginRequiredDetail) return;
  dispatchLoginRequired(lastLoginRequiredDetail);
}

export async function consumePendingAuthAction(token: string | null | undefined): Promise<boolean> {
  const normalized = String(token ?? "").trim();
  if (!normalized) return false;
  const action = pendingActions.get(normalized);
  if (!action) return false;
  pendingActions.delete(normalized);
  await action();
  return true;
}

/** 모달 취소·나중에 — pending action 폐기 (재실행 없음) */
export function dismissPendingAuthAction(token?: string | null): void {
  const normalized = String(token ?? "").trim();
  if (!normalized) return;
  pendingActions.delete(normalized);
}

async function resolveClientProfile(): Promise<Profile | null> {
  const cached = getCurrentUser();
  if (cached?.id) return cached;
  return resolveClientProfileFromSession("requireAuthAction");
}

async function ensureDevicePermissions(actionType: RequireAuthActionType): Promise<boolean> {
  if (actionType === "voice_call") {
    return (await ensureCallCanUseMedia("voice")).ok;
  }
  if (actionType === "video_call") {
    return (await ensureCallCanUseMedia("video")).ok;
  }
  return true;
}

/**
 * P5 검토 2 (2026-11-18) — 하단 메신저 탭이 로그인 확인 중(loading·recovering)에 문지기 없이 먼저 이동한 경우,
 * 확인이 끝난 뒤 `requireAuthAction` 과 **같은 회원 게이트**(가입 동의 → 프로필 완성)를 실행한다. 이동은 다시 하지 않는다.
 * 비회원·확인 실패는 화면 게이트(CommunityMessengerGuestGate → GuestLoginRequiredPanel)가 맡으므로 로그인 시트를 띄우지 않는다.
 */
export async function enforceAuthGatesAfterDeferredNavigation(
  actionType: RequireAuthActionType,
  options: { next?: string } = {},
): Promise<void> {
  const next = options.next?.trim() || currentHrefFallback();
  const health = await ensureSessionHealthy(`deferredGate:${actionType}`);
  if (!health.ok) {
    console.info("[requireAuthAction] deferred_gate_skip", { actionType, reason: "not_authenticated", phase: health.phase });
    return;
  }
  const profile = await resolveClientProfile();
  if (!profile?.id) return;
  if (!isClientSignupComplete(profile)) {
    console.info("[requireAuthAction] denied", { actionType, reason: "consent", deferred: true });
    if (typeof window !== "undefined") window.location.assign(buildConsentHrefForAction(next));
    return;
  }
  const profileActionType = toProfileActionType(actionType);
  if (!profileActionType) return;
  const ok = await requireProfileCompletionClient(profile, profileActionType, { next });
  if (!ok) console.info("[requireAuthAction] denied", { actionType, reason: "profile", deferred: true });
}

export async function requireAuthAction(
  actionType: RequireAuthActionType,
  nextAction: PendingAction,
  options: RequireAuthActionOptions = {},
): Promise<boolean> {
  const next = options.next?.trim() || currentHrefFallback();
  let profile = await resolveClientProfile();
  if (!profile?.id) {
    const phase = getSessionPhase();
    // loading / recovering ≠ guest — resolve health before opening login UI.
    if (isRecoveringPhase(phase) || phase === "loading") {
      const health = await ensureSessionHealthy(`requireAuthAction:${actionType}`);
      if (health.ok) {
        profile = await resolveClientProfile();
      } else if (isRecoveringPhase(health.phase)) {
        console.info("[requireAuthAction] auth_resolution_hold", {
          actionType,
          phase: health.phase,
        });
        console.info("[requireAuthAction] denied", { actionType, reason: "auth_resolution_hold" });
        return false;
      }
    }
  }
  if (!profile?.id) {
    const token = createPendingToken();
    pendingActions.set(token, async () => {
      await requireAuthAction(actionType, nextAction, options);
    });
    openLoginRequiredSheet({ actionType, next, token });
    console.info("[requireAuthAction] denied", { actionType, reason: "login_sheet" });
    return false;
  }

  if (!isClientSignupComplete(profile)) {
    console.info("[requireAuthAction] denied", { actionType, reason: "consent" });
    if (typeof window !== "undefined") {
      window.location.assign(buildConsentHrefForAction(next));
    }
    return false;
  }

  const profileActionType = toProfileActionType(actionType);
  if (profileActionType) {
    const token = createPendingToken();
    pendingActions.set(token, async () => {
      await requireAuthAction(actionType, nextAction, options);
    });
    const ok = await requireProfileCompletionClient(profile, profileActionType, { next, token });
    if (!ok) {
      console.info("[requireAuthAction] denied", { actionType, reason: "profile" });
      return false;
    }
    pendingActions.delete(token);
  }

  if (!(await ensureDevicePermissions(actionType))) return false;

  await nextAction();
  return true;
}
