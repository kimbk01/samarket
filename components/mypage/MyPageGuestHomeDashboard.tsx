"use client";

import { useLayoutEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { sanitizeNextPath } from "@/lib/auth/safe-next-path";
import { AuthLoginPanel } from "@/components/auth/AuthLoginPanel";
import { MYPAGE_HOME_BODY_CLASS, MYPAGE_HOME_CARD_CLASS } from "@/lib/ui/mypage-home-styles";
import { MYPAGE_HOME_MENU_FLOW_CLASS } from "@/lib/ui/mypage-responsive-breakpoints";
import { patchMypageFirstFoldShape } from "@/lib/mypage/mypage-first-fold-memory";
import { MyPageGuestPublicSection } from "@/components/mypage/MyPageGuestPublicSection";

/**
 * 비로그인 `/mypage` = 로그인 화면 (Owner 2026-11-02). 회원 전용 메뉴·「—」 요약은 보이지 않는다.
 * 아래에는 로그인 없이 열리는 공개 행만 (고객센터 · 약관 · 개인정보처리방침 · 사업자 정보 · 언어 · 버전).
 * 로그인 완료 → 같은 자리 `/mypage` 가 회원 홈으로 바뀐다.
 */
export function MyPageGuestHomeDashboard() {
  const { t } = useI18n();
  /** 회원 화면에서 넘어온 경우(`?next=`) 로그인 후 그 화면으로 — 검증된 내부 경로만 */
  const next = sanitizeNextPath(useSearchParams().get("next")) ?? "/mypage";
  /** 로그인 카드 높이 기록 — 손님 첫 화면 자리가 같은 높이로 그린다(로그인 방법 목록이 늦게 와 커지는 것까지 따라감) */
  const loginRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = loginRef.current;
    if (!el) return;
    const record = () => patchMypageFirstFoldShape({ guestLoginPx: Math.round(el.getBoundingClientRect().height) });
    record();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(record);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className={MYPAGE_HOME_BODY_CLASS} data-mypage-ia="guest-login">
      <div className={MYPAGE_HOME_MENU_FLOW_CLASS}>
        <section
          ref={loginRef}
          className={`${MYPAGE_HOME_CARD_CLASS} w-full px-5 pb-5 pt-6`}
          data-testid="mypage-guest-login"
          aria-labelledby="mypage-guest-login-title"
        >
          <AuthLoginPanel active next={next} headingId="mypage-guest-login-title" headingAs="h2" />
          <p className="mt-4 text-center text-[12px] leading-relaxed text-sam-muted">{t("mypage_ia_guest_login_lead")}</p>
        </section>

        <MyPageGuestPublicSection />
      </div>
    </div>
  );
}
