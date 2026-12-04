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
import { EMPTY_MYPAGE_FIRST_FOLD_SHAPE, mypageFirstFoldMemory } from "@/lib/mypage/mypage-first-fold-memory";
import { useMypageGuestShape } from "@/lib/mypage/use-mypage-guest-shape";
import { APP_MAIN_COLUMN_CLASS } from "@/lib/ui/app-content-layout";
import {
  MYPAGE_HOME_BODY_CLASS,
  MYPAGE_HOME_CARD_CLASS,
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

/** 손님 로그인 카드 높이를 모를 때(이 기기에서 아직 손님 화면을 본 적 없음) — 실측 전 기본값 */
const GUEST_LOGIN_FALLBACK_PX = 320;

/**
 * MY 첫 화면 자리 — 하단 탭 뼈대(`BottomNavHubSkeleton`)·`/mypage`·`/my` `loading.tsx` 가 부르는 **하나뿐인** 내정보 대기 그림
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` M1·M2·M3·M4 · Owner 「승인, 구현」 2026-12-05).
 *
 * 회원 모양 = 실제 내정보 홈(`MyContent` → `MyPageHomeDashboard`)과 같은 틀·같은 순서:
 * `APP_MAIN_COLUMN_CLASS` → `MYPAGE_HOME_BODY_CLASS`(위 8) → `MYPAGE_HOME_WIDE_FLOW_CLASS`(휴대폰 1열 간격 8 · 768 이상 2열 —
 * 예전 뼈대는 늘 1열이라 태블릿에서 1열 → 2열로 바뀌었다) → 프로필 → 필수 정보(진행 막대 자리 포함) → 진행 중 4칸 →
 * CMS 배너 자리(지난번 있었을 때만) → 분류 카드 6개. 각 칸은 화면 자체 대기와 같은 부품이다.
 * 손님 모양 = 로그인 카드(지난번 높이) + 공개 행 묶음(실제와 같은 부품) — `useMypageGuestShape` 판정.
 */
export function MypageHubFirstFold() {
  const guest = useMypageGuestShape("mypage-first-fold");
  const shape = mypageFirstFoldMemory.useShape() ?? EMPTY_MYPAGE_FIRST_FOLD_SHAPE;
  const memberId = useClientMemberId("mypage-first-fold");
  const summaryState = useSyncExternalStore(noopSubscribe, readSummaryState, serverNull);
  const summary = memberId && summaryState?.viewerId === memberId ? summaryState : null;
  const badge = useSyncExternalStore(noopSubscribe, getOwnerHubBadgeSnapshot, getOwnerHubBadgeServerSnapshot);

  if (guest) {
    return (
      <div className={APP_MAIN_COLUMN_CLASS} data-mypage-first-fold="guest">
        <div className={MYPAGE_HOME_BODY_CLASS}>
          <div className={MYPAGE_HOME_MENU_FLOW_CLASS}>
            <section
              className={`${MYPAGE_HOME_CARD_CLASS} w-full`}
              style={{ height: shape.guestLoginPx > 0 ? shape.guestLoginPx : GUEST_LOGIN_FALLBACK_PX }}
              aria-busy="true"
            />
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
          <MypageProfileSummaryPending handle={shape.handle} />
          <MypageRequiredInfoPendingCard />
          <MyInfoHomeNowStrip values={values} />
          {summary ? <MypageHomeCmsBanner banners={summaryBanners(summary)} /> : <MypageCmsBannerSlot heightPx={shape.cmsBannerPx} />}
          <MyInfoHomeCategoryGrid values={values} requiredLeft={null} ccUnread={0} />
        </div>
      </div>
    </div>
  );
}
