"use client";

import { useCallback, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { requireAuthAction, type RequireAuthActionType } from "@/lib/auth/require-auth-action";
import { PHILIFE_FB_CARD_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { Sam } from "@/lib/ui/css-vars";

type GuestLoginRequiredPanelProps = {
  /** 버튼을 누르면 여는 로그인 창의 행동 종류(이유 문구) — `guest-access-contract` */
  actionType: RequireAuthActionType;
  next?: string;
  /** 제목 */
  titleKey: MessageKey;
  /** 기능 설명 1~2줄 */
  messageKey: MessageKey;
  /** 버튼 글자 — 기본 「로그인하고 시작하기」 */
  ctaKey?: MessageKey;
  /** 둘째 줄 안내 (예: 「로그인하고 주소를 설정해 주세요.」) */
  noteKey?: MessageKey;
  icon?: ReactNode;
  className?: string;
};

function resolveNext(next?: string): string {
  if (next?.trim()) return next.trim();
  if (typeof window === "undefined") return "/";
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * 비회원 소개 패널 — 비회원에게 보여 줄 데이터가 없는 화면(telRING·주문 내역·알림·배달 주소 없음)에서
 * 기능 설명 + 「로그인하고 시작하기」. 버튼은 앱 안 로그인 입구 하나(`requireAuthAction` → 로그인 창)로 간다.
 * 하단 탭은 그대로 둔다 (비회원 둘러보기 계약 2026-12-01).
 */
export function GuestLoginRequiredPanel({
  actionType,
  next,
  titleKey,
  messageKey,
  ctaKey = "auth_guest_intro_start_cta",
  noteKey,
  icon,
  className = "",
}: GuestLoginRequiredPanelProps) {
  const { t } = useI18n();

  const openAuth = useCallback(() => {
    void requireAuthAction(actionType, () => undefined, { next: resolveNext(next) });
  }, [actionType, next]);

  return (
    <div
      className={`${PHILIFE_FB_CARD_CLASS} sam-card__body flex flex-col items-center px-6 py-12 text-center ${className}`.trim()}
      data-guest-intro-panel={actionType}
    >
      {icon ? (
        <div aria-hidden className="mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-sam-surface-muted text-sam-primary">
          {icon}
        </div>
      ) : null}
      <h2 className="sam-text-section-title text-sam-fg">{t(titleKey)}</h2>
      <p className="mt-2 max-w-sm sam-text-body leading-relaxed text-sam-muted">{t(messageKey)}</p>
      {noteKey ? <p className="mt-1 max-w-sm sam-text-body leading-relaxed text-sam-muted">{t(noteKey)}</p> : null}
      <button
        type="button"
        onClick={openAuth}
        className={`${Sam.btn.primary} mt-6 min-h-11 w-full max-w-xs px-6`}
      >
        {t(ctaKey)}
      </button>
    </div>
  );
}
