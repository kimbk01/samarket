"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  DELIVERY_LAUNCH_WIDE_MIN_CONTENT_PX,
  deliveryLaunchCouponTexts,
  resolveDeliveryLaunchTexts,
  splitDeliveryLaunchCouponGive,
  type DeliveryLaunchCouponTexts,
  type DeliveryLaunchLocale,
  type DeliveryLaunchPublicState,
} from "@/lib/delivery/launch/delivery-launch-contract";

/**
 * 배달 매장 모집 배너 — 기기별 배치 (Owner 2026-11-10 · 설계 v3.2 §3-1).
 * 폰: 4:3 사진 + 사진 아래쪽에 겹친 단색(브랜드 그린) 안내 판 / 본문 600px 이상: 2:1 사진 + 단색 안내 판 2단.
 * 안내 문구는 항상 단색 배경 위 — 어떤 사진이 와도 글자가 묻히지 않는다 (Owner 「텍스트 배경이 있는 형태」 2026-11-10).
 * 안내 판 = 금색 이중 테두리·모서리 장식, 무료 기간에는 「수수료 무료 쿠폰」을 쿠폰 모양으로 가장 크게
 * (Owner 「시안대로 구현」 2026-11-29 · docs/audit/dipick-launch-fee-free-coupon-mockup-2026-11-29.html).
 */

/** 배달 본문 폭 기준 와이드 판정 (태블릿·폴더블·폰 가로·PC·Windows) */
function useWideLayout(ref: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // offsetWidth = 레이아웃 폭(축소 transform 영향 없음) — 어드민 축소 미리보기에서도 실제 기기 폭으로 판정
    const apply = () => setWide(el.offsetWidth >= DELIVERY_LAUNCH_WIDE_MIN_CONTENT_PX);
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return wide;
}

/** 폰 사진 최소 높이 — 이보다 작으면 사진이 의미가 없어 그대로 둔다(화면이 아주 작은 기기는 스크롤) */
const FIT_IMAGE_MIN_PX = 120;
/** 배너 아래 안내 띠(sticky) 자리 */
const FIT_RIBBON_RESERVE_PX = 48;
/** 안내 판이 사진에 겹치는 높이(-mt-6) − 판 아래 여백(mb-2) */
const FIT_PANEL_OVERLAP_PX = 24 - 8;
/** 안내 띠와 고객센터 FAB 사이 여백 */
const FIT_FAB_GAP_PX = 6;
/** 고객센터 FAB 높이(`SupportFab` h-11) */
const FIT_FAB_HEIGHT_PX = 44;
/** 하단 탭 위 FAB 여백(`MAIN_BOTTOM_NAV_FAB_BOTTOM_CLASS` 의 +10px) */
const FIT_FAB_NAV_GAP_PX = 10;

/** 네트워크 상태 띠 높이(`--network-status-bar-h` — 탭 위 전체 폭 띠일 때만 32px, 아니면 비어 0) */
export function readNetworkStatusBarHeightPx(): number {
  if (typeof document === "undefined") return 0;
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--network-status-bar-h");
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 첫 화면 한 페이지 맞춤 — 배너 위치(처음 잰 값)부터 하단 탭 위까지 남은 높이에서 안내 판·안내 띠를 빼고 사진 높이를 정한다.
 * 고객센터 FAB 가 떠 있으면 FAB 위까지만 쓴다 — 안내 띠가 FAB 에 가리지 않게 (Owner 2026-11-29 「FAB 와 겹침 개선」).
 * 사진은 원래 4:3 높이를 넘지 않는다. 스크롤해도 처음 위치 기준이라 크기가 바뀌지 않는다.
 */
function useFitViewportImageHeight(
  rootRef: RefObject<HTMLElement | null>,
  panelRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  /**
   * 이 화면에 고객센터 FAB 가 켜지는가(`state.fabEnabled`). 켜지면 FAB 가 아직 붙지 않았어도 같은 자리를 뺀다 —
   * 하단 탭 뼈대·화면 대기(FAB 등록 전)와 실제 화면(FAB 붙음)이 같은 사진 높이를 쓴다
   * (실기 2026-12-05 04:54 PHT Samsung: 뼈대 사진이 FAB 자리만큼 컸다가 줄어듦).
   */
  reserveFab: boolean
): number | null {
  const [height, setHeight] = useState<number | null>(null);
  const topRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!enabled) {
      setHeight(null);
      return;
    }
    const root = rootRef.current;
    const panel = panelRef.current;
    if (!root || !panel) return;
    const apply = () => {
      if (topRef.current == null) topRef.current = Math.max(0, root.getBoundingClientRect().top);
      const nav = document.querySelector("[data-app-bottom-nav]");
      // 네트워크 상태 띠가 탭 위 전체 폭으로 떠 있으면 그 높이만큼 덜 쓴다 — FAB 도 같은 높이만큼 올라간다 (§7-22)
      const statusBarPx = readNetworkStatusBarHeightPx();
      const navTop = nav ? nav.getBoundingClientRect().top - statusBarPx : 0;
      const fab = document.querySelector("[data-support-fab]");
      const fabTop = fab
        ? fab.getBoundingClientRect().top - FIT_FAB_GAP_PX
        : reserveFab && navTop > 0
          ? navTop - FIT_FAB_NAV_GAP_PX - FIT_FAB_HEIGHT_PX - FIT_FAB_GAP_PX
          : 0;
      const limits = [navTop, fabTop].filter((v) => v > 0);
      const bottom = limits.length ? Math.min(...limits) : window.innerHeight;
      const available = bottom - topRef.current - FIT_RIBBON_RESERVE_PX;
      const natural = root.offsetWidth * 0.75;
      const fit = available - panel.offsetHeight + FIT_PANEL_OVERLAP_PX;
      setHeight(Math.round(Math.min(natural, Math.max(FIT_IMAGE_MIN_PX, fit))));
    };
    apply();
    // 고객센터 FAB 는 배너보다 늦게 붙을 수 있다 — 붙는 순간 다시 잰다
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => {
      if (document.querySelector("[data-support-fab]")) apply();
    });
    mo?.observe(document.body, { childList: true, subtree: true });
    const stopMo = window.setTimeout(() => mo?.disconnect(), 5000);
    window.addEventListener("resize", apply);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    ro?.observe(panel);
    // 상태 띠가 뜨고 걷힐 때(html `data-network-notice`) 다시 잰다
    const barMo = typeof MutationObserver === "undefined" ? null : new MutationObserver(apply);
    barMo?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-network-notice"] });
    return () => {
      window.removeEventListener("resize", apply);
      window.clearTimeout(stopMo);
      mo?.disconnect();
      barMo?.disconnect();
      ro?.disconnect();
    };
  }, [enabled, reserveFab, rootRef, panelRef]);
  return height;
}

function BannerImage({ src, wide, heightPx }: { src: string; wide: boolean; heightPx?: number | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <div
      className={`relative w-full overflow-hidden bg-sam-primary ${wide ? "h-full min-h-[180px]" : heightPx ? "" : "aspect-[4/3]"}`}
      style={!wide && heightPx ? { height: heightPx } : undefined}
      data-delivery-recruiting-image={wide ? "wide" : "mobile"}
    >
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- 어드민 업로드 원본 URL(외부 버킷), 비율 칸이 자리를 먼저 잡는다
        <img
          src={src}
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          /* 전역 img{height:auto} 가 h-full 을 덮지 않게 — 칸을 끝까지 채운다(와이드 2단에서 아래 띠 방지) */
          style={{ width: "100%", height: "100%", maxWidth: "none" }}
          decoding="async"
          fetchPriority="high"
          onError={() => setFailed(true)}
        />
      ) : null}
      {/* 폰: 사진 아래쪽을 판 색으로 녹여 금색 판과 이어지게 (시안 2026-11-29) */}
      {!wide ? (
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-[38%] bg-gradient-to-b from-transparent to-[var(--sam-primary)]" />
      ) : null}
    </div>
  );
}

/** 배너 주 버튼 모양 — 고객 화면(Link)·어드민 미리보기(표시만)가 같은 모양을 쓴다 */
export const DELIVERY_RECRUITING_PRIMARY_CLASS =
  "flex w-full items-center justify-center gap-1.5 rounded-ui-rect bg-white px-3 py-2.5 text-center text-[16px] font-extrabold text-sam-primary active:opacity-80";

/** 주 버튼 옆 「쿠폰 받기」 칩 — 무료 기간이면 매장 상태와 상관없이 (고객 화면·어드민 미리보기 공용) */
export function DeliveryRecruitingCouponChip({ label }: { label: string }) {
  return (
    <span
      className="rounded-full bg-[var(--dibay-gold)] px-2 py-0.5 text-[12px] font-extrabold text-sam-primary"
      data-delivery-recruiting-coupon-chip
    >
      {label}
    </span>
  );
}

/** 오픈 기념 수수료 무료 쿠폰 — 쿠폰 표 + 「…을 드립니다」 */
function CouponBlock({ c, wide }: { c: DeliveryLaunchCouponTexts; wide: boolean }) {
  const give = splitDeliveryLaunchCouponGive(c);
  return (
    <div
      className="flex flex-col items-center gap-2"
      data-delivery-recruiting-coupon
      data-delivery-launch-wide={wide ? "" : undefined}
    >
      <p className="delivery-launch-coupon-lead font-extrabold leading-snug">{c.lead}</p>
      <div
        className="delivery-launch-coupon-ticket relative flex w-full max-w-[300px] items-stretch text-sam-primary shadow-lg"
      >
        {/* 쿠폰 양옆 반원 홈 — 판 색으로 뚫린 것처럼 */}
        <span aria-hidden className="absolute -left-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-sam-primary" />
        <span aria-hidden className="absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-sam-primary" />
        <div className="min-w-0 flex-1 py-2.5 pl-[18px] pr-2 text-left">
          <span className="block text-[12px] font-extrabold tracking-[0.08em] opacity-75">{c.tag}</span>
          <span
            className="delivery-launch-coupon-name block whitespace-pre-line break-keep font-black leading-[1.15] tracking-[-0.02em]"
          >
            {c.name}
          </span>
        </div>
        <div className="flex w-[84px] shrink-0 flex-col items-center justify-center border-l-2 border-dashed border-sam-primary/45 py-1.5 pl-1.5 pr-2.5">
          <span className="delivery-launch-coupon-rate font-black leading-none">{c.rate}</span>
          <span className="mt-1 text-[12px] font-extrabold">{c.rateLabel}</span>
        </div>
      </div>
      <p className="delivery-launch-coupon-give font-extrabold">
        {give.before}
        {give.em ? <span className="text-[var(--dibay-gold)]">{give.em}</span> : null}
        {give.after}
      </p>
    </div>
  );
}

const CORNER_BASE = "pointer-events-none absolute h-3.5 w-3.5 border-[var(--dibay-gold)]";

/**
 * 모집 배너 레이아웃 (기기별) — 고객 화면(`DeliveryRecruitingHero`)과 어드민 미리보기가 같은 레이아웃을 쓴다.
 * 버튼은 1개(매장 상태별 주 버튼 · 설계 v3.2 §3-3). 문의는 기존 고객센터 FAB 로만 받는다(배너 문의 버튼 없음).
 * 무료 기간(freePromoActive): 혜택 문구(어드민 「혜택 배지」) + 쿠폰 블록이 제목 자리를 대신한다.
 * 무료 기간이 아니면: 어드민 제목 그대로 (실제 적용되지 않는 혜택은 광고하지 않음 — Owner 2026-11-10).
 */
export function DeliveryRecruitingHeroLayout({
  state,
  primaryAction,
  locale,
  fitViewport = false,
}: {
  state: DeliveryLaunchPublicState;
  /** 주 버튼 — 호출하는 쪽이 그린다. `DELIVERY_RECRUITING_PRIMARY_CLASS` 사용 */
  primaryAction: ReactNode;
  /** 문구 언어 — 없으면 앱 언어. 어드민 미리보기는 고르고 있는 문구 탭(한국어/English)을 넘긴다 */
  locale?: DeliveryLaunchLocale;
  /**
   * 고객 화면(폰): 배너 전체(사진+안내 판)와 아래 안내 띠가 첫 화면 한 페이지 안에 보이게 사진 높이를 줄인다
   * (Owner 「한페이지 안에서 보이는 형태로」 2026-11-29). 어드민 축소 미리보기는 쓰지 않는다.
   */
  fitViewport?: boolean;
}) {
  const { t, language } = useI18n();
  const rootRef = useRef<HTMLElement | null>(null);
  const wide = useWideLayout(rootRef);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const imageHeight = useFitViewportImageHeight(rootRef, panelRef, fitViewport && !wide, state.fabEnabled);
  const lang = locale ?? language;
  const texts = resolveDeliveryLaunchTexts(state.content, lang);
  const imageSrc = wide ? state.content.wideImageUrl || state.content.mobileImageUrl : state.content.mobileImageUrl;
  const promo = state.freePromoActive;
  const badge = state.freePromoActive ? texts.badge : "";
  const title = texts.title || t("delivery_recruiting_default_title");

  const textBlock = (
    <div
      className={`relative flex flex-col gap-2 rounded-ui-rect border-[1.5px] border-[var(--dibay-gold)] text-center text-white outline outline-1 -outline-offset-[6px] outline-[color-mix(in_srgb,var(--dibay-gold)_45%,transparent)] ${
        wide ? "m-2.5 justify-center px-4 py-5" : "relative z-[1] mx-2 -mt-6 mb-2 px-4 pb-3.5 pt-4 shadow-lg"
      }`}
      style={{ background: "radial-gradient(120% 80% at 50% 0%, color-mix(in srgb, var(--sam-primary) 82%, white) 0%, var(--sam-primary) 62%)" }}
      ref={panelRef}
      data-delivery-recruiting-text-panel
      data-delivery-recruiting-promo={promo ? "coupon" : "none"}
    >
      <span aria-hidden className={`${CORNER_BASE} left-[5px] top-[5px] border-l-2 border-t-2`} />
      <span aria-hidden className={`${CORNER_BASE} right-[5px] top-[5px] border-r-2 border-t-2`} />
      <span aria-hidden className={`${CORNER_BASE} bottom-[5px] left-[5px] border-b-2 border-l-2`} />
      <span aria-hidden className={`${CORNER_BASE} bottom-[5px] right-[5px] border-b-2 border-r-2`} />
      {badge ? (
        <span className="flex items-center justify-center gap-2 text-[13px] font-extrabold text-[var(--dibay-gold)]">
          <span aria-hidden className="h-px w-[22px] bg-[var(--dibay-gold)]" />
          {badge}
          <span aria-hidden className="h-px w-[22px] bg-[var(--dibay-gold)]" />
        </span>
      ) : null}
      {promo ? (
        <>
          <h2 className="sr-only">{title}</h2>
          <CouponBlock c={deliveryLaunchCouponTexts(lang)} wide={wide} />
        </>
      ) : (
        <h2 className="text-[20px] font-extrabold leading-snug [text-wrap:balance]">{title}</h2>
      )}
      {texts.body ? <p className="break-keep text-[13px] leading-relaxed opacity-90">{texts.body}</p> : null}
      {texts.schedule ? (
        <p className="rounded-ui-rect bg-white/10 px-2.5 py-1.5 text-[12px] font-medium">{texts.schedule}</p>
      ) : null}
      <div className="mt-1">{primaryAction}</div>
    </div>
  );

  return (
    <section
      ref={rootRef}
      className="overflow-hidden rounded-ui-rect bg-sam-primary"
      data-delivery-recruiting-hero={wide ? "wide" : "mobile"}
      aria-label={title}
    >
      {wide ? (
        <div className="grid grid-cols-[1.15fr_1fr]">
          <BannerImage src={imageSrc} wide />
          {textBlock}
        </div>
      ) : (
        <>
          <BannerImage src={imageSrc} wide={false} heightPx={imageHeight} />
          {textBlock}
        </>
      )}
    </section>
  );
}

