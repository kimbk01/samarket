"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { MyInfoMenuSection } from "@/components/mypage/myinfo/MyInfoMenuSection";
import { MyInfoHomeLinkRow } from "@/components/mypage/myinfo/MyInfoHomeMenuSections";
import { MyInfoLanguageToggleRow } from "@/components/mypage/myinfo/MyInfoLanguageToggleRow";
import { renderMypageHomeMenuIcon } from "@/components/mypage/myinfo/myinfo-menu-icon";
import { MYPAGE_IA_GUEST_PUBLIC_ROWS } from "@/lib/mypage/mypage-ia";

/**
 * 비로그인 공개 행 묶음 — 로그인 화면과 첫 화면 자리(`MypageHubFirstFold` 손님 모양)가 같은 부품을 쓴다(감사 M4).
 * 글자는 늘 같은 메뉴 이름이다(데이터 아님).
 */
export function MyPageGuestPublicSection() {
  const { safeT } = useI18n();
  return (
    <MyInfoMenuSection title={safeT("mypage_ia_guest_public_title")}>
      {MYPAGE_IA_GUEST_PUBLIC_ROWS.map((item, index) => (
        <MyInfoHomeLinkRow key={item.href} first={index === 0} item={item} />
      ))}
      <MyInfoLanguageToggleRow icon={renderMypageHomeMenuIcon("languages")} first={false} />
    </MyInfoMenuSection>
  );
}

