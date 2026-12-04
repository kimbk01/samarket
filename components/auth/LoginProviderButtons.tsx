"use client";

import { DibaySpinner } from "@/components/ui/DibaySpinner";
import { useCallback, useMemo, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AuthProviderPublic, OAuthProvider } from "@/lib/auth/auth-providers";
import { sortAuthProviders } from "@/lib/auth/auth-providers";
import {
  getOAuthLoginContinueLabelKey,
  getOAuthLoginPrimaryButtonBase,
  getOAuthLoginPrimaryStyle,
  OAUTH_LOGIN_SECONDARY_CIRCLE_BASE,
  OAuthLoginProviderIcon,
  type OAuthLoginButtonSurface,
} from "@/components/auth/OAuthLoginProviderVisuals";
import { usePlatformFilteredLoginProviders } from "@/components/auth/login-provider-platform-filter";

/**
 * 로그인 방법 칸 자리 — 실제 SNS 버튼 목록(`providers`, 버튼과 같은 순서)과 같은 칸·같은 높이(같은 버튼 틀 · 아이콘 24 · 15px 글자 줄).
 * 테두리는 실제 버튼처럼 Google 칸에만 둔다(Kakao·Apple 은 테두리 없음 — 재감사 2회차: 칸마다 테두리를 두면 2px 씩 높았다).
 * (남은 위험 설계 판 2 §2-E-2: 목록이 늦게 오거나 못 받아도 같은 칸 수의 높이를 잡는다).
 * `message` = 자리 위 가운데 안내(불러오는 중·불러오지 못함). 누를 수 없다.
 */
export function LoginProviderButtonSlots({
  providers,
  surface = "page",
  message = null,
  tone = "muted",
}: {
  providers: readonly OAuthProvider[];
  surface?: OAuthLoginButtonSurface;
  message?: ReactNode;
  tone?: "muted" | "danger";
}) {
  const rows = providers.slice(0, 6);
  const n = rows.length;
  return (
    <div className="relative space-y-3" aria-busy="true" data-auth-customer-surface="social-primary" data-auth-login-provider-slots={n}>
      <div className="space-y-2.5" aria-hidden>
        {rows.map((p, i) => (
          <div
            key={`${p}-${i}`}
            className={`${getOAuthLoginPrimaryButtonBase(surface)} ${p === "google" ? "border border-sam-border-soft " : ""}bg-sam-surface-muted`}
          >
            <span className="h-6 w-6 shrink-0" />
            <span className="flex-1 text-center text-[15px] font-semibold">{"\u00a0"}</span>
            <span className="h-6 w-6 shrink-0" />
          </div>
        ))}
      </div>
      {message ? (
        <p
          className={`absolute inset-x-0 top-0 flex h-[52px] items-center justify-center px-4 text-center sam-text-body-secondary ${
            tone === "danger" ? "text-sam-danger" : "text-sam-muted"
          }`}
          role={tone === "danger" ? "alert" : undefined}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}

type Props = {
  providers: AuthProviderPublic[];
  /** page = 화면 카드(rounded-ui-rect) / overlay = 시트·다이얼로그(--overlay-radius-md). 기본 page. */
  surface?: OAuthLoginButtonSurface;
  disabled?: boolean;
  /**
   * Auth mutex — any non-null value blocks additional OAuth starts.
   * Visual spinner uses `signingInOAuthProvider` (may be null while mutex is held).
   */
  pendingOAuthProvider?: OAuthProvider | null;
  /**
   * Provider currently shown as spinner / "로그인 중…".
   * When null while `pendingOAuthProvider` is set, CTA appearance stays stable (native Kakao D1).
   * Defaults to `pendingOAuthProvider` for backward compatibility.
   */
  signingInOAuthProvider?: OAuthProvider | null;
  emptyText?: string;
  /**
   * 기기 확인(Capacitor bridge) 전 자리 칸 수 — 있으면 52px 빈 칸 대신 그 수의 버튼 칸 높이를 잡는다
   * (내정보 로그인 카드만 · 다른 로그인 화면은 넘기지 않아 예전 그대로).
   */
  reservedRows?: readonly OAuthProvider[] | null;
  showEmailEntry?: boolean;
  onEmailLoginClick?: () => void;
  onSelectProvider: (provider: OAuthProvider) => void;
};

const OAUTH_LOGIN_PRIMARY_PROVIDERS = new Set<OAuthProvider>(["kakao", "naver", "apple", "google"]);

function isPrimaryProvider(provider: OAuthProvider): boolean {
  return OAUTH_LOGIN_PRIMARY_PROVIDERS.has(provider);
}

function splitLoginProviders(providers: AuthProviderPublic[]) {
  const sorted = sortAuthProviders(providers);
  const primary: AuthProviderPublic[] = [];
  const secondary: AuthProviderPublic[] = [];

  for (const row of sorted) {
    if (isPrimaryProvider(row.provider)) {
      primary.push(row);
    } else {
      secondary.push(row);
    }
  }

  return { primary, secondary };
}

function OAuthRedirectSpinner({ className = "" }: { className?: string }) {
  return <DibaySpinner size="sm" tone="current" decorative className={className} />;
}

function PrimaryProviderButton({
  provider,
  surface,
  disabled,
  showRedirecting,
  redirectingLabel,
  label,
  onSelectProvider,
}: {
  provider: OAuthProvider;
  surface: OAuthLoginButtonSurface;
  disabled: boolean;
  showRedirecting: boolean;
  redirectingLabel: string;
  label: string;
  onSelectProvider: (provider: OAuthProvider) => void;
}) {
  const style = getOAuthLoginPrimaryStyle(provider);
  const buttonClassName = style?.buttonClassName ?? "border border-sam-border bg-sam-surface";
  const labelClassName = style?.labelClassName ?? "text-sam-fg";

  const handleClick = useCallback(() => {
    if (disabled) return;
    onSelectProvider(provider);
  }, [disabled, onSelectProvider, provider]);

  return (
    <button
      type="button"
      data-provider={provider}
      disabled={disabled}
      aria-busy={showRedirecting}
      onClick={handleClick}
      className={`${getOAuthLoginPrimaryButtonBase(surface)} ${buttonClassName}`}
    >
      {showRedirecting ? (
        <OAuthRedirectSpinner className={labelClassName} />
      ) : (
        <OAuthLoginProviderIcon provider={provider} size="primary" />
      )}
      <span className={`flex-1 text-center text-[15px] font-semibold ${labelClassName}`}>
        {showRedirecting ? redirectingLabel : label}
      </span>
      <span className="h-6 w-6 shrink-0" aria-hidden />
    </button>
  );
}

export function LoginProviderButtons({
  providers,
  surface = "page",
  disabled = false,
  pendingOAuthProvider = null,
  signingInOAuthProvider,
  emptyText,
  reservedRows = null,
  showEmailEntry = false,
  onEmailLoginClick,
  onSelectProvider,
}: Props) {
  const { t } = useI18n();
  /**
   * P1-14: Capacitor bridge 준비 후 플랫폼 필터 (native_blocked 숨김 · iOS Apple 보장 · Naver 미노출).
   * 준비 전에는 소셜 버튼을 그리지 않는다 — 나타났다 사라지는 깜빡임 방지.
   */
  const { ready: platformReady, providers: visibleProviders } = usePlatformFilteredLoginProviders(providers);

  const { primary, secondary } = useMemo(
    () => splitLoginProviders(visibleProviders),
    [visibleProviders],
  );

  const handleProviderClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (pendingOAuthProvider) return;
      const raw = e.currentTarget.dataset.provider?.trim() ?? "";
      if (raw === "google" || raw === "kakao" || raw === "naver" || raw === "apple") {
        onSelectProvider(raw);
      }
    },
    [onSelectProvider, pendingOAuthProvider],
  );

  const showSecondaryOAuth = secondary.length > 0;
  const showOtherAccountDivider = primary.length > 0 && showSecondaryOAuth;
  const showInternalDivider = showEmailEntry && (primary.length > 0 || showSecondaryOAuth);
  const redirectingLabel = t("auth_oauth_signing_in_label");
  const oauthInFlight = pendingOAuthProvider != null;
  const presentationProvider =
    signingInOAuthProvider === undefined ? pendingOAuthProvider : signingInOAuthProvider;
  /** Mutex without spinner/disabled opacity — keep login surface visually stable. */
  const softLockOnly = oauthInFlight && presentationProvider == null;
  const disableForPending = oauthInFlight && !softLockOnly;
  const internalEntryLabel = t("auth_login_internal_entry");

  if (!platformReady) {
    if (reservedRows != null && reservedRows.length > 0) {
      return <LoginProviderButtonSlots providers={reservedRows} surface={surface} message={emptyText ?? null} />;
    }
    return (
      <div className="min-h-[52px]" aria-busy="true" data-auth-customer-surface="social-primary">
        {emptyText ? <p className="sam-text-body-secondary text-sam-muted">{emptyText}</p> : null}
      </div>
    );
  }

  if (visibleProviders.length === 0 && !showEmailEntry) {
    return emptyText ? <p className="sam-text-body-secondary text-sam-muted">{emptyText}</p> : null;
  }

  return (
    <div className="space-y-3" data-auth-customer-surface="social-primary">
      {primary.length > 0 ? (
        <div className="space-y-2.5">
          {primary.map((row) => {
            const isSigningIn = presentationProvider === row.provider;
            return (
              <PrimaryProviderButton
                key={row.provider}
                provider={row.provider}
                surface={surface}
                disabled={disabled || disableForPending}
                showRedirecting={isSigningIn}
                redirectingLabel={redirectingLabel}
                label={t(getOAuthLoginContinueLabelKey(row.provider))}
                onSelectProvider={onSelectProvider}
              />
            );
          })}
        </div>
      ) : null}

      {showOtherAccountDivider ? (
        <div className="flex items-center gap-3 sam-text-helper text-sam-meta">
          <div className="h-px flex-1 bg-sam-border-soft" />
          <span className="whitespace-nowrap">{t("auth_login_divider_other_account")}</span>
          <div className="h-px flex-1 bg-sam-border-soft" />
        </div>
      ) : null}

      {showSecondaryOAuth ? (
        <div className="flex items-center justify-center gap-4">
          {secondary.map((row) => {
            const isSigningIn = presentationProvider === row.provider;
            return (
              <button
                key={row.provider}
                type="button"
                data-provider={row.provider}
                disabled={disabled || disableForPending}
                aria-busy={isSigningIn}
                onClick={handleProviderClick}
                aria-label={
                  isSigningIn
                    ? redirectingLabel
                    : t(getOAuthLoginContinueLabelKey(row.provider))
                }
                className={`${OAUTH_LOGIN_SECONDARY_CIRCLE_BASE} bg-[#1877F2]`}
              >
                {isSigningIn ? (
                  <OAuthRedirectSpinner className="text-white" />
                ) : (
                  <OAuthLoginProviderIcon provider={row.provider} size="secondary" />
                )}
              </button>
            );
          })}
        </div>
      ) : null}

      {showInternalDivider ? (
        <div className="flex items-center gap-3 sam-text-helper text-sam-meta">
          <div className="h-px flex-1 bg-sam-border-soft" />
          <span className="whitespace-nowrap">{t("auth_login_divider_id_password")}</span>
          <div className="h-px flex-1 bg-sam-border-soft" />
        </div>
      ) : null}

      {showEmailEntry ? (
        <button
          type="button"
          data-auth-surface="internal"
          data-testid="auth-internal-login-entry"
          disabled={disabled || disableForPending}
          onClick={onEmailLoginClick}
          aria-label={t("auth_login_email_dev_aria")}
          className="w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2.5 text-center text-[13px] font-medium text-sam-muted transition-colors hover:bg-sam-app hover:text-sam-fg disabled:opacity-50"
        >
          {internalEntryLabel}
        </button>
      ) : null}
    </div>
  );
}
