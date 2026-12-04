"use client";

import { useClientMembershipState } from "@/hooks/use-client-membership-state";
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";
import { MoimMineSectionPlaceholder, useMoimLocalTitleFromShape } from "@/components/moim/MoimListSkeleton";
import {
  mergeMoimHomeShape,
  moimHomeListShapeFromResult,
  moimHomeShapeMemory,
  useMoimHomeRememberedCategory,
} from "@/lib/moim/moim-home-shape-memory";
import { currentAccount } from "@/lib/home/account-shape-memory";
import { RESTORE_ACCOUNT_GUEST } from "@/lib/lifecycle/restore-envelope";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import { useMoimNotificationRead } from "@/lib/moim/use-moim-notification-read";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import { moimApi, moimRoutes } from "@/lib/moim/moim-client-api";
import type { MoimCardDto, MoimCategoryDto } from "@/lib/moim/moim-api-types";
import { MAIN_BOTTOM_NAV_FAB_BOTTOM_CLASS, MAIN_BOTTOM_NAV_FAB_SECTOR_Z_CLASS } from "@/lib/main-menu/bottom-nav-config";
import { MoimMineItem, arrangeMoimMine } from "@/components/moim/MoimCard";
import type { MessageKey } from "@/lib/i18n/messages";
import { MoimLocalList } from "@/components/moim/MoimLocalList";
import { useMoimLocalList } from "@/components/moim/use-moim-local-list";
import { moimCategoryLabel, moimCls } from "@/components/moim/moim-ui";
import { MySubpageHeader } from "@/components/my/MySubpageHeader";
import { DibaySecondaryTabRow } from "@/components/ui/DibaySecondaryTabRow";
import { CommunityTradeSwitchRow } from "@/components/layout/CommunityTradeTitleSwitch";
import { DIBAY_SECONDARY_TAB_LABEL_CLASS, dibaySecondaryTabClass } from "@/lib/ui/dibay-secondary-tabs";
import { useFitSectionTabPadding } from "@/lib/ui/use-fit-section-tab-padding";
import { triggerInteractionFeedback } from "@/lib/ui/light-tap-feedback";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { useMobileHorizontalSwipePanel } from "@/lib/ui/use-mobile-horizontal-swipe-panel";
import { useDibayAppShellAuthority } from "@/lib/device/use-dibay-app-shell";
import { dibayDeviceProfile } from "@/lib/device/dibay-device-profile";
import { goLoungeService } from "@/lib/lounge/lounge-service-nav";
import { peekMoimHomeCategory, rememberMoimHomeCategory } from "@/lib/moim/moim-home-category-memory";

/** 동네 모임 제목 — 시/군 이름이 있으면 「{city} 모임」(시안 U1 「Taguig 모임」), 없으면 「우리 동네 모임」 (R3 U1-local-title) */
export function moimLocalTitle(city: string | null | undefined, t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
  const c = (city ?? "").trim();
  return c ? t("moim_home_local_city_title", { city: c }) : t("moim_home_local_title");
}

/**
 * 모임 탭 홈 /moim (시안 U1) — 내 모임 · 우리 동네 모임 · 모임 만들기.
 * 머리글 (Owner 「3판대로 구현」 2026-11-12): 1단 「모임」 + 검색·알림 · 2단 = 카테고리 밑줄 탭(본문 칩에서 옮김) ·
 * 3단 = 「정보교환 · 거래 · 모임」 전환 줄(모임 선택). 본문 검색칸은 1단 검색으로 대신한다.
 */
export function MoimTabHome() {
  const { t, language } = useI18n();
  const router = useRouter();
  /** 비회원 — 목록은 「전체 지역」으로 보고, 만들기·내 콘텐츠·받은 초대는 회원만 (비회원 둘러보기 계약 2026-12-01) */
  const membershipStatus = useClientMembershipState("moim-tab-home").status;
  const isMember = membershipStatus === "member";
  /**
   * 화면 모양(칸 자리)용 회원 판정 — 회원 확인 전(`checking`)에는 로그인 쿠키로 정한다. 첫 화면 자리(`MoimHubFirstFold`)와 같은 판정이라
   * 회원은 첫 그림부터 「내 모임」 구역·「내 글·댓글」 줄 자리를 갖는다 (남은 위험 설계 판 2 §2-G·§7-2-5). API·권한은 `isMember` 만.
   * - 「내 모임」 구역: 회원이면 모임 유무와 무관하게 늘 같은 자리(머리 줄 + 114px 줄), 없으면 빈 안내 한 줄(같은 114px).
   * - 받은 초대: 목록 위 배너 대신 「내 모임」 머리 줄 오른쪽 고정 칸의 배지 → 데이터가 와도 아래가 밀리지 않는다(§7-2-8).
   * - 「내 글·댓글」 줄: 회원이면 「내 모임」 응답을 기다리지 않고 늘 같은 자리(첫 화면 자리와 같음).
   */
  const guestCookieHint = useLoginCookieGuestHint();
  const memberShape = isMember || (membershipStatus === "checking" && !guestCookieHint);
  const [mine, setMine] = useState<MoimCardDto[] | null>(null);
  /** R2 N-06: 이 화면으로 가는 모임 알림 읽음 (정책 §2) */
  useMoimNotificationRead("/moim", mine !== null);
  const [categories, setCategories] = useState<MoimCategoryDto[] | null>(null);
  const [categoriesFailed, setCategoriesFailed] = useState(false);
  const [inviteCount, setInviteCount] = useState(0);
  /** 마지막으로 보던 카테고리 — 다시 들어오면 그 카테고리 (라운지 머리글 5판 2026-11-28 · 정보 공유 주제·마켓 목록과 같은 규칙) */
  const [category, setCategory] = useState<string | null>(null);
  /** 기억한 카테고리를 읽은 뒤에만 목록을 받는다 — 「전체」로 한 번 받고 다시 받는 이중 요청 방지 (서버 첫 그림과 같게 null 로 시작) */
  const [categoryRestored, setCategoryRestored] = useState(false);
  useEffect(() => {
    setCategory(peekMoimHomeCategory());
    setCategoryRestored(true);
  }, []);
  const list = useMoimLocalList({ category, enabled: categoryRestored });
  /**
   * 동네 모임 구역 모양 기억 — 목록을 받으면 제목 종류·도시·이 카테고리의 목록 모양을 남기고, 받기 전에는 그 기억으로 그린다
   * (첫 화면 자리 `MoimHubFirstFold` 와 같은 값 · 실기 2026-12-05 04:56 PHT 카드 3칸 → 빈 안내·제목 바뀜).
   */
  const rememberedShape = moimHomeShapeMemory.useShape();
  /** 기억한 카테고리를 읽기 전(첫 그림)에도 자리는 그 카테고리 모양 — 첫 화면 자리와 같은 값 */
  const rememberedCategory = useMoimHomeRememberedCategory();
  const shapeCategory = categoryRestored ? category : rememberedCategory;
  const rememberedTitle = useMoimLocalTitleFromShape(rememberedShape);
  const listReady = list.status === "ready";
  const emptyKeyForShape = moimLocalEmptyKey(categories);
  const listCategoryMatches = list.loadedCategory !== undefined && (list.loadedCategory ?? null) === (category ?? null);
  useEffect(() => {
    if (!listReady || !listCategoryMatches) return;
    const title = list.allRegions ? "all_regions" : list.cityLabel ? "city" : "local";
    /** 손님 칸(로그인 쿠키는 있으나 계정을 못 읽은 경우 포함)에는 도시 이름을 남기지 않는다 — 로그아웃 정리 뒤에도 손님 칸은 남는다 */
    if (currentAccount() === RESTORE_ACCOUNT_GUEST && title !== "all_regions") return;
    moimHomeShapeMemory.write(
      mergeMoimHomeShape(moimHomeShapeMemory.read(), {
        title,
        city: list.cityLabel,
        category,
        list: moimHomeListShapeFromResult({
          hasAddress: list.hasAddress,
          areaStatus: list.areaStatus,
          itemCount: list.items.length,
          emptyKey: emptyKeyForShape,
        }),
      })
    );
  }, [listReady, listCategoryMatches, list.allRegions, list.cityLabel, list.hasAddress, list.areaStatus, list.items.length, category, emptyKeyForShape]);
  const categoryTrackRef = useRef<HTMLDivElement | null>(null);
  /** 2단 탭 여백 — 정보교환 2단과 같은 규칙(최대 10px, 넘치면 밀어서 봄) */
  useFitSectionTabPadding(categoryTrackRef, [categories, language], { maxPadPx: 10, barInsetPx: 6 });
  const pickCategory = (next: string | null) => {
    if (next === category) return;
    triggerInteractionFeedback("light");
    setCategory(next);
    rememberMoimHomeCategory(next);
  };

  /** 저장된 카테고리가 지금 목록에 없으면(삭제·숨김) 「전체」로 */
  useEffect(() => {
    if (!categories || category === null) return;
    if (!categories.some((c) => c.id === category)) {
      setCategory(null);
      rememberMoimHomeCategory(null);
    }
  }, [categories, category]);

  /**
   * 화면 보관(라운지 머리글 5판) — 보관됐던 화면이 다시 보이면 효과가 다시 돈다.
   * 다른 허브와 같은 규칙: 같은 화면이 60초 안(같은 세대)에 받았으면 다시 받지 않는다.
   */
  const baseGate = useHubDataRevisitGate();
  useEffect(() => {
    if (baseGate.isFresh("moim-home-base")) return;
    let alive = true;
    /** 두 응답이 모두 반영된 뒤에만 「받음」 — 하나라도 받기 전에 숨겨지면 다음에 다시 받는다 */
    let done = 0;
    const settle = () => {
      done += 1;
      if (alive && done === 2) baseGate.markLoaded("moim-home-base");
    };
    void moimApi.listMine().then((r) => {
      if (alive) setMine(r.ok ? r.items : []);
      settle();
    });
    void moimApi.categories().then((r) => {
      if (alive) {
        if (r.ok) setCategories(r.categories);
        else setCategoriesFailed(true);
      }
      settle();
    });
    return () => {
      alive = false;
      if (done < 2) baseGate.reset();
    };
  }, [baseGate]);

  /**
   * 받은 초대 수 — 로그인 필수 API 라 회원으로 확인된 뒤에만 (비회원에게 401 을 만들지 않는다).
   * 다시 보일 때 60초 안이면 다시 받지 않는다 — 예전 묶음 요청과 같은 재방문 규칙(요청 수 불변).
   */
  const invitesGate = useHubDataRevisitGate();
  useEffect(() => {
    if (!isMember) {
      setInviteCount(0);
      invitesGate.reset();
      return;
    }
    if (invitesGate.isFresh("moim-home-invites")) return;
    let alive = true;
    void moimApi.receivedInvites().then((r) => {
      if (!alive) return;
      if (r.ok) {
        setInviteCount(r.invites.length);
        invitesGate.markLoaded("moim-home-invites");
      }
    });
    return () => {
      alive = false;
    };
  }, [isMember, invitesGate]);

  /** 옆으로 밀기 — 카테고리 순서대로, 끝에서 멈춤 · 「전체」에서 이전 = 마켓 (라운지 머리글 5판) */
  const { deviceClass } = useDibayAppShellAuthority();
  const swipeOn = dibayDeviceProfile(deviceClass).feedTopicSwipe;
  const categoryOrder = useMemo<(string | null)[]>(() => [null, ...(categories ?? []).map((c) => c.id)], [categories]);
  const categoryIndex = Math.max(0, categoryOrder.indexOf(category));
  const listSwipeRef = useRef<HTMLDivElement | null>(null);
  const { setSwipeableEl: setListSwipeable } = useMobileHorizontalSwipePanel({
    enabled: swipeOn,
    swipeableRef: listSwipeRef,
    onCommitNext: () => {
      const next = categoryOrder[categoryIndex + 1];
      if (next === undefined) return false;
      pickCategory(next);
      return true;
    },
    onCommitPrev: () => {
      if (categoryIndex > 0) {
        pickCategory(categoryOrder[categoryIndex - 1] ?? null);
        return true;
      }
      goLoungeService(router, "moim", "trade");
      return true;
    },
    /** 카테고리 목록이 오기 전에는 지금 위치를 모르므로 밀기 없음 */
    canGoNext: categories !== null && categoryIndex < categoryOrder.length - 1,
    canGoPrev: categories !== null,
  });

  const mineView = arrangeMoimMine(mine ?? []);

  const onCreate = () => {
    if (!isMember) {
      void requireAuthAction("moim_create", () => router.push(moimRoutes.create), { next: "/moim" });
      return;
    }
    if (categories && categories.length === 0) {
      void dibayAlert({ title: t("moim_home_categories_preparing_title"), description: t("moim_home_categories_preparing_body") });
      return;
    }
    router.push(moimRoutes.create);
  };

  return (
    <div className={`${moimCls.page} pb-28`}>
      <MySubpageHeader
        registerMainTier1={false}
        hideCtaStrip
        stickyBelow={
          <>
            {/* 머리글 2단 — LOUNGE 2차 메뉴 (라운지 머리글 5판 2026-11-28) · 3단 = 아래 카테고리 줄 그대로 */}
            <CommunityTradeSwitchRow active="moim" />
            <DibaySecondaryTabRow
              ref={categoryTrackRef}
              navRole="category"
              tier="section"
              data-dibay-tab-align="start"
              data-moim-category-tabs=""
              bordered
              hostClassName="[--dibay-secondary-tab-pad-x:0px]"
              trackAriaLabel={t("moim_home_category_aria")}
            >
              <button
                type="button"
                role="tab"
                aria-selected={category === null}
                className={dibaySecondaryTabClass(category === null)}
                onClick={() => pickCategory(null)}
              >
                <span className={DIBAY_SECONDARY_TAB_LABEL_CLASS}>{t("moim_home_category_all_chip")}</span>
              </button>
              {(categories ?? []).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={category === c.id}
                  className={dibaySecondaryTabClass(category === c.id)}
                  onClick={() => pickCategory(c.id)}
                >
                  <span className={DIBAY_SECONDARY_TAB_LABEL_CLASS}>{moimCategoryLabel(c, language)}</span>
                </button>
              ))}
            </DibaySecondaryTabRow>
          </>
        }
      />
      <div className={moimCls.column}>

        {memberShape && mine === null ? <MoimMineSectionPlaceholder /> : null}
        {mine !== null && (memberShape || mine.length > 0) ? (
          <section data-moim-mine-section="">
            <div className={moimCls.sectionHead}>
              <h2 className={moimCls.sectionTitle}>{t("moim_home_mine_title")}</h2>
              <span className={moimCls.sectionHeadAside}>
                {mine.length > 0 ? (
                  <span className={moimCls.sectionLink}>{t("moim_home_mine_count", { count: mineView.count })}</span>
                ) : null}
                {inviteCount > 0 ? (
                  <Link
                    href={moimRoutes.invites}
                    aria-label={t(inviteCount === 1 ? "moim_home_invites_banner_one" : "moim_home_invites_banner", { count: inviteCount })}
                    className={`${moimCls.badge} ${moimCls.cardMetaBadge} ${moimCls.badgeGreen} relative before:absolute before:-inset-x-1 before:-inset-y-[13px] before:content-['']`}
                    data-moim-home-invites-badge=""
                  >
                    {t("moim_home_invites_badge", { count: inviteCount })}
                  </Link>
                ) : null}
              </span>
            </div>
            {mine.length > 0 ? (
              <div className={moimCls.mineRow}>
                {mineView.items.map((m) => (
                  <MoimMineItem key={m.id} moim={m} />
                ))}
              </div>
            ) : (
              <div className={`${moimCls.mineRow} items-center`}>
                <p className="text-[13px] text-sam-muted">{t("moim_home_mine_empty")}</p>
              </div>
            )}
          </section>
        ) : null}

        {/* R5 B1: 나간 모임·종료 모임에 남긴 내 글·댓글·사진을 지우는 길 (모임 페이지를 열 수 없을 때의 유일한 길) */}
        {memberShape ? (
          <Link
            href={moimRoutes.myContent()}
            className={moimCls.myContentRow}
            data-testid="moim-home-my-content-link"
          >
            <span>{t("moim_my_content_title")}</span>
            <ChevronRight aria-hidden className="h-4 w-4 shrink-0" />
          </Link>
        ) : null}


        <section ref={setListSwipeable} className="will-change-transform touch-pan-y min-w-0">
          <div className={moimCls.sectionHead}>
            <h2 className={moimCls.sectionTitle}>
              {!listReady && rememberedTitle
                ? rememberedTitle
                : list.allRegions
                  ? t("moim_home_all_regions_title")
                  : moimLocalTitle(list.cityLabel, t)}
            </h2>
            <span className={moimCls.sectionLink}>{t("moim_home_sort_recent")}</span>
          </div>
          {categories && categories.length === 0 && !categoriesFailed ? (
            <p className={`${moimCls.noticeInfo} mx-4 mb-2`}>{t("moim_home_categories_preparing_body")}</p>
          ) : null}
          {/* R5 B20: 카테고리가 아직 없으면 「첫 모임을 만들어 보세요」 대신 「아직 우리 동네에 모임이 없어요」 */}
          <MoimLocalList list={list} emptyKey={moimLocalEmptyKey(categories)} category={shapeCategory} />
        </section>
      </div>

      <button
        type="button"
        onClick={onCreate}
        className={`fixed right-4 ${MAIN_BOTTOM_NAV_FAB_BOTTOM_CLASS} ${MAIN_BOTTOM_NAV_FAB_SECTOR_Z_CLASS} inline-flex min-h-[length:var(--sam-tap-min)] items-center gap-1.5 rounded-full bg-sam-primary px-4 py-2.5 text-[14px] font-bold text-sam-on-primary shadow-lg active:bg-sam-primary-hover`}
      >
        <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden />
        {t("moim_home_create_cta")}
      </button>
    </div>
  );
}

/** R5 B20: 동네 모임 빈 문구 — 카테고리 0개(만들 수 없음)면 만들기 권유 문구를 쓰지 않는다 */
export function moimLocalEmptyKey(categories: readonly MoimCategoryDto[] | null): "moim_home_local_empty" | "moim_home_local_empty_preparing" {
  return categories && categories.length === 0 ? "moim_home_local_empty_preparing" : "moim_home_local_empty";
}
