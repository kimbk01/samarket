"use client";

import { useEffect } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { reportInstallStepOnce } from "@/lib/ads-measurement/install-referral.client";
import { AuthLoginHeader, AuthLoginMethods } from "@/components/auth/AuthLoginView";
import { useAuthLoginController } from "@/components/auth/useAuthLoginController";

/**
 * 화면에 바로 놓는 로그인 카드 — 비로그인 내정보(`/mypage`).
 * 화면은 로그인 창·로그인 전체 화면과 같은 `AuthLoginView`, 처리부는 로그인 창과 같은 `useAuthLoginController`
 * (비회원 로그인 단일화 2026-12-01). 계정 충돌 안내는 항상 떠 있는 로그인 창(`AuthModal`) 쪽 호스트 1개만 띄운다(중복 창 방지).
 * D1 §4 — 내정보(비회원) 허브가 보관대에서 다시 보일 때 60초 안이면 로그인 방법을 다시 받지 않음 — 처리부 `revisitGate`
 * (재방문 규칙 훅은 처리부가 부른다).
 */
export function AuthLoginPanel({
  active,
  next,
  headingId,
  headingAs = "h2",
}: {
  active: boolean;
  next: string;
  headingId?: string;
  headingAs?: "h1" | "h2";
}) {
  const { t } = useI18n();
  const login = useAuthLoginController({ active, next, revisitGate: true });
  const formError = login.formError;

  useEffect(() => {
    if (active) void reportInstallStepOnce("login_prompt", "mypage_guest", { guestOnly: true });
  }, [active]);

  return (
    <div data-auth-login-surface="inline">
      <AuthLoginHeader
        passwordEnabled={login.passwordEnabled}
        onUnlock={login.openInternalLogin}
        headingId={headingId}
        headingAs={headingAs}
      />
      <AuthLoginMethods
        surface="overlay"
        providers={login.providers}
        providersLoading={login.providersLoading}
        providersLoadError={login.providersLoadFailed ? t("auth_sns_providers_load_failed") : null}
        passwordEnabled={login.passwordEnabled}
        showEmailLogin={login.showEmailLogin}
        idLoginPanelId={login.idLoginPanelId}
        onOpenInternalLogin={login.openInternalLogin}
        onSelectProvider={login.selectProvider}
        loading={login.loading}
        authBusy={login.authBusy}
        pendingOAuthProvider={login.pendingOAuthProvider}
        signingInOAuthProvider={login.visiblePendingOAuthProvider}
        oauthInlineStatus={login.oauthInlineStatus}
        notice={formError ? { tone: "error", text: formError } : null}
        formError={formError}
        passwordLogin={login.passwordLogin}
        onPasswordSubmit={login.passwordLogin.submit}
      />
    </div>
  );
}
