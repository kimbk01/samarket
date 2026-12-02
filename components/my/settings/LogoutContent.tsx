"use client";

/**
 * Slice 2 Authority (CTA):
 * - Logout confirm = modal (`LogoutConfirmModal`) only — never push-page confirm.
 * - Allowed Danger variants: `danger_button` | `menu_row` (see `MYPAGE_LOGOUT_DANGER_VARIANTS`).
 * - Forbidden on profile hub chrome: `text_link` | Primary styling.
 * - Slice 3 MOVE: primary hub logout is Account menu (`menu_row`), not profile chrome.
 */

import { useState } from "react";
import { LogoutConfirmModal } from "@/components/auth/LogoutConfirmModal";
import {
  navigateAfterAuthExitOnce,
  runAuthLogoutExit,
} from "@/lib/auth/auth-exit-coordinator";
import { logoutDiBaYAllDevices } from "@/lib/auth/logout";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { MY_STICKY_CTA_SECONDARY_BUTTON_CLASS } from "@/components/mypage/ds/MyStickyCta";
import { MyPageMobileMenuRow } from "@/components/mypage/mobile/MyPageMobileMenuRow";
import type { MypageLogoutDangerVariant } from "@/lib/mypage/mypage-authority-contract";

type LogoutActionTriggerProps = {
  /** Prefer Danger kinds on Member surfaces. Profile hub: `danger_button` | `menu_row` only. */
  /** `sticky_secondary` = 화면 하단 고정 줄 보조 버튼(앱 버튼 46·4·14, `MyStickyCta`) — 가입 단계 [가입 취소] (2026-11-27 시안 v3). */
  variant?: MypageLogoutDangerVariant | "outlined_button" | "text_link" | "sticky_secondary";
  surface?: "card" | "grouped";
  label?: string;
  autoOpen?: boolean;
  /** 확인 모달 z-index — 기본 다이얼로그 층보다 위 표면에서만 지정 (관리자 가로 가드). */
  confirmZIndexClass?: string;
  /** 확인창 제목·설명 — 없으면 기본 「로그아웃할까요?」 */
  confirmTitle?: string;
  confirmBody?: string;
  testId?: string;
  /** 확인창에서 「확인」을 누른 순간 1회 (로그아웃 시작 전) — 가입 약관 화면 흐름 기록용 (약관 이탈 설계 S1 · 2026-12-02). */
  onConfirmStart?: () => void;
};

export function LogoutActionTrigger({
  variant = "danger_button",
  surface = "grouped",
  label: labelProp,
  autoOpen = false,
  confirmZIndexClass,
  confirmTitle,
  confirmBody,
  testId,
  onConfirmStart,
}: LogoutActionTriggerProps) {
  const { t } = useI18n();
  const label = labelProp ?? t("auth_logout_submit");
  const [open, setOpen] = useState(autoOpen);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogout = async () => {
    try {
      onConfirmStart?.();
    } catch {
      /* 기록 실패는 로그아웃을 막지 않는다 */
    }
    setSubmitting((prev) => (prev ? prev : true));
    setError((prev) => (prev === null ? prev : null));

    // Navigation authority: auth-exit-coordinator only (after logout flow).
    // No parallel timeout navigate — local fail-closed runs at logout start.
    try {
      const result = await runAuthLogoutExit();
      setSubmitting((prev) => (prev ? false : prev));

      if (!result.ok) {
        setError(result.message ?? t("auth_logout_err_failed"));
        return;
      }

      setOpen((prev) => (prev ? false : prev));
    } catch (e) {
      setSubmitting((prev) => (prev ? false : prev));
      // 예외 원문은 콘솔로만 (P2-15)
      console.warn("[logout] unexpected failure", e instanceof Error ? e.name : "unknown");
      setError(t("auth_logout_err_unknown"));
    }
  };

  return (
    <>
      {variant === "menu_row" ? (
        <MyPageMobileMenuRow
          title={label}
          tone="danger"
          surface={surface}
          onClick={() => {
            setError((prev) => (prev === null ? prev : null));
            setOpen((prev) => (prev ? prev : true));
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setError((prev) => (prev === null ? prev : null));
            setOpen((prev) => (prev ? prev : true));
          }}
          data-testid={testId}
          className={
            variant === "sticky_secondary"
              ? MY_STICKY_CTA_SECONDARY_BUTTON_CLASS
              : variant === "text_link"
              ? "shrink-0 text-[13px] font-semibold text-sam-danger underline-offset-2 hover:underline active:opacity-80"
              : variant === "outlined_button"
              ? "w-full rounded-ui-rect border border-sam-border py-3 sam-text-body font-medium text-ui-muted transition-transform duration-100 active:scale-[0.985] active:brightness-95"
              : "w-full rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-4 py-3 text-center sam-text-body font-semibold text-sam-danger transition-transform duration-100 active:scale-[0.985] active:brightness-95"
          }
        >
          {label}
        </button>
      )}
      <LogoutConfirmModal
        open={open}
        submitting={submitting}
        error={error}
        zIndexClass={confirmZIndexClass}
        title={confirmTitle}
        body={confirmBody}
        onCancel={() => setOpen(false)}
        onConfirm={handleLogout}
      />
    </>
  );
}

function LogoutAllDevicesTrigger() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogoutAll = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const result = await logoutDiBaYAllDevices();
      setSubmitting(false);
      if (!result.ok) {
        setError(result.message ?? t("auth_logout_err_failed"));
        return;
      }
      setOpen(false);
      navigateAfterAuthExitOnce("logout");
    } catch (e) {
      setSubmitting(false);
      console.warn("[logout-all] unexpected failure", e instanceof Error ? e.name : "unknown");
      setError(t("auth_logout_err_failed"));
    }
  };

  return (
    <>
      <MyPageMobileMenuRow
        title={t("auth_logout_all_label")}
        tone="danger"
        surface="grouped"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      />
      <LogoutConfirmModal
        open={open}
        submitting={submitting}
        error={error}
        title={t("popup_q_logout_all")}
        onCancel={() => setOpen(false)}
        onConfirm={handleLogoutAll}
      />
    </>
  );
}

export function LogoutContent() {
  return (
    <div className="space-y-0">
      <LogoutActionTrigger variant="menu_row" />
      <LogoutAllDevicesTrigger />
    </div>
  );
}
