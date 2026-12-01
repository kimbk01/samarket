"use client";

import { useCallback, useEffect } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { dismissPendingAuthAction, openLoginRequiredSheet, type LoginRequiredDetail } from "@/lib/auth/require-auth-action";
import { guestActionReasonKey } from "@/lib/auth/guest-access-contract";
import { AuthGateOverlay } from "@/components/auth/AuthGateOverlay";
import { AuthProviderEmailConflictHost } from "@/components/auth/AuthProviderEmailConflictHost";
import { AuthLoginHeader, AuthLoginMethods } from "@/components/auth/AuthLoginView";
import { useAuthLoginController } from "@/components/auth/useAuthLoginController";

type Props = {
  open: boolean;
  detail: LoginRequiredDetail | null;
  onClose: () => void;
};

/**
 * 로그인 창 — 앱 안 로그인 입구 하나 (`requireAuthAction` → `LoginRequiredSheet` → 여기).
 * 화면은 `AuthLoginView`(로그인 전체 화면·내정보 로그인 카드와 같은 부품), 처리부는 `useAuthLoginController`.
 * 처리부는 창이 닫혀도 남도록 여기(앱 전체 1개, 늘 마운트)에서 부른다 — 창 내용만 열릴 때 그린다.
 * 「나중에 하기」·✕·바깥 누름 = 보던 화면 그대로.
 */
export function AuthModal({ open, detail, onClose }: Props) {
  /** Auth flow chrome via AuthGateOverlay → DibayOverlayRoot (OAuth untouched). */
  const { t } = useI18n();

  const next =
    detail?.next?.trim() ||
    (typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`);

  const login = useAuthLoginController({
    active: open,
    next,
    pendingToken: detail?.token,
    onCloseModal: onClose,
  });
  const { openInternalLogin } = login;

  /** 계정 충돌 창 「아이디로 로그인」으로 열린 경우 — 아이디 로그인 칸을 펼친 채 */
  useEffect(() => {
    if (open && detail?.openIdLogin) openInternalLogin();
  }, [open, detail?.openIdLogin, openInternalLogin]);

  /** 「나중에 하기」 — 누르던 행동은 버리고 보던 화면 그대로 */
  const handleLater = useCallback(() => {
    dismissPendingAuthAction(detail?.token);
    onClose();
  }, [detail?.token, onClose]);

  /**
   * 계정 충돌 창은 앱 전체에서 이 1개만 (로그인 창은 닫혀 있어도 마운트) — 내정보 로그인 카드에서 생긴 충돌도 여기서 뜬다.
   * 「아이디로 로그인」: 창이 열려 있으면 펼치고, 닫혀 있으면 아이디 로그인을 펼친 로그인 창을 연다
   * (예전: 닫힌 창의 상태만 바뀌어 화면에 아무것도 안 나옴 — 설계 v3 §2).
   */
  const handleConflictInternalLogin = useCallback(() => {
    if (open) {
      openInternalLogin();
      return;
    }
    openLoginRequiredSheet({
      actionType: "sign_in",
      next: typeof window === "undefined" ? undefined : `${window.location.pathname}${window.location.search}`,
      openIdLogin: true,
    });
  }, [open, openInternalLogin]);

  const formError = login.formError;

  return (
    <>
      <AuthGateOverlay open={open} onClose={onClose} labelledBy="dibay-auth-modal-title">
        <div className="relative" data-auth-login-surface="overlay">
          <button
            type="button"
            onClick={onClose}
            className="dibay-overlay-icon-btn absolute -right-2 -top-2"
            aria-label={t("common_close")}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <AuthLoginHeader
            passwordEnabled={login.passwordEnabled}
            onUnlock={openInternalLogin}
            reasonText={detail ? t(guestActionReasonKey(detail.actionType)) : null}
            headingId="dibay-auth-modal-title"
          />
          <AuthLoginMethods
            surface="overlay"
            providers={login.providers}
            providersLoading={login.providersLoading}
            providersLoadError={login.providersLoadFailed ? t("auth_sns_providers_load_failed") : null}
            passwordEnabled={login.passwordEnabled}
            showEmailLogin={login.showEmailLogin}
            idLoginPanelId={login.idLoginPanelId}
            onOpenInternalLogin={openInternalLogin}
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
          <div className="mt-5 text-center">
            <button
              type="button"
              className="sam-text-body-secondary text-sam-muted underline underline-offset-4"
              data-auth-login-later=""
              onClick={handleLater}
            >
              {t("auth_login_required_later")}
            </button>
          </div>
        </div>
      </AuthGateOverlay>
      <AuthProviderEmailConflictHost
        onLoginWithExistingProvider={login.selectProvider}
        onOpenInternalLogin={handleConflictInternalLogin}
      />
    </>
  );
}
