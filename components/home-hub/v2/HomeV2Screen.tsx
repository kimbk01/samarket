"use client";

import { useCallback, useEffect, useMemo, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, MapPin } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { HomeV2Card } from "@/components/home-hub/v2/HomeV2Card";
import { HomeV2Feed } from "@/components/home-hub/v2/HomeV2Feed";
import { HomeV2Hero } from "@/components/home-hub/v2/HomeV2Hero";
import type { HomeRotationCtl } from "@/components/home-hub/use-home-rotation";
import { useOwnerHubBadgeTabUnreadCount } from "@/lib/chats/use-owner-hub-badge-total";
import { useTelringChatBadgeDisplayCount } from "@/components/layout/use-bottom-nav-chat-badge-seed";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import { HOME_MENU_CATALOG, type HomeLayoutConfig, type HomeMenuKey } from "@/lib/home/home-layout-contract";
import {
  homeV2BgKey,
  homeV2HeaderColor,
  homeV2HeaderInk,
  resolveHomeV2Look,
  type HomeV2IconSlot,
  type HomeV2PresetId,
} from "@/lib/home/home-v2-hero-contract";
import { rememberHomeV2Preset } from "@/lib/home/home-v2-preset-memory";
import { loungeServiceEntryHref, type LoungeServiceId } from "@/lib/lounge/lounge-service-nav";
import { noteTradeMarketplaceEntryNavigation } from "@/lib/trade/location/trade-marketplace-entry-scope";
import { orderYoutubeNewsForLang, YOUTUBE_NEWS_HOME_MAX, type YoutubeNewsItem } from "@/lib/news/youtube-news-contract";
import type { Profile } from "@/lib/types/profile";

/** 아이콘 칸 → 라운지 메뉴 (홈 v1 서비스 칸과 같은 진입 규칙) */
const SLOT_LOUNGE: Partial<Record<HomeV2IconSlot, LoungeServiceId>> = { philife: "community", trade: "trade", moim: "moim" };

/**
 * 앱 홈 v2 — 시안 v14 (Owner 「구현해」 2026-12-05) · 설계 `docs/design/home-v2-redo-design-2026-12-05.md`.
 * 위에서 아래로: ① 머리줄(항상 불투명 · 1단 고정 · 색 = 배경 맨 위 색 · 당겨서 새로고침 표시도 이 안) ② 히어로(머리줄 아래)
 * ③ 겹친 흰 카드(1행 포인트·CREW REP / 2행 통화·마켓·배달) + 팔기 탭 ④ 날씨·환율 ⑤ 오늘 영상 뉴스 ⑥ 방금 올라온 마켓 상품 ⑦ 우리 동네 새 글.
 * 좌우 여백 휴대폰 12 · ≥700 24 · ≥980 40 — 모든 칸이 같은 시작선·끝선. 아이콘 목적지·뱃지는 고정, 비회원은 못 누르고 뱃지 없음.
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
  rot,
  refreshSeq,
  showFeed,
  ptrSlot,
  pullHost,
  now,
  preview = false,
  previewPreset = null,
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
  rot: HomeRotationCtl | null;
  refreshSeq: number;
  /** 어드민 「홈 구성」 피드 칸 켜짐 — 끄면 마켓·동네 새 글을 그리지 않는다(v1 과 같은 설정) */
  showFeed: boolean;
  ptrSlot: ReactNode;
  pullHost: ReactNode;
  now: number;
  /** 어드민 미리보기(`/home?homePreview=1`) — 기기 기억을 남기지 않는다 */
  preview?: boolean;
  /** 어드민 미리보기에서 보고 있는 꾸미기 묶음 — 기간과 무관하게 그 묶음으로 그린다 */
  previewPreset?: HomeV2PresetId | null;
}) {
  const { t, language } = useI18n();
  const router = useRouter();
  const isMember = !!memberProfile;
  const { look, presetId } = useMemo(
    () => (previewPreset ? { presetId: previewPreset, look: layout.v2Hero.presets[previewPreset] } : resolveHomeV2Look(layout.v2Hero, now)),
    [layout.v2Hero, now, previewPreset]
  );
  /** 첫 화면 뼈대가 같은 묶음으로 그리도록 기억 (서버 시각으로 정한 값) */
  useEffect(() => {
    if (!preview) rememberHomeV2Preset(presetId);
  }, [presetId, preview]);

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

  const headerColor = homeV2HeaderColor(look);
  const photo = look.background.kind === "photo" ? look.background.url : null;

  return (
    <div
      className="hv2"
      data-home-screen
      data-home-design="v2"
      data-bg={homeV2BgKey(look)}
      data-ia={look.iconMotion}
      data-hl={look.marketHighlight ? "on" : "off"}
      data-hdr-ink={homeV2HeaderInk(headerColor)}
      style={{
        ["--hv2-hc" as string]: headerColor,
        ...(photo ? { ["--hv2-hero-bg" as string]: `linear-gradient(rgba(0,0,0,.35),rgba(0,0,0,.45)), url("${photo}") center/cover` } : {}),
      }}
    >
      {pullHost}
      {/* 머리줄 1단 고정 · 항상 불투명 (Owner 2026-12-05 「상단 1단 해더 부분은 고정 스티키」) — 히어로는 이 아래에서 시작 */}
      <div className="hv2-sticky" data-home-v2-header>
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
          {headerMember ? <span className="hv2-hdr-btn" data-popup-anchor="notifications">{bell}</span> : null}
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
        {/* 당겨서 새로고침 표시 — 머리줄 안(설계 §3-2) */}
        <div className="hv2-ptr">{ptrSlot}</div>
      </div>
      <HomeV2Hero look={look} presetId={presetId} canOpen={isMember} badges={badges} onOpen={openSlot} language={language} />
      <div className="hv2-wrap">
        <HomeV2Card look={look} language={language} memberProfile={memberProfile} pending={memberPending} refreshSeq={refreshSeq} />
        <div className="home-r3 hv2-r3 hv2-info" data-home-v2-info>
          {infoStrip}
        </div>
        <HomeV2Feed layout={layout} news={items} rot={rot} refreshSeq={refreshSeq} showFeed={showFeed} />
      </div>
    </div>
  );
}
