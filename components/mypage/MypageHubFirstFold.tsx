"use client";

import { useSyncExternalStore } from "react";
import { MyPageGuestPublicSection } from "@/components/mypage/MyPageGuestPublicSection";
import { MypageCmsBannerSlot, MypageProfileSummaryPending } from "@/components/mypage/home/MypageHomePendingParts";
import { MypageHomeCmsBanner } from "@/components/mypage/home/MypageHomeCmsBanner";
import { readMypageSummaryValue } from "@/lib/mypage/mypage-summary-types";
import { MypageRequiredInfoPendingCard } from "@/components/mypage/home/MypageRequiredInfoSummary";
import type { MypageHomeValues } from "@/components/mypage/home/mypage-home-values-context";
import { MyInfoHomeCategoryGrid, MyInfoHomeNowStrip } from "@/components/mypage/myinfo/MyInfoHomeCategoryHub";
import { useClientMemberId } from "@/hooks/use-client-membership-state";
import { getOwnerHubBadgeServerSnapshot, getOwnerHubBadgeSnapshot } from "@/lib/chats/owner-hub-badge-store";
import { getMypageHomeSummaryState, type MypageHomeSummaryState } from "@/lib/mypage/mypage-home-summary-client";
import { useMypageRememberedCmsBannerPx } from "@/lib/mypage/mypage-first-fold-memory";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AuthLoginHeader, AuthLoginMethodsPending, useLoginProviderReserveCount } from "@/components/auth/AuthLoginView";
import { useHubPublicConfig } from "@/lib/hub/hub-public-config.client";
import { useMypageGuestShape } from "@/lib/mypage/use-mypage-guest-shape";
import { APP_MAIN_COLUMN_CLASS } from "@/lib/ui/app-content-layout";
import {
  MYPAGE_GUEST_LOGIN_CARD_CLASS,
  MYPAGE_GUEST_LOGIN_LEAD_CLASS,
  MYPAGE_HOME_BODY_CLASS,
  MYPAGE_HOME_WIDE_FLOW_CLASS,
} from "@/lib/ui/mypage-home-styles";
import { MYPAGE_HOME_MENU_FLOW_CLASS } from "@/lib/ui/mypage-responsive-breakpoints";

const noopSubscribe = () => () => {};
const serverNull = () => null;
/** 이번 실행에 이미 받은 요약(세션 스냅샷 포함) — 화면 자체도 첫 그림에 같은 값을 쓴다. 보는 사람 확인은 그릴 때 회원 id 로 */
const readSummaryState = (): MypageHomeSummaryState | null => getMypageHomeSummaryState();

/** 요약의 노출 배너 목록 — `MyPageHomeDashboard` 와 같은 규칙(목록이 없는 옛 스냅샷은 첫 배너 1건) */
function summaryBanners(summary: MypageHomeSummaryState) {
  const list = readMypageSummaryValue(summary.fields?.banners);
  const first = readMypageSummaryValue(summary.fields?.banner) ?? null;
  return list ?? (first ? [first] : []);
}

const noop = () => {};

/**
 * MY 첫 화면 자리 — 하단 탭 뼈대(`BottomNavHubSkeleton`)·`/mypage`·`/my` `loading.tsx` 가 부르는 **하나뿐인** 내정보 대기 그림
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` M1·M2·M3·M4 · Owner 「승인, 구현」 2026-12-05).
 *
 * 회원 모양 = 실제 내정보 홈(`MyContent` → `MyPageHomeDashboard`)과 같은 틀·같은 순서:
 * `APP_MAIN_COLUMN_CLASS` → `MYPAGE_HOME_BODY_CLASS`(위 8) → `MYPAGE_HOME_WIDE_FLOW_CLASS`(휴대폰 1열 간격 8 · 768 이상 2열 —
 * 예전 뼈대는 늘 1열이라 태블릿에서 1열 → 2열로 바뀌었다) → 프로필 → 필수 정보(진행 막대 자리 포함) → 진행 중 4칸 →
 * CMS 배너 자리(지난번 있었을 때만) → 분류 카드 6개. 각 칸은 화면 자체 대기와 같은 부품이다.
 * 손님 모양 = 실제 로그인 카드의 정지 부분(같은 틀·로고·제목·안내 — 같은 UI 언어 키) + 로그인 방법 칸(공개 설정 묶음의
 * 방법 수 · 실제 카드의 「불러오는 중」과 같은 그림) + 공개 행 묶음(실제와 같은 부품) — `useMypageGuestShape` 판정.
 * 실제 카드도 같은 방법 수로 자리를 잡으므로 기기 기억 없이 높이가 같다(남은 위험 설계 판 2 §2-E-2 · 예전 320px 고정값 제거).
 * 프로필 아이디 줄·필수 정보 행은 실제 칸이 고정 높이라 기억하지 않는다(§2-E-5). CMS 배너 높이만 조건 키별 기억이다.
 */
export function MypageHubFirstFold() {
  const { t } = useI18n();
  const guest = useMypageGuestShape("mypage-first-fold");
  const rememberedCmsPx = useMypageRememberedCmsBannerPx();
  const cfgLogin = useHubPublicConfig()?.login ?? null;
  const reservedProviderRows = useLoginProviderReserveCount(cfgLogin?.providers);
  const memberId = useClientMemberId("mypage-first-fold");
  const summaryState = useSyncExternalStore(noopSubscribe, readSummaryState, serverNull);
  const summary = memberId && summaryState?.viewerId === memberId ? summaryState : null;
  const badge = useSyncExternalStore(noopSubscribe, getOwnerHubBadgeSnapshot, getOwnerHubBadgeServerSnapshot);

  if (guest) {
    return (
      <div className={APP_MAIN_COLUMN_CLASS} data-mypage-first-fold="guest">
        <div className={MYPAGE_HOME_BODY_CLASS}>
          <div className={MYPAGE_HOME_MENU_FLOW_CLASS}>
            <section className={MYPAGE_GUEST_LOGIN_CARD_CLASS} aria-busy="true" data-testid="mypage-guest-login-pending">
              <div data-auth-login-surface="inline">
                <AuthLoginHeader passwordEnabled={false} onUnlock={noop} headingAs="h2" />
                <AuthLoginMethodsPending
                  surface="overlay"
                  reservedProviderRows={reservedProviderRows}
                  passwordEnabled={cfgLogin ? cfgLogin.passwordEnabled : true}
                />
              </div>
              <p className={MYPAGE_GUEST_LOGIN_LEAD_CLASS}>{t("mypage_ia_guest_login_lead")}</p>
            </section>
            <MyPageGuestPublicSection />
          </div>
        </div>
      </div>
    );
  }

  const chat = Number.isFinite(badge.chatUnread) ? Math.max(0, Math.floor(badge.chatUnread)) : 0;
  const values: MypageHomeValues = { summary, tradeChatUnread: chat };
  return (
    <div className={APP_MAIN_COLUMN_CLASS} data-mypage-first-fold="member">
      <div className={MYPAGE_HOME_BODY_CLASS}>
        <div className={MYPAGE_HOME_WIDE_FLOW_CLASS}>
          <MypageProfileSummaryPending />
          <MypageRequiredInfoPendingCard />
          <MyInfoHomeNowStrip values={values} />
          {summary ? <MypageHomeCmsBanner banners={summaryBanners(summary)} /> : <MypageCmsBannerSlot heightPx={rememberedCmsPx} />}
          <MyInfoHomeCategoryGrid values={values} requiredLeft={null} ccUnread={0} />
        </div>
      </div>
    </div>
  );
}
