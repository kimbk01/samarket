"use client";

import { useState } from "react";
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
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";
import { resolveHomeFirstFoldPresence, type HomeFirstFoldPresence } from "@/lib/home/home-first-fold-shape";
import { defaultHomeFirstFoldShape, homeFirstFoldMemory } from "@/lib/home/home-first-fold-memory";
import type { HomeLayoutConfig } from "@/lib/home/home-layout-contract";
import { resolveHomeTopAreas } from "@/lib/home/home-top-areas";
import { useHubPublicConfig } from "@/lib/hub/hub-public-config.client";
import { dibayDomainChromeElementPropsForId } from "@/lib/ui/dibay-domain-chrome";
import { samTier1HeaderIconCluster } from "@/lib/ui/tier1-header-icon";
import { readRememberedHomeV2AdminViewer, readRememberedHomeV2Preset } from "@/lib/home/home-v2-preset-memory";
import { homeDesignShowsV2, homeV2BgKey, homeV2HeaderColor, homeV2HeaderInk } from "@/lib/home/home-v2-hero-contract";

/**
 * 자리 칸 구성 — 공개 설정 묶음의 홈 구성(DB 값)이 있으면 실제 홈과 같은 함수로, 없으면(모름) 기기 기억 · 기본 모양.
 * 오류로 생긴 기본값(`source: "default"`)은 「모름」으로 본다(남은 위험 설계 판 2 §7-1-1).
 */
export function resolveHomeHubFirstFoldPresence(
  config: { source: "db" | "default"; config: HomeLayoutConfig } | null | undefined,
  stored: (HomeFirstFoldPresence & { member: boolean }) | null,
  member: boolean
): HomeFirstFoldPresence {
  if (config && config.source === "db") return resolveHomeFirstFoldPresence(config.config, member);
  const shape = stored ?? defaultHomeFirstFoldShape(member);
  const services = shape.services && shape.tiles > 0;
  return {
    banner: shape.banner,
    services,
    telring: shape.telring,
    info: shape.info,
    /** 「내 진행 중」 = 회원이면 칸 자리(E-5) */
    my: shape.my && member,
    tiles: services ? shape.tiles : 0,
    address: shape.address,
  };
}

/**
 * HOME 첫 화면 자리 — 하단 탭 뼈대(`BottomNavHubSkeleton`)가 부르는 **하나뿐인** 홈 대기 그림
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` H1·H5·H6·H7·H9·C7 · 남은 위험 설계 판 2 §2-E-1·E-3·E-5·§7-2-5).
 *
 * - 실제 홈(`HomeScreen`)과 같은 틀: `.home-r3`(컨테이너 `homer3` — 600·1024 기준이 같게 적용) → 머리줄 `.home-r3-hdr`
 *   (상태바 안전영역 + 58px · 태블릿 66px — 홈은 셸 머리글이 없어 이 부품이 직접 그린다) → `.home-r3-wrap` → `.home-r3-top`
 *   (칸 배치 = `resolveHomeTopAreas`, 홈과 같은 DOM 순서: 정보 띠 → 배너 → 서비스 → 구분선 → telRING → 내 진행 중).
 * - 칸 켬/끔·서비스 칸 수·주소 알약 = 공개 설정 묶음(`useHubPublicConfig().home`)을 실제 홈과 **같은 함수**
 *   (`resolveHomeFirstFoldPresence`)로 계산한다. 묶음을 모를 때만 이 계정의 지난 홈 모양(`homeFirstFoldMemory`) · 기본 모양.
 * - 회원/손님 모양 = 로그인 쿠키(`useLoginCookieGuestHint`) — 서버 문서 첫 그림·홈 화면의 확인 중 모양과 같은 판정.
 * - 「내 진행 중」 = 회원이면 늘 자리, 줄 모양만 지난 기억(없으면 회색 한 줄) — 칸 높이는 고정(E-5).
 * - 각 칸 대기 그림은 홈 화면 자신의 대기 그림과 같은 부품(`HomeFirstFoldParts`·`HomeTelringPlaceholder`)이다.
 * - 홈은 `loading.tsx` 를 두지 않는다: `/` 는 `(main)` 바로 아래라 `loading.tsx` 를 두면 모든 하위 화면의 대기 그림이 되고,
 *   `/home` 만 두면 두 주소가 다른 단계를 거친다. 홈 화면은 서버에서 바로 그려 자체 대기가 없다 → 뼈대 → 화면 2단계.
 */
export function HomeHubFirstFold() {
  const { t } = useI18n();
  const guest = useLoginCookieGuestHint();
  const member = !guest;
  const hub = useHubPublicConfig();
  const stored = homeFirstFoldMemory.useShape();
  const lastRun = useLastRunSnapshot();
  /** 꾸미기 묶음 = 지난번 홈이 서버 시각으로 정한 값(기기 시계로 판정하지 않음 — 설계 §2-1). 이 칸은 공개 설정이 기기에 있을 때만 그려져 서버 HTML 에 없다 */
  const [rememberedPreset] = useState(() => readRememberedHomeV2Preset());
  /** 「v2 관리자만」 — 지난 회원이 관리자였으면 v2 뼈대 */
  const [rememberedAdmin] = useState(() => readRememberedHomeV2AdminViewer());
  const presence = resolveHomeHubFirstFoldPresence(hub?.home, stored, member);
  /** 주소 = 홈 화면 확인 중과 같은 규칙: 지난 실행이 회원이면 그 주소 한 줄, 아니면 회색 칸 */
  const addressLine = member && lastRun?.member === true ? lastRun.addressLine?.trim() || null : null;
  const showServices = presence.services && presence.tiles > 0;
  const showMy = presence.my;
  const myKinds = stored?.myKinds ?? [];
  const topAreas = resolveHomeTopAreas({ ...presence, services: showServices, my: showMy });
  const shape = { ...presence, services: showServices };

  /** 홈 v2 — 실제 v2 와 같은 틀(초록 히어로 + 겹친 흰 카드 자리). 공개 설정 묶음이 DB 값으로 v2 라고 할 때만 */
  if (hub?.home?.source === "db" && homeDesignShowsV2(hub.home.config.design, member && rememberedAdmin)) {
    const v2 = hub.home.config.v2Hero;
    const look = v2.presets[rememberedPreset ?? v2.activePreset];
    return (
      <div
        className="hv2"
        aria-hidden
        data-home-first-fold
        data-home-design="v2"
        data-bg={homeV2BgKey(look)}
        data-ba="none"
        data-hdr-ink={homeV2HeaderInk(homeV2HeaderColor(look))}
        style={{ ["--hv2-hc" as string]: homeV2HeaderColor(look) }}
      >
        <div className="hv2-sticky">
          <div className="hv2-hdr" style={{ paddingTop: "calc(var(--safe-top, 0px) + 10px)" }}>
            <span className="hv2-logo">
              diba<em>Y</em>
            </span>
          </div>
        </div>
        <div className="hv2-hero" />
        <div className="hv2-wrap">
          <div className="hv2-me" style={{ minHeight: member ? 210 : 260 }}>
            <span className="hv2-skel" style={{ width: "40%", height: 18 }} />
          </div>
        </div>
      </div>
    );
  }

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
                <HomeMyActivityPending kinds={myKinds} />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
