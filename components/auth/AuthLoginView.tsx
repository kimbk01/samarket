"use client";

import { useMemo, type FormEvent } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { LoginProviderButtons, LoginProviderButtonSlots } from "@/components/auth/LoginProviderButtons";
import { usePlatformFilteredLoginProviders } from "@/components/auth/login-provider-platform-filter";
import { OAuthInlineLoginHint } from "@/components/auth/OAuthInlineLoginHint";
import { PasswordLoginForm } from "@/components/auth/PasswordLoginForm";
import { AuthAccountStatusNoticeBlock, AuthLoginNotice, type AuthLoginNoticeState } from "@/components/auth/AuthLoginNotice";
import { DibayAuthLogoHiddenGate } from "@/components/auth/DibayAuthLogoHiddenGate";
import { AuthIdLoginEntry } from "@/components/auth/AuthIdLoginEntry";
import { normalizeOAuthProvider, type AuthProviderPublic, type OAuthProvider } from "@/lib/auth/auth-providers";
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

/** 버튼으로 그리는 공급자(`login-provider-platform-filter` 와 같은 집합) — 기기 확인 전 자리 수 계산용 */
const BUTTON_PROVIDERS = new Set<OAuthProvider>(["google", "kakao", "apple"]);
const noop = () => {};

/**
 * 로그인 방법 칸 자리 — 공개 설정 묶음의 공급자 이름(`useHubPublicConfig().login.providers`)을 실제 버튼과 같은
 * 기기 필터에 통과시킨 공급자 목록(버튼 순서 · 칸 테두리도 공급자별로 실제와 같게) (남은 위험 설계 판 2 §2-E-2).
 * 이름 목록을 모르면 null(자리 모름).
 */
export function useLoginProviderReserve(names: readonly string[] | null | undefined): readonly OAuthProvider[] | null {
  const key = names ? names.join("|") : "";
  const rows = useMemo(
    () =>
      key
        .split("|")
        .map((n) => normalizeOAuthProvider(n))
        .filter((p): p is OAuthProvider => p != null)
        .map((provider) => ({ provider }) as AuthProviderPublic),
    [key],
  );
  const filtered = usePlatformFilteredLoginProviders(rows);
  const known = names != null;
  return useMemo(
    () =>
      known
        ? (filtered.ready ? filtered.providers : rows.filter((r) => BUTTON_PROVIDERS.has(r.provider))).map((r) => r.provider)
        : null,
    [known, filtered.ready, filtered.providers, rows],
  );
}

/**
 * 로그인 방법 칸 수를 모를 때(공개 설정 묶음 없음) 내정보 카드의 한 줄 안내 칸 — 불러오는 중·불러오지 못함이 같은 높이(52px)·같은 자리.
 * 예전에는 불러오는 중 안내는 버튼 자리, 실패 문구는 아이디 로그인 아래에 따로 붙어 4px 밀렸다(재감사 측정 375·640 MY).
 */
function LoginMethodsMessageSlot({ message, tone }: { message: string | null; tone: "muted" | "danger" }) {
  return (
    <div
      className="flex h-[52px] items-center justify-center overflow-hidden"
      aria-busy={tone === "muted" ? "true" : undefined}
      data-auth-login-methods-message=""
    >
      {message ? (
        <p
          className={`line-clamp-2 sam-text-body-secondary text-center ${tone === "danger" ? "text-sam-danger" : "text-sam-muted"}`}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}

/**
 * 로그인 방법 칸 대기 그림 — 실제 `AuthLoginMethods` 의 「불러오는 중」 상태와 같은 칸·같은 높이.
 * 내정보 첫 화면 자리(`MypageHubFirstFold`)가 쓴다. `reservedProviderRows` 를 모르면(0·null) 실제 카드도 같은 한 줄 안내다.
 */
export function AuthLoginMethodsPending({
  surface,
  reservedProviderRows,
  passwordEnabled,
}: {
  surface: OAuthLoginButtonSurface;
  reservedProviderRows: readonly OAuthProvider[] | null;
  passwordEnabled: boolean;
}) {
  const { t } = useI18n();
  const reserve = reservedProviderRows != null && reservedProviderRows.length > 0 ? reservedProviderRows : null;
  return (
    <div className="mt-5" data-auth-login-methods-pending="">
      {reserve ? (
        <LoginProviderButtonSlots providers={reserve} surface={surface} message={t("auth_sns_providers_loading")} />
      ) : (
        <LoginMethodsMessageSlot message={t("auth_sns_providers_loading")} tone="muted" />
      )}
      {passwordEnabled ? (
        <div className="pointer-events-none mt-3" aria-hidden>
          <AuthIdLoginEntry expanded={false} controlsId="" onOpen={noop} />
        </div>
      ) : null}
    </div>
  );
}

export type AuthLoginMethodsProps = {
  surface: OAuthLoginButtonSurface;
  providers: AuthProviderPublic[];
  providersLoading: boolean;
  /** 로그인 방법을 못 받았을 때 문구 (없으면 null) */
  providersLoadError: string | null;
  passwordEnabled: boolean;
  /**
   * 로그인 방법 칸 자리 수(알면) — 불러오는 중·불러오지 못함 상태도 이 수의 버튼 칸 높이를 잡는다(안내는 칸 위 가운데).
   * 내정보 로그인 카드만 넘긴다. 다른 로그인 화면(로그인 창·전체 화면)은 넘기지 않아 예전 그대로다.
   */
  reservedProviderRows?: readonly OAuthProvider[] | null;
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
  reservedProviderRows,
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
  const reserve = reservedProviderRows != null && reservedProviderRows.length > 0 ? reservedProviderRows : null;
  /** 자리 수를 알고 아직 버튼을 못 그리는 상태 — 불러오는 중·불러오지 못함 모두 같은 칸 높이 */
  const slotState = reserve != null && (providersLoading || Boolean(providersLoadError));
  /** 내정보 카드(자리 수 값을 넘김)인데 자리 수를 모름 — 불러오는 중·불러오지 못함을 같은 한 줄 칸에 */
  const messageSlotState =
    reservedProviderRows !== undefined && reserve == null && (providersLoading || Boolean(providersLoadError));
  const messageInSlot = slotState || messageSlotState;
  return (
    <>
      <div className="mt-5">
        {slotState && reserve != null ? (
          <LoginProviderButtonSlots
            providers={reserve}
            surface={surface}
            message={providersLoading ? t("auth_sns_providers_loading") : providersLoadError}
            tone={providersLoading ? "muted" : "danger"}
          />
        ) : messageSlotState ? (
          <LoginMethodsMessageSlot
            message={providersLoading ? t("auth_sns_providers_loading") : providersLoadError}
            tone={providersLoading ? "muted" : "danger"}
          />
        ) : (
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
            reservedRows={reserve}
            onSelectProvider={onSelectProvider}
          />
        )}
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
      {providersLoadError && !providersLoading && !messageInSlot ? (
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
