"use client";

import type { FormEvent } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { LoginProviderButtons } from "@/components/auth/LoginProviderButtons";
import { OAuthInlineLoginHint } from "@/components/auth/OAuthInlineLoginHint";
import { PasswordLoginForm } from "@/components/auth/PasswordLoginForm";
import { AuthAccountStatusNoticeBlock, AuthLoginNotice, type AuthLoginNoticeState } from "@/components/auth/AuthLoginNotice";
import { DibayAuthLogoHiddenGate } from "@/components/auth/DibayAuthLogoHiddenGate";
import { AuthIdLoginEntry } from "@/components/auth/AuthIdLoginEntry";
import type { AuthProviderPublic, OAuthProvider } from "@/lib/auth/auth-providers";
import type { OAuthLoginButtonSurface } from "@/components/auth/OAuthLoginProviderVisuals";
import type { OAuthInlineStatus } from "@/lib/auth/oauth/use-oauth-login";

/**
 * 로그인 화면 — 단일 정의 (비회원 로그인 단일화, Owner 2026-12-01 「로그인이 동일하게 SSOT」).
 * 로그인 창(`AuthModal`) · 내정보 로그인 카드(`AuthLoginPanel`) · 로그인 전체 화면(`/login`) 세 틀이 이 부품만 담는다.
 * SNS 버튼(`LoginProviderButtons`)·아이디 로그인을 그리는 곳은 이 파일 하나다 (CI 시험으로 고정).
 */

/** 로고(4회 탭 = 아이디 로그인) · 「dibaY 시작하기」 · 이유 한 줄 · 「처음이면 자동으로 가입됩니다」 */
export function AuthLoginHeader({
  passwordEnabled,
  onUnlock,
  reasonText,
  headingId,
  headingAs: Heading = "h2",
}: {
  passwordEnabled: boolean;
  onUnlock: () => void;
  /** 왜 로그인해야 하는지 한 줄 — `guest-access-contract` 의 행동별 문구. 없으면 그리지 않는다 */
  reasonText?: string | null;
  headingId?: string;
  headingAs?: "h1" | "h2";
}) {
  const { t } = useI18n();
  return (
    <>
      <DibayAuthLogoHiddenGate size={56} enabled={passwordEnabled} onUnlock={onUnlock} />
      <Heading id={headingId} className="mt-3 text-center text-lg font-semibold text-sam-fg">
        {t("auth_login_title")}
      </Heading>
      {reasonText ? (
        <p className="mt-2 text-center sam-text-body font-semibold text-sam-fg" data-auth-login-reason="">
          {reasonText}
        </p>
      ) : null}
      <p className="mt-1 text-center sam-text-body-secondary text-sam-muted" data-testid="auth-login-auto-signup-hint">
        {t("auth_login_auto_signup_hint")}
      </p>
    </>
  );
}

export type AuthLoginMethodsProps = {
  surface: OAuthLoginButtonSurface;
  providers: AuthProviderPublic[];
  providersLoading: boolean;
  /** 로그인 방법을 못 받았을 때 문구 (없으면 null) */
  providersLoadError: string | null;
  passwordEnabled: boolean;
  showEmailLogin: boolean;
  idLoginPanelId: string;
  onOpenInternalLogin: () => void;
  onSelectProvider: (provider: OAuthProvider) => void;
  loading: boolean;
  authBusy: boolean;
  pendingOAuthProvider: OAuthProvider | null;
  signingInOAuthProvider: OAuthProvider | null;
  oauthInlineStatus: OAuthInlineStatus;
  /** 안내(info) · 오류(error) · 계정 상태(account) — 하나만 */
  notice: AuthLoginNoticeState | null;
  /** 아이디 로그인 폼 오류 */
  formError: string;
  passwordLogin: {
    identifier: string;
    password: string;
    statusText: string;
    setIdentifier: (value: string) => void;
    setPassword: (value: string) => void;
  };
  onPasswordSubmit: (event: FormEvent) => void | Promise<void>;
};

/** SNS 로그인 · 「아이디로 로그인」 · 진행 안내 · 오류 · 아이디 로그인 폼 */
export function AuthLoginMethods({
  surface,
  providers,
  providersLoading,
  providersLoadError,
  passwordEnabled,
  showEmailLogin,
  idLoginPanelId,
  onOpenInternalLogin,
  onSelectProvider,
  loading,
  authBusy,
  pendingOAuthProvider,
  signingInOAuthProvider,
  oauthInlineStatus,
  notice,
  formError,
  passwordLogin,
  onPasswordSubmit,
}: AuthLoginMethodsProps) {
  const { t } = useI18n();
  return (
    <>
      <div className="mt-5">
        <LoginProviderButtons
          surface={surface}
          providers={providers}
          disabled={loading}
          pendingOAuthProvider={pendingOAuthProvider}
          signingInOAuthProvider={signingInOAuthProvider}
          emptyText={
            providersLoadError
              ? undefined
              : providersLoading
                ? t("auth_sns_providers_loading")
                : t("auth_sns_providers_none")
          }
          onSelectProvider={onSelectProvider}
        />
        {passwordEnabled ? (
          <div className="mt-3">
            <AuthIdLoginEntry
              expanded={showEmailLogin}
              controlsId={idLoginPanelId}
              disabled={loading}
              onOpen={onOpenInternalLogin}
            />
          </div>
        ) : null}
        <OAuthInlineLoginHint status={oauthInlineStatus} className="mt-3" />
      </div>
      {providersLoadError && !providersLoading ? (
        <p className="mt-4 sam-text-body-secondary text-center text-sam-danger">{providersLoadError}</p>
      ) : null}
      {!passwordEnabled && providers.length === 0 && !providersLoadError && !providersLoading ? (
        <p className="mt-4 sam-text-body-secondary text-sam-warning">{t("auth_no_login_methods")}</p>
      ) : null}
      {notice?.tone === "account" && notice.accountStatus ? (
        <AuthAccountStatusNoticeBlock status={notice.accountStatus} text={notice.text} className="mt-4" />
      ) : null}
      {passwordEnabled && showEmailLogin ? (
        <div id={idLoginPanelId} className="mt-4" data-auth-surface="internal" data-testid="auth-internal-login-panel">
          <p className="sam-text-body-secondary text-center text-sam-muted">{t("auth_login_internal_hint")}</p>
          {notice && notice.tone === "info" ? <AuthLoginNotice notice={notice} className="mt-2" /> : null}
          <PasswordLoginForm
            surface={surface}
            autoFocusIdentifier
            identifier={passwordLogin.identifier}
            password={passwordLogin.password}
            error={formError}
            loading={loading}
            loadingText={passwordLogin.statusText}
            disabled={loading || authBusy}
            className="mt-2 space-y-4"
            onIdentifierChange={passwordLogin.setIdentifier}
            onPasswordChange={passwordLogin.setPassword}
            onSubmit={onPasswordSubmit}
          />
        </div>
      ) : notice && notice.tone !== "account" ? (
        <AuthLoginNotice notice={notice} className="mt-4 text-center" />
      ) : null}
    </>
  );
}
