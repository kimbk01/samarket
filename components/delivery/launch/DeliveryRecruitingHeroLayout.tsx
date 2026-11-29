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

function BannerImage({ src, wide }: { src: string; wide: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <div
      className={`relative w-full overflow-hidden bg-sam-primary ${wide ? "h-full min-h-[180px]" : "aspect-[4/3]"}`}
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
  "flex w-full items-center justify-center gap-1.5 rounded-ui-rect bg-white px-3 py-3 text-center text-[15px] font-extrabold text-sam-primary active:opacity-80";

/** 주 버튼 옆 「쿠폰 받기」 칩 — 무료 기간 + 매장 신청 버튼일 때만 (고객 화면·어드민 미리보기 공용) */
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
    <div className="flex flex-col items-center gap-2.5" data-delivery-recruiting-coupon>
      <p className={`font-extrabold leading-snug ${wide ? "text-[19px]" : "text-[21px]"}`}>{c.lead}</p>
      <div
        className="relative flex w-full max-w-[300px] items-stretch rounded-[8px] text-sam-primary shadow-lg"
        style={{ background: "linear-gradient(135deg,#f6dfa8 0%,var(--dibay-gold) 45%,#d9ad5c 100%)" }}
      >
        {/* 쿠폰 양옆 반원 홈 — 판 색으로 뚫린 것처럼 */}
        <span aria-hidden className="absolute -left-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-sam-primary" />
        <span aria-hidden className="absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-sam-primary" />
        <div className="min-w-0 flex-1 py-3 pl-[18px] pr-2 text-left">
          <span className="block text-[11px] font-extrabold tracking-[0.08em] opacity-75">{c.tag}</span>
          <span
            className={`block whitespace-pre-line break-keep font-black leading-[1.15] tracking-[-0.02em] ${wide ? "text-[21px]" : "text-[25px]"}`}
          >
            {c.name}
          </span>
        </div>
        <div className="flex w-[84px] shrink-0 flex-col items-center justify-center border-l-2 border-dashed border-sam-primary/45 py-1.5 pl-1.5 pr-2.5">
          <span className="text-[30px] font-black leading-none">{c.rate}</span>
          <span className="mt-1 text-[11px] font-extrabold">{c.rateLabel}</span>
        </div>
      </div>
      <p className={`font-extrabold ${wide ? "text-[17px]" : "text-[19px]"}`}>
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
}: {
  state: DeliveryLaunchPublicState;
  /** 주 버튼 — 호출하는 쪽이 그린다. `DELIVERY_RECRUITING_PRIMARY_CLASS` 사용 */
  primaryAction: ReactNode;
  /** 문구 언어 — 없으면 앱 언어. 어드민 미리보기는 고르고 있는 문구 탭(한국어/English)을 넘긴다 */
  locale?: DeliveryLaunchLocale;
}) {
  const { t, language } = useI18n();
  const rootRef = useRef<HTMLElement | null>(null);
  const wide = useWideLayout(rootRef);
  const lang = locale ?? language;
  const texts = resolveDeliveryLaunchTexts(state.content, lang);
  const imageSrc = wide ? state.content.wideImageUrl || state.content.mobileImageUrl : state.content.mobileImageUrl;
  const promo = state.freePromoActive;
  const badge = state.freePromoActive ? texts.badge : "";
  const title = texts.title || t("delivery_recruiting_default_title");

  const textBlock = (
    <div
      className={`relative flex flex-col gap-2 rounded-ui-rect border-[1.5px] border-[var(--dibay-gold)] text-center text-white outline outline-1 -outline-offset-[6px] outline-[color-mix(in_srgb,var(--dibay-gold)_45%,transparent)] ${
        wide ? "m-2.5 justify-center px-4 py-5" : "relative z-[1] mx-2 -mt-6 mb-2 px-4 pb-4 pt-[18px] shadow-lg"
      }`}
      style={{ background: "radial-gradient(120% 80% at 50% 0%, color-mix(in srgb, var(--sam-primary) 82%, white) 0%, var(--sam-primary) 62%)" }}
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
      {texts.body ? <p className="text-[13px] leading-relaxed opacity-90">{texts.body}</p> : null}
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
          <BannerImage src={imageSrc} wide={false} />
          {textBlock}
        </>
      )}
    </section>
  );
}

