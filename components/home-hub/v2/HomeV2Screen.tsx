"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, MapPin } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { HomeV2Card } from "@/components/home-hub/v2/HomeV2Card";
import { HomeV2Hero } from "@/components/home-hub/v2/HomeV2Hero";
import { YoutubeMark, YoutubeNewsCards } from "@/components/news/YoutubeNewsCards";
import { useOwnerHubBadgeTabUnreadCount } from "@/lib/chats/use-owner-hub-badge-total";
import { useTelringChatBadgeDisplayCount } from "@/components/layout/use-bottom-nav-chat-badge-seed";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import { HOME_MENU_CATALOG, type HomeLayoutConfig, type HomeMenuKey } from "@/lib/home/home-layout-contract";
import { resolveHomeV2Look, type HomeV2IconSlot } from "@/lib/home/home-v2-hero-contract";
import { rememberHomeV2Preset } from "@/lib/home/home-v2-preset-memory";
import { loungeServiceEntryHref, type LoungeServiceId } from "@/lib/lounge/lounge-service-nav";
import { noteTradeMarketplaceEntryNavigation } from "@/lib/trade/location/trade-marketplace-entry-scope";
import { orderYoutubeNewsForLang, YOUTUBE_NEWS_HOME_MAX, type YoutubeNewsItem } from "@/lib/news/youtube-news-contract";
import type { Profile } from "@/lib/types/profile";

/** 아이콘 칸 → 라운지 메뉴 (홈 v1 서비스 칸과 같은 진입 규칙) */
const SLOT_LOUNGE: Partial<Record<HomeV2IconSlot, LoungeServiceId>> = { philife: "community", trade: "trade", moim: "moim" };

/**
 * 앱 홈 v2 (히어로 홈) — 시안 v12 (Owner 「그래 이부분으로 진행」 2026-12-05) · 설계 §2-3.
 * 위에서 아래로: ① 히어로(머리줄·문구·사람 그림·아이콘 5개) ② 겹친 흰 카드 + 팔기 탭 ③ 날씨·환율(기존 정보 띠 그대로)
 * ④ 오늘 영상 뉴스(유튜브) ⑤ 우리 동네 새 글(기존 홈 피드 그대로). 아이콘 목적지·뱃지는 고정, 비회원은 못 누르고 뱃지 없음.
 */
export function HomeV2Screen({
  layout,
  memberProfile,
  memberPending,
  headerMember,
  addressLabel,
  addressPending,
  onOpenAddress,
  bell,
  showLogin,
  newsItems,
  infoStrip,
  feed,
  refreshSeq,
  ptrSlot,
  pullHost,
  now,
}: {
  layout: HomeLayoutConfig;
  memberProfile: Profile | null;
  memberPending: boolean;
  headerMember: boolean;
  addressLabel: string | null;
  addressPending: ReactNode;
  onOpenAddress: () => void;
  bell: ReactNode;
  showLogin: boolean;
  newsItems: YoutubeNewsItem[];
  infoStrip: ReactNode;
  feed: ReactNode;
  refreshSeq: number;
  ptrSlot: ReactNode;
  pullHost: ReactNode;
  now: number;
}) {
  const { t, language } = useI18n();
  const router = useRouter();
  const isMember = !!memberProfile;
  /** 머리줄이 붙었는지 — 맨 위 1px 표시가 화면 밖으로 나가면 붙은 것(그때만 머리줄에 색) */
  const stuckProbe = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = stuckProbe.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([e]) => {
        // 숨겨진 채 유지(크기 0)일 때는 판정하지 않음 · 표시가 위로 나갔을 때만 붙음(아래로 밀려난 것은 붙음 아님)
        if (!e || e.boundingClientRect.width === 0) return;
        setStuck(!e.isIntersecting && e.boundingClientRect.top < (e.rootBounds?.top ?? 0));
      },
      { threshold: 0 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const { look, presetId } = useMemo(() => resolveHomeV2Look(layout.v2Hero, now), [layout.v2Hero, now]);
  /** 첫 화면 뼈대가 같은 묶음으로 그리도록 기억 (서버 시각으로 정한 값) */
  useEffect(() => {
    rememberHomeV2Preset(presetId);
  }, [presetId]);

  /** 뱃지 = 하단 메뉴와 같은 값 (telRING = 하단 telRING 탭 숫자 · DIPICK = 하단 DIPICK 탭) */
  const chatBadge = useTelringChatBadgeDisplayCount();
  const storesBadge = useOwnerHubBadgeTabUnreadCount("stores");
  const badges = isMember ? { chat: chatBadge, stores: storesBadge } : {};

  const openSlot = useCallback(
    (slot: HomeV2IconSlot) => {
      const key: HomeMenuKey = slot;
      const lounge = SLOT_LOUNGE[slot];
      const href = lounge ? loungeServiceEntryHref(lounge) : HOME_MENU_CATALOG[key].href;
      if (lounge === "trade") noteTradeMarketplaceEntryNavigation(href);
      router.push(href);
    },
    [router]
  );

  const items = useMemo(
    () => orderYoutubeNewsForLang(newsItems, language === "ko" ? "ko" : "en").slice(0, YOUTUBE_NEWS_HOME_MAX),
    [newsItems, language]
  );

  const header = (
    <div className="hv2-hdr" data-home-header>
      <span className="hv2-logo" aria-label="dibaY">
        diba<em>Y</em>
      </span>
      {layout.header.showAddress ? (
        <button type="button" className="home-press hv2-addr" aria-label={t("home_address_change_aria")} onClick={onOpenAddress} data-home-address>
          <MapPin className="h-[15px] w-[15px] shrink-0" strokeWidth={2.2} aria-hidden />
          {addressLabel == null ? addressPending : <span data-home-address-line>{addressLabel}</span>}
          <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} aria-hidden />
        </button>
      ) : (
        <span className="ml-auto" />
      )}
      {headerMember ? <span className="hv2-hdr-btn [&_svg]:text-white" data-popup-anchor="notifications">{bell}</span> : null}
      {showLogin ? (
        <button
          type="button"
          className="home-press hv2-login ml-1"
          onClick={() => void requireAuthAction("sign_in", () => undefined, { next: "/home" })}
          data-home-login
        >
          {t("home_sign_in")}
        </button>
      ) : null}
    </div>
  );

  return (
    <div
      className="hv2"
      data-home-screen
      data-home-design="v2"
      data-bg={look.background.kind === "photo" ? "photo" : look.background.color}
      data-ba={look.backgroundMotion}
      data-ia={look.iconMotion}
      data-hl={look.marketHighlight ? "on" : "off"}
    >
      {pullHost}
      {/* 머리줄 1단 고정 (Owner 「상단 1단 해더 부분은 고정 스티키 기능을 유지」 2026-12-05) — 히어로(overflow 숨김) 밖에서
          본문 스크롤 맨 위에 붙인다(v1 `.home-r3-hdr` 와 같은 방식). 히어로는 같은 높이만큼 위로 당겨 머리줄 뒤에 깐다. */}
      <div ref={stuckProbe} className="hv2-stuck-probe" aria-hidden />
      <div className="hv2-sticky" data-stuck={stuck ? "1" : undefined}>
        {header}
      </div>
      <div className="relative hv2-under-hdr">
        <HomeV2Hero
          look={look}
          presetId={presetId}
          header={<div className="hv2-hdr-space" aria-hidden />}
          canOpen={isMember}
          badges={badges}
          onOpen={openSlot}
          language={language}
        />
        <div className="absolute inset-x-0 z-[8]" style={{ top: "calc(var(--safe-top, 0px) + 58px)" }}>
          {ptrSlot}
        </div>
      </div>
      <div className="hv2-wrap">
        <HomeV2Card
          look={look}
          language={language}
          memberProfile={memberProfile}
          pending={memberPending}
          unreadChats={chatBadge}
          refreshSeq={refreshSeq}
        />
        {/* 기존 홈 칸(정보 띠·피드)은 기존 틀(`.home-r3` 컨테이너) 안에서 그린다 — 600 기준 모양이 같게 */}
        <div className="home-r3 hv2-r3 hv2-info" data-home-v2-info>
          {infoStrip}
        </div>
        {items.length > 0 ? (
          <section className="hv2-sec" data-home-v2-news>
            <div className="hv2-sh">
              <b>
                <YoutubeMark />
                {t("news_youtube_title")}
              </b>
              <small>{t("news_youtube_tap_to_play")}</small>
            </div>
            <YoutubeNewsCards items={items} />
          </section>
        ) : null}
        <section className="hv2-sec home-r3 hv2-r3" data-home-v2-feed>
          <div className="home-r3-wrap">{feed}</div>
        </section>
      </div>
    </div>
  );
}
