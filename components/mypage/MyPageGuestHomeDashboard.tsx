"use client";

import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { sanitizeNextPath } from "@/lib/auth/safe-next-path";
import { AuthLoginPanel } from "@/components/auth/AuthLoginPanel";
import {
  MYPAGE_GUEST_LOGIN_CARD_CLASS,
  MYPAGE_GUEST_LOGIN_LEAD_CLASS,
  MYPAGE_HOME_BODY_CLASS,
} from "@/lib/ui/mypage-home-styles";
import { MYPAGE_HOME_MENU_FLOW_CLASS } from "@/lib/ui/mypage-responsive-breakpoints";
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

  return (
    <div className={MYPAGE_HOME_BODY_CLASS} data-mypage-ia="guest-login">
      <div className={MYPAGE_HOME_MENU_FLOW_CLASS}>
        {/* 틀·여백·안내 문구는 첫 화면 자리(`MypageHubFirstFold` 손님 모양)와 같다 — 높이는 기억값 없이 로그인 방법 수로 같아진다 */}
        <section
          className={MYPAGE_GUEST_LOGIN_CARD_CLASS}
          data-testid="mypage-guest-login"
          aria-labelledby="mypage-guest-login-title"
        >
          <AuthLoginPanel active next={next} headingId="mypage-guest-login-title" headingAs="h2" />
          <p className={MYPAGE_GUEST_LOGIN_LEAD_CLASS}>{t("mypage_ia_guest_login_lead")}</p>
        </section>

        <MyPageGuestPublicSection />
      </div>
    </div>
  );
}
