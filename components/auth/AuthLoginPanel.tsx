"use client";

import { useEffect } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { reportInstallStepOnce } from "@/lib/ads-measurement/install-referral.client";
import { AuthLoginHeader, AuthLoginMethods, useLoginProviderReserveCount } from "@/components/auth/AuthLoginView";
import { useAuthLoginController } from "@/components/auth/useAuthLoginController";
import { patchHubPublicConfig, useHubPublicConfig } from "@/lib/hub/hub-public-config.client";

/**
 * 화면에 바로 놓는 로그인 카드 — 비로그인 내정보(`/mypage`).
 * 화면은 로그인 창·로그인 전체 화면과 같은 `AuthLoginView`, 처리부는 로그인 창과 같은 `useAuthLoginController`
 * (비회원 로그인 단일화 2026-12-01). 계정 충돌 안내는 항상 떠 있는 로그인 창(`AuthModal`) 쪽 호스트 1개만 띄운다(중복 창 방지).
 * D1 §4 — 내정보(비회원) 허브가 보관대에서 다시 보일 때 60초 안이면 로그인 방법을 다시 받지 않음 — 처리부 `revisitGate`
 * (재방문 규칙 훅은 처리부가 부른다).
 * 남은 위험 설계 판 2 §2-E-2 — 로그인 방법 칸은 공개 설정 묶음의 방법 수로 자리를 잡는다: 불러오는 중·불러오지 못함·받음이
 * 같은 높이이고, 첫 화면 자리(`MypageHubFirstFold`)도 같은 값으로 같은 높이다. 받은 목록은 묶음에 다시 써 다음 자리가 맞는다.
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
  const cfgLogin = useHubPublicConfig()?.login ?? null;
  const reservedProviderRows = useLoginProviderReserveCount(cfgLogin?.providers);
  /** 불러오는 중에는 아이디 로그인 줄도 묶음 값으로 — 첫 화면 자리와 같은 줄 수 */
  const passwordRowShown = login.providersLoading && cfgLogin ? cfgLogin.passwordEnabled : login.passwordEnabled;

  const loadedOk = !login.providersLoading && !login.providersLoadFailed;
  const loadedNames = loadedOk ? login.providers.map((p) => p.provider).join("|") : null;
  useEffect(() => {
    if (loadedNames == null) return;
    patchHubPublicConfig({
      login: { providers: loadedNames ? loadedNames.split("|") : [], passwordEnabled: login.passwordEnabled },
    });
  }, [loadedNames, login.passwordEnabled]);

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
        passwordEnabled={passwordRowShown}
        reservedProviderRows={reservedProviderRows}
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
