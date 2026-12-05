"use client";

import { loungeServiceEntryHref, type LoungeServiceId } from "@/lib/lounge/lounge-service-nav";
import { noteTradeMarketplaceEntryNavigation } from "@/lib/trade/location/trade-marketplace-entry-scope";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, MapPin, Search } from "lucide-react";
import { openGlobalSearchFromHere } from "@/lib/search/global/global-search-navigation-ssot";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { Tier1NotificationAnchor } from "@/components/notifications/Tier1NotificationAnchor";
import { samTier1HeaderIconCluster } from "@/lib/ui/tier1-header-icon";
import { dibayDomainChromeElementPropsForId } from "@/lib/ui/dibay-domain-chrome";
import { DibayPtrSlot } from "@/components/ptr/DibayPtrSlot";
import { useClientMembershipRecoveryFailed, useClientMembershipState } from "@/hooks/use-client-membership-state";
import { useRepresentativeAddressLine } from "@/hooks/use-representative-address-line";
import { useLastRunSnapshot } from "@/hooks/use-last-run-snapshot";
import { updateLastRunSnapshot } from "@/lib/startup/last-run-snapshot";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import {
  HOME_MENU_CATALOG,
  normalizeHomeLayout,
  resolveAudienceBanners,
  resolveVisibleHomeSections,
  type HomeLayoutConfig,
  type HomeMenuKey,
} from "@/lib/home/home-layout-contract";
import { HOME_V2_PRESET_IDS, homeDesignShowsV2, type HomeV2PresetId } from "@/lib/home/home-v2-hero-contract";
import { readRememberedHomeV2AdminViewer, rememberHomeV2AdminViewer } from "@/lib/home/home-v2-preset-memory";
import { HOME_PREVIEW_MESSAGE, HOME_PREVIEW_READY_MESSAGE } from "@/lib/home/home-preview-bridge";
import { isDibayHomePreviewFrame } from "@/lib/device/dibay-preview-device";
import type { HomeCatalog } from "@/lib/home/home-catalog-types";
import { addHomePullRefreshHandler, homePtrStore } from "@/lib/home/home-pull-refresh-store";
import { HomePullRefreshHost } from "@/components/home-hub/HomePullRefreshHost";
import { HomeBanner } from "@/components/home-hub/HomeBanner";
import dynamic from "next/dynamic";
import { HomeServiceCards } from "@/components/home-hub/HomeServiceCards";
import { HomeInfoStrip } from "@/components/home-hub/HomeInfoStrip";
import { HomeTelringPlaceholder } from "@/components/home-hub/HomeTelringFrame";
import { HomeMyActivity } from "@/components/home-hub/HomeMyActivity";
import { HomeRateCalcStandalone } from "@/components/home-hub/HomeRateCalcSheet";
import { homePressDelegate, homePressFeedback, homePressPointerDown, prewarmHomePressFeedback } from "@/lib/ui/home-press-feedback";
import { resolveHomeTopAreas } from "@/lib/home/home-top-areas";
import { homeFirstFoldMemory, type HomeMyActivityKind } from "@/lib/home/home-first-fold-memory";
import { HomeAddressPendingBar, HomeHeaderBrand } from "@/components/home-hub/HomeFirstFoldParts";
import { resolveHomeFirstFoldPresence } from "@/lib/home/home-first-fold-shape";
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";
import { patchHubPublicConfig, readHubPublicConfig } from "@/lib/hub/hub-public-config.client";

/** ④ telRING 최근 통화 — 통화 모듈을 쓰므로 홈 첫 그림과 나눠 불러온다(불러오는 동안 같은 제목 + 회색 줄) */
const HomeTelringRecent = dynamic(
  () => import("@/components/home-hub/HomeTelringRecent").then((m) => m.HomeTelringRecent),
  { ssr: false, loading: () => <HomeTelringPlaceholder /> }
);
import { HomeNoticeLine } from "@/components/home-hub/HomeNoticeLine";
import { HomeDiscoverFeed } from "@/components/home-hub/HomeDiscoverFeed";
import { useHomeRotation } from "@/components/home-hub/use-home-rotation";
import { HomeV2Screen } from "@/components/home-hub/v2/HomeV2Screen";
import type { YoutubeNewsItem, YoutubeNewsPublicPayload } from "@/lib/news/youtube-news-contract";

/**
 * 앱 홈 `/`·`/home` — 슈퍼앱 개편 (Owner 「제안대로 승인」 2026-11-26 · `docs/design/home-superapp-redesign-design-2026-11-26.md`,
 * 이전 홈 시안 v4 2026-11-14).
 * 머리글 → ① 정보 띠(환율·날씨) → ② 배너(한 장씩 화면 폭) → ③ 서비스 8칸 → ④ telRING → ⑤ 내 진행 중(회원) → ⑥ 공지 → ⑦ 피드.
 * 홈 칸 폭 600 이상 = 2열 정확히 반반(1행 배너|서비스 · 2행 telRING|정보 띠+내 진행 중), 같은 행 같은 높이.
 * 바뀌는 때 = 당겨서 새로고침·재접속만(`useHomeRotation`). 비로그인: 읽기 가능, 개인 기능 = 기존 로그인 안내, 배달 = S-07.
 */

/** 홈 서비스 칸 → 라운지 메뉴 */
const HOME_MENU_LOUNGE_SERVICE: Partial<Record<HomeMenuKey, LoungeServiceId>> = {
  philife: "community",
  trade: "trade",
  moim: "moim",
};

/** 서버−기기 시각 차이 — 문서(앱 실행)당 첫 홈에서 한 번 잰다 (홈 v2 꾸미기 기간 판정용) */
let homeServerClockOffset: number | null = null;
const noClockSubscribe = () => () => undefined;
/** 어드민 미리보기(`/home?homePreview=1`, 어드민 화면 iframe) 여부 — 서버·hydration 은 false */
const readHomePreviewFlag = () => isDibayHomePreviewFrame();

export function HomeScreen({
  initialLayout,
  initialLayoutMeta = null,
  initialCatalog,
  initialNews = [],
  initialServerNow,
}: {
  /** 홈 v2 「오늘 영상 뉴스」 — 서버가 v2 일 때만 채운다 */
  initialNews?: YoutubeNewsItem[];
  /** 서버가 그린 시각 — 홈 v2 꾸미기 기간 판정 기준 */
  initialServerNow?: number;
  initialLayout: HomeLayoutConfig;
  /** 서버 구성의 출처·판 — 첫 화면 자리용 공개 설정(`hub-public-config`)을 고치는 데만 쓴다 */
  initialLayoutMeta?: { source: "db" | "default"; revision: string | null } | null;
  initialCatalog: HomeCatalog;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const membership = useClientMembershipState("home-screen");
  const isMember = membership.status === "member";
  const isGuest = membership.status === "guest";
  const [layout, setLayout] = useState<HomeLayoutConfig>(initialLayout);
  const [catalog, setCatalog] = useState<HomeCatalog>(initialCatalog);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const address = useRepresentativeAddressLine();
  const { ctl: rot, init: initRotation, rotateNow } = useHomeRotation();

  /** 교체 저장값 읽기 = 그리기 전 — 배너가 첫 프레임부터 이번 배너로 보인다(감사 H3). 서버·하이드레이션 첫 그림은 카드 바탕만 */
  useLayoutEffect(() => {
    initRotation();
  }, [initRotation]);
  useEffect(() => {
    prewarmHomePressFeedback();
  }, []);
  const [rateCalcOpen, setRateCalcOpen] = useState(false);
  /**
   * 홈 v2 꾸미기 기간 판정 시각 = 서버 시각 (설계 §2-1). 서버 HTML 과 같은 값으로 그리고(hydration 일치),
   * 당겨서 새로고침 때는 「처음 잰 서버−기기 차이」를 더해 서버 시각으로 맞춘다 — 기기 시계가 틀려도 같은 묶음.
   */
  const [v2Now, setV2Now] = useState(() =>
    homeServerClockOffset != null ? Date.now() + homeServerClockOffset : (initialServerNow ?? 0)
  );
  /** 서버 HTML 을 이어받는(hydration) 첫 그림인지 — 그때의 서버 시각만 방금 잰 값이다(경로 캐시로 받은 값은 최대 5분 묵음) */
  const hydratingRender = useSyncExternalStore(noClockSubscribe, () => false, () => true);
  const fromServerHtml = useRef(hydratingRender);
  useEffect(() => {
    // 문서당 한 번, 서버 HTML 을 이어받은 홈에서만 잰다 — 다른 화면에서 시작해 넘어온 홈은 재지 않는다(묵은 시각 고정 방지)
    if (fromServerHtml.current && initialServerNow != null && homeServerClockOffset == null) homeServerClockOffset = initialServerNow - Date.now();
  }, [initialServerNow]);
  /** 시각 차이를 못 잰 홈(다른 화면에서 시작) — 붙을 때 받은 서버 시각에서 흐른 시간만큼 이어 간다 */
  const mountClock = useRef<{ server: number; device: number } | null>(null);
  useEffect(() => {
    if (initialServerNow != null && mountClock.current == null) mountClock.current = { server: initialServerNow, device: Date.now() };
  }, [initialServerNow]);
  useEffect(() => {
    if (refreshSeq <= 0) return;
    if (homeServerClockOffset != null) setV2Now(Date.now() + homeServerClockOffset);
    else if (mountClock.current) setV2Now(mountClock.current.server + (Date.now() - mountClock.current.device));
  }, [refreshSeq]);
  /** 「내 진행 중」 받은 줄 종류 — null = 아직 받기 전(그동안은 지난번 기억으로 자리, 감사 H5) */
  const [myKinds, setMyKinds] = useState<HomeMyActivityKind[] | null>(null);

  /**
   * 회원 확인 중 모양 = 로그인 쿠키 유무 하나 (남은 위험 설계 판 2 §7-2-5) — 서버·hydration 은 서버가 본 쿠키,
   * 그 뒤 브라우저 쿠키. 첫 화면 자리(`HomeHubFirstFold`)와 같은 판정이라 문서 첫 그림·뼈대·실제가 같은 칸 구성이다.
   */
  const guestHint = useLoginCookieGuestHint();
  const authCookieHint = !guestHint;
  const bannerAudienceMember: boolean | null = membership.status === "checking" ? authCookieHint : isMember;
  /**
   * 회원 확인 중이고 기기에 로그인 쿠키가 있으면(또는 아직 못 읽었으면) 회원 칸 자리를 지킨다 —
   * 비로그인 안내·비회원 기본 날씨를 먼저 그리지 않는다 (2026-11-26 Xiaomi 실측: 로그인 사용자에게 0.8초 로그인 안내).
   */
  const membershipRecoveryFailed = useClientMembershipRecoveryFailed();
  const memberPending = membership.status === "checking" && !membershipRecoveryFailed && authCookieHint;

  const reloadLayout = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch("/api/home/layout", { cache: "no-store", credentials: "include" });
      const data = (await res.json()) as { ok?: boolean; config?: HomeLayoutConfig; catalog?: HomeCatalog };
      if (!res.ok || !data.ok || !data.config) return false;
      setLayout(data.config);
      if (data.catalog) setCatalog(data.catalog);
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(
    () =>
      addHomePullRefreshHandler(async () => {
        homePressFeedback("refresh");
        const ok = await reloadLayout();
        rotateNow();
        setRefreshSeq((n) => n + 1);
        return ok ? "success" : "error";
      }),
    [reloadLayout, rotateNow]
  );

  /**
   * 홈 v2 판정 (설계 home-v2-redo §2) — v2 = 모두, v2_admin = 관리자(`privilegedAdmin`)만.
   * 회원 확인 중에는 이 기기의 지난 회원이 관리자였는지(기억)로 모양만 정하고, 확인되면 그 값으로 다시 정한다.
   */
  const previewRequested = useSyncExternalStore(noClockSubscribe, readHomePreviewFlag, () => false);
  const rememberedAdmin = useSyncExternalStore(noClockSubscribe, readRememberedHomeV2AdminViewer, () => false);
  const isAdmin = membership.status === "member" && membership.profile.privilegedAdmin === true;
  /** `?homePreview=1` 은 관리자만 — 주소만 붙여 「v2 관리자만」 화면을 보는 것을 막는다 */
  const preview = previewRequested && isAdmin;
  useEffect(() => {
    if (previewRequested || membership.status === "checking") return;
    rememberHomeV2AdminViewer(isAdmin);
  }, [previewRequested, membership.status, isAdmin]);
  /** 어드민 미리보기 — 어드민 화면이 보낸 저장 전 값(같은 출처 부모 창만)으로 그린다 */
  const [previewDraft, setPreviewDraft] = useState<{ layout: HomeLayoutConfig; preset: HomeV2PresetId | null } | null>(null);
  useEffect(() => {
    if (!preview) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const d = e.data as { type?: unknown; layout?: unknown; preset?: unknown } | null;
      if (!d || d.type !== HOME_PREVIEW_MESSAGE) return;
      const preset = (HOME_V2_PRESET_IDS as readonly string[]).includes(String(d.preset)) ? (d.preset as HomeV2PresetId) : null;
      setPreviewDraft({ layout: normalizeHomeLayout(d.layout), preset });
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: HOME_PREVIEW_READY_MESSAGE }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, [preview]);
  const viewLayout = previewDraft?.layout ?? layout;
  const showV2 =
    preview ||
    homeDesignShowsV2(
      viewLayout.design,
      membership.status === "member" ? isAdmin : membership.status === "checking" && authCookieHint && rememberedAdmin
    );
  /**
   * 홈 v2 「오늘 영상 뉴스」 — 첫 값은 서버가 넣고, 당겨서 새로고침 때 다시 받는다(공개 API · CDN 60초).
   * 어드민 미리보기는 저장된 디자인이 v1 이면 서버가 뉴스를 넣지 않으므로 처음 한 번 받는다.
   */
  const [news, setNews] = useState<YoutubeNewsItem[]>(initialNews);
  useEffect(() => {
    if (!showV2) return;
    if (refreshSeq <= 0 && !(preview && initialNews.length === 0)) return;
    let alive = true;
    void fetch("/api/public/youtube-news", { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as YoutubeNewsPublicPayload) : null))
      .catch(() => null)
      .then((j) => {
        if (alive && j?.ok) setNews(j.enabled ? j.items : []);
      });
    return () => {
      alive = false;
    };
  }, [refreshSeq, showV2, preview, initialNews.length]);

  const openMenu = useCallback(
    (k: HomeMenuKey) => {
      const m = HOME_MENU_CATALOG[k];
      /** 라운지 메뉴(정보 공유·마켓·모임) = 그 메뉴의 마지막 3단 탭 — 진입 단일 규칙 (라운지 머리글 5판 2026-11-28) */
      const lounge = HOME_MENU_LOUNGE_SERVICE[k];
      const href = lounge ? loungeServiceEntryHref(lounge) : m.href;
      if (!isMember && m.guestAuthAction) {
        void requireAuthAction(m.guestAuthAction, () => router.push(href), { next: href });
        return;
      }
      /** 하드락 CUT ENTRY-SCOPE — 기본 마켓 진입 주소면 동네 확인이 1회 다시 확인 */
      if (lounge === "trade") noteTradeMarketplaceEntryNavigation(href);
      router.push(href);
    },
    [isMember, router]
  );
  /**
   * 감사 H6 · 남은 위험 설계 판 2 §2-E-1: 회원 확인 중에는 로그인 쿠키 유무로 칸 구성을 정한다(쿠키 있음 = 회원 칸).
   * 칸 구성은 첫 화면 자리와 **같은 함수**(`resolveHomeFirstFoldPresence`)로 정한다.
   */
  const lastRun = useLastRunSnapshot();
  const firstFold = homeFirstFoldMemory.useShape();
  const membershipChecking = membership.status === "checking";
  const sectionsMember = membershipChecking ? authCookieHint : isMember;
  const sections = useMemo(() => resolveVisibleHomeSections(layout, !sectionsMember), [layout, sectionsMember]);
  const banners = useMemo(
    () => resolveAudienceBanners(layout, !(bannerAudienceMember ?? isMember)),
    [layout, bannerAudienceMember, isMember]
  );
  const presence = useMemo(() => resolveHomeFirstFoldPresence(layout, sectionsMember), [layout, sectionsMember]);
  /** v2 피드 칸 켜짐 — 미리보기는 저장 전 값(viewLayout) 기준 */
  const v2ShowFeed = useMemo(
    () => resolveVisibleHomeSections(viewLayout, !sectionsMember).includes("feed"),
    [viewLayout, sectionsMember]
  );

  const showBanner = presence.banner && banners.length > 0;
  const showServices = presence.services;
  const showInfo = presence.info;
  const showTelring = presence.telring;
  /** 내 진행 중 = 회원이면 늘 자리(E-5) — 0건이면 「없음」 한 줄. 받기 전 = 지난번 줄 종류로 대기 줄(H5) */
  const showMy = presence.my;
  const reserveMyKinds = myKinds == null ? (firstFold?.myKinds ?? null) : null;
  const topAreas = resolveHomeTopAreas({
    banner: showBanner,
    services: showServices,
    telring: showTelring,
    info: showInfo,
    my: showMy,
  });
  const serviceTiles = presence.tiles;

  /**
   * 첫 화면 자리용 공개 설정 고치기(남은 위험 설계 판 2 §7-1-2) — 서버가 준 홈 구성 판이 기기 저장값과 다르면 저장값을 고친다.
   * 새로 받지 않는다(이미 받은 서버 값만). 오류로 생긴 기본값(`source: "default"`)은 「모름」이라 쓰지 않는다.
   */
  const initialSource = initialLayoutMeta?.source ?? null;
  const initialRevision = initialLayoutMeta?.revision ?? null;
  useEffect(() => {
    if (initialSource !== "db") return;
    const stored = readHubPublicConfig()?.home ?? null;
    if (stored && stored.source === "db" && stored.revision === initialRevision) return;
    patchHubPublicConfig({ home: { source: "db", revision: initialRevision, config: initialLayout } });
  }, [initialSource, initialRevision, initialLayout]);

  /**
   * 앱 진입 v3 ① (실측 2026-11-17 삼성: 첫 그림 뒤 「전체 지역」→빈칸→실제 주소 3단계 · 알림 종이 늦게 끼어들어 자리 이동).
   * 회원 확인 중에는 비회원 문구를 먼저 그리지 않는다 — 같은 자리 회색 칸(비회원 확정이면 「전체 지역」, 회원이면 주소)으로
   * 한 번만 바뀐다. 알림 자리도 미리 비워 둬 머리줄이 밀리지 않는다.
   */
  /**
   * 앱 진입 실기 F3-a (2026-11-17 삼성: 주소 +1.1초 · 종 +1.3초): 같은 계정의 지난 실행 값으로 첫 그림부터 회원 머리줄
   * (주소 한 줄 · 종 자리)을 그린다. 서버·hydration 첫 렌더는 사진 없음(null) — 첫 클라이언트 커밋에서만 반영.
   * 확인 결과가 비회원이면 그때 비회원 머리줄로, 주소가 다르면 새 주소로 바뀐다.
   */
  const headerMember = isMember || (membershipChecking && lastRun?.member === true);
  const seededAddressLine = headerMember ? lastRun?.addressLine?.trim() || null : null;
  /**
   * 조회된 주소 한 줄. 회원 확정 직후 주소 훅이 아직 사용자 없이 만든 「준비됨·없음」일 수 있어(부팅 재시도 전),
   * 없음이면 지난 실행 줄을 계속 보인다(회원은 주소 필수 — MandatoryAddressGate). 다른 주소가 오면 그 주소로 바뀐다.
   */
  const liveAddressLine = !membershipChecking && address.status === "ready" ? address.line?.trim() || null : null;
  const headerPending = membershipChecking
    ? !seededAddressLine && authCookieHint
    : isMember && address.status === "loading" && !seededAddressLine;
  const addressLabel = headerPending
    ? null
    : headerMember
      ? (liveAddressLine ?? seededAddressLine ?? t("home_address_unset"))
      : t("home_address_all");

  /** F3-a 기록 — 회원 확정·주소 조회 성공 뒤 (계정 = 로그인 쿠키 · 확정 사용자 id 와 같을 때만 · 주소는 있는 줄만) */
  const memberProfileId = membership.status === "member" ? membership.profile.id : null;
  useEffect(() => {
    if (!memberProfileId) return;
    updateLastRunSnapshot({ member: true }, memberProfileId);
  }, [memberProfileId]);
  useEffect(() => {
    if (!memberProfileId || !liveAddressLine) return;
    updateLastRunSnapshot({ addressLine: liveAddressLine }, memberProfileId);
  }, [memberProfileId, liveAddressLine]);

  /**
   * 첫 화면 모양 기록(H1·H5) — 회원 확인이 끝나고 「내 진행 중」 받기도 끝난 뒤(또는 칸이 없을 때) 이 계정의 모양을 남긴다.
   * 하단 탭 뼈대(`HomeHubFirstFold`)와 다음 홈 첫 그림이 이 값으로 같은 칸 배치를 그린다.
   */
  const recordMyKindsKey = showMy ? (myKinds ? myKinds.join(",") : null) : "";
  const membershipSettled = membership.status !== "checking";
  useEffect(() => {
    if (!membershipSettled || recordMyKindsKey == null) return;
    const recordMyKinds = recordMyKindsKey ? (recordMyKindsKey.split(",") as HomeMyActivityKind[]) : [];
    homeFirstFoldMemory.write({
      banner: showBanner,
      services: showServices,
      telring: showTelring,
      info: showInfo,
      my: showMy,
      myKinds: recordMyKinds,
      tiles: serviceTiles,
      address: layout.header.showAddress,
      member: isMember,
    });
  }, [
    membershipSettled,
    recordMyKindsKey,
    showMy,
    showBanner,
    showServices,
    showTelring,
    showInfo,
    serviceTiles,
    layout.header.showAddress,
    isMember,
  ]);

  /**
   * 홈 v2 (어드민 「홈 디자인」 = v2 · Owner 2026-12-05) — 머리줄 판정·피드·정보 띠는 v1 과 같은 값·같은 부품을 넘긴다.
   * 모양(칸 구성 기록)은 v1 효과가 그대로 남긴다 — v2 는 첫 화면 자리를 `HomeHubFirstFold` 의 v2 뼈대로 그린다.
   */
  if (showV2) {
    return (
      <div onClickCapture={homePressDelegate} onPointerDownCapture={homePressPointerDown}>
        <HomeV2Screen
          layout={viewLayout}
          showFeed={v2ShowFeed}
          preview={preview}
          previewPreset={previewDraft?.preset ?? null}
          memberProfile={membership.status === "member" ? membership.profile : null}
          memberPending={memberPending}
          headerMember={headerMember}
          addressLabel={headerPending ? null : addressLabel}
          addressPending={<HomeAddressPendingBar />}
          onOpenAddress={() => {
            if (isMember) router.push("/mypage/addresses");
            else void requireAuthAction("address_save", () => router.push("/mypage/addresses"), { next: "/home" });
          }}
          bell={<Tier1NotificationAnchor />}
          showLogin={!headerMember && (isGuest || (membershipChecking && !authCookieHint))}
          newsItems={news}
          infoStrip={
            <HomeInfoStrip
              isMember={isMember}
              memberPending={memberPending}
              refreshSeq={refreshSeq}
              rateCalcOpen={rateCalcOpen}
              onRateCalcOpenChange={setRateCalcOpen}
            />
          }
          rot={rot}
          refreshSeq={refreshSeq}
          pullHost={<HomePullRefreshHost />}
          ptrSlot={<DibayPtrSlot store={homePtrStore} tone="onBrand" dataAttribute="data-home-ptr-hint" />}
          now={v2Now}
        />
      </div>
    );
  }

  return (
    /* 누름 피드백 = 홈 전체 위임 (설계 v2 §4) — 피드·공지·종까지 같은 진동·소리 */
    <div
      className="home-r3 min-h-full"
      data-home-screen
      onClickCapture={homePressDelegate}
      onPointerDownCapture={homePressPointerDown}
    >
      <HomePullRefreshHost />

      {/* 머리줄 — 시안 R4 수정안 #1 (Owner 「수정안대로 진행」 2026-11-18): 로고 · 흰 알약 주소 · 알림 종/로그인.
          본문과 같은 가운데 1240 시작선(`.home-r3-hdr-row`) · 바탕 = 홈 도메인 색(헤더 SSOT) · 구분선 없음(시안). */}
      <header className="home-r3-hdr" data-home-header {...dibayDomainChromeElementPropsForId("home")}>
        <div style={{ paddingTop: "var(--safe-top, 0px)" }}>
          <div className="home-r3-hdr-row">
            <HomeHeaderBrand />
            <span className="home-r3-hdr-div" aria-hidden />
            {layout.header.showAddress ? (
              <button
                type="button"
                aria-label={t("home_address_change_aria")}
                className="home-press home-r3-loc"
                onClick={() => {
                  if (isMember) router.push("/mypage/addresses");
                  else void requireAuthAction("address_save", () => router.push("/mypage/addresses"), { next: "/home" });
                }}
                data-home-address
                data-popup-anchor="region"
              >
                <MapPin className="h-4 w-4 shrink-0 text-[#1C7A3A]" strokeWidth={2.4} aria-hidden />
                {/* F3-c: 글자 칸은 회색 칸과 같은 최소 너비 — 글자가 와도 `⌄` 가 당겨지지 않는다 */}
                {addressLabel == null ? (
                  <HomeAddressPendingBar />
                ) : (
                  <span className="min-w-0 truncate" data-home-address-line>
                    {addressLabel}
                  </span>
                )}
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#555]" strokeWidth={2.4} aria-hidden />
              </button>
            ) : null}
            {/* 검색 (시안 v2 §2) — 휴대폰 = 오른쪽 돋보기 · 태블릿 = 주소 칩 오른쪽 구분선 뒤 넓은 알약 「무엇이든 찾아보세요」.
                둘 다 기존 통합검색 화면으로만 이동 */}
            <span className="home-r3-hdr-div home-r3-hdr-div--t" aria-hidden />
            <span className="home-r3-hdr-fill" />
            <button
              type="button"
              className="home-press home-r3-search"
              aria-label={t("common_search")}
              onClick={() => openGlobalSearchFromHere(router)}
              data-home-search
            >
              <Search className="h-[20px] w-[20px] shrink-0" strokeWidth={2.2} aria-hidden />
              <span className="home-r3-search-label">{t("home_search_placeholder")}</span>
            </button>
            <div className={samTier1HeaderIconCluster}>
              {headerMember ? (
                /* 진입 감사 PO-3: 팝업 말풍선이 붙는 자리 · F3-a: 지난 실행이 회원이면 확인 중에도 종을 바로 그린다 */
                <span data-popup-anchor="notifications" className="inline-flex">
                  <Tier1NotificationAnchor />
                </span>
              ) : membership.status === "checking" && authCookieHint ? (
                /* 회원 확인 중 — 알림 자리를 미리 비워 둔다(머리줄 밀림 방지) */
                <span aria-hidden className="inline-block h-10 w-10" data-home-bell-pending />
              ) : null}
            </div>
            {/* 로그인 = 글자 버튼 — 아이콘 칸 묶음(36px 정사각) 밖에 둔다 (2026-11-18 실측: 묶음 안에서 「로그인」 세로 쪼개짐) */}
            {/* 손님: 로그인 쿠키가 없으면 확인 중에도 바로 그린다 — 뼈대와 같은 단계(감사 H7) */}
            {!headerMember && (isGuest || (membershipChecking && !authCookieHint)) ? (
              <button
                type="button"
                className="home-press home-r3-login inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full bg-sam-primary px-4 text-[13.5px] font-bold text-white"
                onClick={() => void requireAuthAction("sign_in", () => undefined, { next: "/home" })}
                data-home-login
              >
                {t("home_sign_in")}
              </button>
            ) : null}
          </div>
        </div>
        {/* 당겨서 새로고침 슬롯 — 커뮤니티·거래와 같은 공통 슬롯(1단 아래 · 시그니처 그린) */}
        <DibayPtrSlot store={homePtrStore} tone="onBrand" className="bg-signature" dataAttribute="data-home-ptr-hint" />
      </header>

      {/* 시안 R3 (Owner 「계획대로 진행」 2026-11-18 · 계획서 B): 가운데 최대 1240 · 위 = 배너 + telRING·서비스 칸
          (휴대폰·태블릿 세로 = 아래로 · iPad 가로·PC = 왼쪽 배너 · 오른쪽 서비스) → 공지 → 서비스별 줄. 칸 보이기 = 어드민 「홈 구성」 */}
      <div className="home-r3-wrap">
        {topAreas ? (
          <div
            className="home-r3-top"
            style={{ ["--home-areas" as string]: topAreas.areas, ["--home-cols" as string]: topAreas.cols }}
            data-home-top
          >
            {showInfo ? (
              <div className="home-r3-cell home-r3-cell--info">
                <HomeInfoStrip
                  isMember={isMember}
                  memberPending={memberPending}
                  refreshSeq={refreshSeq}
                  rateCalcOpen={rateCalcOpen}
                  onRateCalcOpenChange={setRateCalcOpen}
                />
              </div>
            ) : null}
            {showBanner ? (
              // 회원 확인 중에는 기기 로그인 쿠키로 대상을 먼저 정해 바로 보인다(R1). 쿠키를 읽기 전(마운트 직후)에만 고르지 않는다 (감사 E14).
              <div className="home-r3-cell home-r3-cell--banner home-r3-banner" data-home-banner-wrap>
                <HomeBanner banners={banners} isMember={isMember} rot={bannerAudienceMember == null ? null : rot} />
              </div>
            ) : null}
            {showServices ? (
              <div className="home-r3-cell home-r3-cell--svc">
                <HomeServiceCards
                  services={layout.services}
                  onOpen={openMenu}
                  onOpenRateCalc={() => setRateCalcOpen(true)}
                />
              </div>
            ) : null}
            {/* 태블릿 1행 아래 가로 구분선 (시안 v2 §1) */}
            {topAreas.hasRule ? <span className="home-r3-rule" aria-hidden /> : null}
            {showTelring ? (
              <div className="home-r3-cell home-r3-cell--ring">
                <HomeTelringRecent
                  isMember={isMember}
                  memberPending={memberPending}
                  memberCheckFailed={membershipRecoveryFailed}
                  refreshSeq={refreshSeq}
                />
              </div>
            ) : null}
            {showMy ? (
              <div className="home-r3-cell home-r3-cell--my">
                <HomeMyActivity refreshSeq={refreshSeq} onKindsChange={setMyKinds} reserveKinds={reserveMyKinds} />
              </div>
            ) : null}
          </div>
        ) : null}
        {/* 정보 띠를 숨겼어도 서비스 「환율 계산」 칸은 시트를 연다 */}
        {!showInfo ? <HomeRateCalcStandalone open={rateCalcOpen} onClose={() => setRateCalcOpen(false)} /> : null}
        {sections.includes("feed") ? (
          <HomeDiscoverFeed
            layout={layout}
            tradeCategories={catalog.tradeCategories}
            storeCategories={catalog.storeCategories}
            isMember={isMember}
            membershipChecking={membership.status === "checking"}
            memberPending={memberPending}
            rot={rot}
            refreshSeq={refreshSeq}
          />
        ) : null}
        {/* 공지 한 줄 — 시안 v2 에 위쪽 자리가 없어 피드 맨 아래 (§1) */}
        {sections.includes("notice") && catalog.latestNotice ? (
          <div className="home-r3-notice">
            <HomeNoticeLine notice={catalog.latestNotice} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
