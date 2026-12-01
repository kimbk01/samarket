"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { usePasswordLogin } from "@/components/auth/usePasswordLogin";
import type { AuthProviderPublic, OAuthProvider } from "@/lib/auth/auth-providers";
import { fetchLoginMethods } from "@/lib/auth/fetch-login-methods.client";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { finishClientAuthLogin } from "@/lib/auth/finish-client-auth-login.client";
import { useOAuthLogin, type OAuthAuthSuccessInput } from "@/lib/auth/oauth/use-oauth-login";

/**
 * 앱 안 로그인 처리부 — 로그인 창(`AuthModal`, 앱 전체 1개·닫혀 있어도 마운트)과 내정보 로그인 카드(`AuthLoginPanel`) 공용.
 * 화면은 `AuthLoginView` 하나가 그린다 (비회원 로그인 단일화 2026-12-01).
 *
 * 처리 순서·완료 경로는 예전 `AuthModal` 그대로다 — OAuth 성공은 `finishClientAuthLogin` 1곳(Thin Handoff 필드 전달),
 * 아이디 로그인은 공용 `usePasswordLogin`. 이 훅은 반드시 **닫혀도 남는 곳**에서 부른다(로그인 창 내용은 닫히면 빠지므로
 * 앱 안 SNS 로그인 도중 창이 닫혀도 완료 처리가 끊기지 않게).
 */
export function useAuthLoginController({
  active,
  next,
  pendingToken,
  onCloseModal,
  revisitGate = false,
}: {
  /** false 로 바뀌면 입력·진행 상태 초기화 (창 닫힘) · true 일 때만 로그인 방법을 받는다 */
  active: boolean;
  next: string;
  pendingToken?: string;
  /** 로그인 창에서만 — 로그인 완료 시 창 닫기 */
  onCloseModal?: () => void;
  /** 내정보(비회원) 허브 — 보관대에서 다시 보일 때 60초 안이면 로그인 방법을 다시 받지 않음 (D1 §4) */
  revisitGate?: boolean;
}) {
  const router = useRouter();
  const [providers, setProviders] = useState<AuthProviderPublic[]>([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [passwordEnabled, setPasswordEnabled] = useState(true);
  const [showEmailLogin, setShowEmailLogin] = useState(false);
  const [providersLoadFailed, setProvidersLoadFailed] = useState(false);
  const idLoginPanelId = useId();

  const handleAuthSuccess = useCallback(
    async (input: OAuthAuthSuccessInput) => {
      await finishClientAuthLogin({
        redirectTo: input.redirectTo,
        pendingToken,
        next,
        needsTermsAgreement: input.needsTermsAgreement,
        consentComplete: input.consentComplete,
        signupComplete: input.signupComplete,
        // Slice 6-7: preserve Native Thin Handoff client-sync flag (do not drop).
        syncFromNativeExchangeCookies: input.syncFromNativeExchangeCookies === true,
        onCloseModal,
        router,
      });
    },
    [pendingToken, next, onCloseModal, router],
  );

  const {
    pendingOAuthProvider,
    authBusy,
    visiblePendingOAuthProvider,
    oauthInlineStatus,
    oauthError,
    startOAuthProvider,
    resetOAuthOnClose,
  } = useOAuthLogin({
    next,
    pendingToken,
    onModalClose: onCloseModal,
    onAuthSuccess: handleAuthSuccess,
  });

  /** P1-9: /login 과 동일한 아이디 로그인 핸들러 (약관 게이트 포함) */
  const passwordLogin = usePasswordLogin({
    next,
    router,
    pendingToken,
    onCloseModal,
  });
  const { error, loading, reset: resetPasswordLogin } = passwordLogin;

  useEffect(() => {
    if (active) return;
    setShowEmailLogin(false);
    resetPasswordLogin();
    resetOAuthOnClose();
  }, [active, resetOAuthOnClose, resetPasswordLogin]);

  const providersRevisitGate = useHubDataRevisitGate();

  useEffect(() => {
    if (!active) return;
    if (revisitGate && providersRevisitGate.isFresh("providers")) return;
    let cancelled = false;
    void (async () => {
      setProvidersLoading(true);
      const result = await fetchLoginMethods();
      if (cancelled) return;
      setProvidersLoadFailed(!result.providersOk);
      setProviders(result.providers);
      setPasswordEnabled(result.passwordEnabled);
      if (revisitGate && result.providersOk) providersRevisitGate.markLoaded("providers");
      setProvidersLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [active, revisitGate, providersRevisitGate]);

  const selectProvider = useCallback(
    (provider: OAuthProvider) => {
      void startOAuthProvider(provider);
    },
    [startOAuthProvider],
  );

  const openInternalLogin = useCallback(() => {
    setShowEmailLogin(true);
  }, []);

  return {
    providers,
    providersLoading,
    providersLoadFailed,
    passwordEnabled,
    showEmailLogin,
    openInternalLogin,
    idLoginPanelId,
    pendingOAuthProvider,
    authBusy,
    visiblePendingOAuthProvider,
    oauthInlineStatus,
    selectProvider,
    passwordLogin,
    loading,
    /** 아이디 로그인 오류 > OAuth 오류 */
    formError: error || oauthError || "",
  };
}

export type AuthLoginController = ReturnType<typeof useAuthLoginController>;
