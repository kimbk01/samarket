"use client";

import { ChevronDown, MapPin, Search } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  HomeAddressPendingBar,
  HomeBannerPending,
  HomeHeaderBrand,
  HomeInfoStripPending,
  HomeMyActivityPending,
  HomeServiceCardsPending,
} from "@/components/home-hub/HomeFirstFoldParts";
import { HomeTelringPlaceholder } from "@/components/home-hub/HomeTelringFrame";
import { useLastRunSnapshot } from "@/hooks/use-last-run-snapshot";
import { useAccountIsGuestHint } from "@/lib/home/account-shape-memory";
import { defaultHomeFirstFoldShape, homeFirstFoldMemory, type HomeFirstFoldShape } from "@/lib/home/home-first-fold-memory";
import { resolveHomeTopAreas } from "@/lib/home/home-top-areas";
import { dibayDomainChromeElementPropsForId } from "@/lib/ui/dibay-domain-chrome";
import { samTier1HeaderIconCluster } from "@/lib/ui/tier1-header-icon";

/**
 * HOME 첫 화면 자리 — 하단 탭 뼈대(`BottomNavHubSkeleton`)가 부르는 **하나뿐인** 홈 대기 그림
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` H1·H5·H6·H7·H9·C7 · Owner 「승인, 구현」 2026-12-05).
 *
 * - 실제 홈(`HomeScreen`)과 같은 틀: `.home-r3`(컨테이너 `homer3` — 600·1024 기준이 같게 적용) → 머리줄 `.home-r3-hdr`
 *   (상태바 안전영역 + 58px · 태블릿 66px — 홈은 셸 머리글이 없어 이 부품이 직접 그린다) → `.home-r3-wrap` → `.home-r3-top`
 *   (칸 배치 = `resolveHomeTopAreas`, 홈과 같은 DOM 순서: 정보 띠 → 배너 → 서비스 → 구분선 → telRING → 내 진행 중).
 * - 칸 구성·서비스 칸 수·「내 진행 중」 줄·회원 머리줄 여부 = 이 기기에서 이 계정이 마지막으로 본 홈(`homeFirstFoldMemory`).
 *   기억이 없으면 코드 기본 구성 + 로그인 쿠키 유무. 로그아웃하면 손님 모양.
 * - 각 칸 대기 그림은 홈 화면 자신의 대기 그림과 같은 부품(`HomeFirstFoldParts`·`HomeTelringPlaceholder`)이다.
 * - 홈은 `loading.tsx` 를 두지 않는다: `/` 는 `(main)` 바로 아래라 `loading.tsx` 를 두면 모든 하위 화면의 대기 그림이 되고,
 *   `/home` 만 두면 두 주소가 다른 단계를 거친다. 홈 화면은 서버에서 바로 그려 자체 대기가 없다 → 뼈대 → 화면 2단계.
 */
export function HomeHubFirstFold() {
  const { t } = useI18n();
  const guestHint = useAccountIsGuestHint();
  const stored = homeFirstFoldMemory.useShape();
  const lastRun = useLastRunSnapshot();
  /** 쿠키 모름(서버) = 회원 자리 — 홈 화면도 확인 중에는 회원 칸 자리를 지킨다 */
  const shape: HomeFirstFoldShape = stored ?? defaultHomeFirstFoldShape(guestHint !== true);
  const member = shape.member && guestHint !== true;
  const addressLine = member ? lastRun?.addressLine?.trim() || null : null;
  const showServices = shape.services && shape.tiles > 0;
  /** 「내 진행 중」 = 회원만 (홈 화면 `showMy` 와 같은 조건) */
  const showMy = shape.my && member && shape.myKinds.length > 0;
  const topAreas = resolveHomeTopAreas({ ...shape, services: showServices, my: showMy });

  return (
    <div className="home-r3 home-r3--ph" aria-hidden data-home-first-fold>
      <header className="home-r3-hdr" {...dibayDomainChromeElementPropsForId("home")}>
        <div style={{ paddingTop: "var(--safe-top, 0px)" }}>
          <div className="home-r3-hdr-row">
            <HomeHeaderBrand />
            <span className="home-r3-hdr-div" />
            {shape.address ? (
              <span className="home-r3-loc">
                <MapPin className="h-4 w-4 shrink-0 text-[#1C7A3A]" strokeWidth={2.4} />
                {member ? (
                  addressLine ? (
                    <span className="min-w-0 truncate">{addressLine}</span>
                  ) : (
                    <HomeAddressPendingBar />
                  )
                ) : (
                  <span className="min-w-0 truncate">{t("home_address_all")}</span>
                )}
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#555]" strokeWidth={2.4} />
              </span>
            ) : null}
            <span className="home-r3-hdr-div home-r3-hdr-div--t" />
            <span className="home-r3-hdr-fill" />
            <span className="home-r3-search">
              <Search className="h-[20px] w-[20px] shrink-0" strokeWidth={2.2} />
              <span className="home-r3-search-label">{t("home_search_placeholder")}</span>
            </span>
            <div className={samTier1HeaderIconCluster}>
              {member ? <span className="inline-block h-10 w-10" data-home-bell-pending /> : null}
            </div>
            {!member ? (
              <span className="home-r3-login inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full bg-sam-primary px-4 text-[13.5px] font-bold text-white">
                {t("home_sign_in")}
              </span>
            ) : null}
          </div>
        </div>
      </header>
      <div className="home-r3-wrap">
        {topAreas ? (
          <div
            className="home-r3-top"
            style={{ ["--home-areas" as string]: topAreas.areas, ["--home-cols" as string]: topAreas.cols }}
          >
            {shape.info ? (
              <div className="home-r3-cell home-r3-cell--info">
                <HomeInfoStripPending />
              </div>
            ) : null}
            {shape.banner ? (
              <div className="home-r3-cell home-r3-cell--banner home-r3-banner">
                <HomeBannerPending />
              </div>
            ) : null}
            {showServices ? (
              <div className="home-r3-cell home-r3-cell--svc">
                <HomeServiceCardsPending tiles={shape.tiles} />
              </div>
            ) : null}
            {topAreas.hasRule ? <span className="home-r3-rule" /> : null}
            {shape.telring ? (
              <div className="home-r3-cell home-r3-cell--ring">
                <HomeTelringPlaceholder />
              </div>
            ) : null}
            {showMy ? (
              <div className="home-r3-cell home-r3-cell--my">
                <HomeMyActivityPending kinds={shape.myKinds} />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
