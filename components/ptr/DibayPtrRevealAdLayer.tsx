"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibayPtrRevealBand } from "@/components/ptr/DibayPtrRevealBand";
import { ensureClientInstanceId } from "@/lib/auth/client-instance-id";
import { validatePlatformPopupCta } from "@/lib/platform-popup/cta";
import {
  ensurePtrRevealAd,
  finishPtrRevealExposure,
  getPtrRevealAdsVersion,
  notePtrRevealIdentity,
  readPtrRevealAd,
  subscribePtrRevealAds,
  type PtrRevealAd,
} from "@/lib/platform-popup/ptr-reveal-client";
import {
  pickPtrBandForDevice,
  ptrBandAppZonesPx,
  resolvePtrBandVariantForViewport,
} from "@/lib/platform-popup/ptr-reveal-contract";
import { newPlatformPopupExposureId } from "@/lib/platform-popup/popup-exposure-id";
import { recordPlatformPopupEvent } from "@/lib/platform-popup/record-popup-event-client";
import { recordPromotionContentVisitClient } from "@/lib/platform-promotion-lifecycle/client-record-content-visit";
import { notifyDestinationOpenFailed, openDestination } from "@/lib/destination/open-destination";
import { parseDestinationHref } from "@/lib/destination/destination-contract";
import type { DibayPtrSnapshot } from "@/lib/ui/ptr/create-dibay-ptr-store";
import { DIBAY_PTR_THRESHOLD_PX } from "@/lib/ui/ptr/dibay-ptr-ssot";
import { useClientMembershipState } from "@/hooks/use-client-membership-state";

type Exposure = {
  id: string;
  ad: PtrRevealAd;
  impressed: boolean;
  finished: boolean;
  /** 이 노출이 디코드를 마친 기기 변형 — 도중에 폭이 바뀌면 이번 회차는 광고 없이 (R-6) */
  variant: "default" | "tablet";
  /** 실제 노출된 띠 소재 — 접힘(dismiss) 이벤트에 동일 소재 기록 */
  creativeId?: string;
  /** 노출을 시작한 경로 — 탭 이동 뒤 끝낼 때도 이 화면 기준으로 보류·숨김을 건다(광고 감사 2026-12-01) */
  pathname: string;
};

/**
 * 노출 끝내기 1회 — 띠 접힘 기록 + 빈도 숨김. IDLE 복귀와 화면 정리(언마운트·보관 화면 숨김) 양쪽에서 부른다.
 * 광고 감사 2026-12-01: 예전에는 IDLE 효과에서만 처리해, 띠가 보이는 3초 안에 다른 탭으로 가면 닫힘·숨김 기록이 빠지거나
 * 그 탭으로 돌아올 때까지 미뤄졌다(그 사이 다른 화면에서 같은 띠가 또 나옴).
 */
function endPtrRevealExposure(cur: Exposure): void {
  if (cur.finished) return;
  cur.finished = true;
  if (!cur.impressed) return;
  try {
    // 띠 접힘 = 팝업의 닫힘에 대응 — 노출(impression)·빈도 억제(suppress 행)와 분리된 이벤트로 기록
    void recordPlatformPopupEvent({
      campaignId: cur.ad.campaignId,
      creativeId: cur.creativeId ?? (cur.ad.bands.default ?? cur.ad.bands.tablet)?.creativeId ?? "",
      surface: cur.ad.surface,
      eventType: "dismiss",
      source: "dismiss_handler",
      exposureId: cur.id,
      deviceKey: ensureClientInstanceId(),
      meta: { placement: "ptr_reveal", reason: "band_collapse" },
    }).catch(() => {});
    finishPtrRevealExposure(cur.pathname, cur.ad);
  } catch {
    /* 광고 실패는 새로고침과 무관 */
  }
}


function isHrefSafe(href: string): boolean {
  const h = href.trim();
  if (!h) return false;
  return h.startsWith("/")
    ? validatePlatformPopupCta({ ctaType: "internal_page", ctaTarget: h }).ok
    : validatePlatformPopupCta({ ctaType: "external_url", externalUrl: h }).ok;
}

/**
 * PTR 띠 광고 런타임 — 사전 디코드된 광고가 있을 때만 슬롯 뒤에 그린다.
 *
 * - 노출(impression): 새로고침 유지 단계(REFRESHING/SUCCESS/ERROR)에서 슬롯 ≥ 임계 높이로 이미지가 실제 그려졌을 때 1회.
 *   당기다 취소한 경우는 노출 아님.
 * - 노출 종료(띠 접힘)·CTA 후 캠페인 빈도 정책으로 억제 기록 → 다음 유휴에 재조회(회전).
 * - PTR 엔진과 완전히 분리 — 어떤 예외도 새로고침에 전파하지 않는다.
 */
/** 관리자 미리보기 — 캐시·조회·이벤트·억제 없이 주어진 광고로만 그린다 */
export type DibayPtrRevealPreview = { ad: PtrRevealAd | null; showGuides?: boolean };

export function useDibayPtrRevealAd(
  snap: DibayPtrSnapshot,
  frameWidthPx: number,
  preview?: DibayPtrRevealPreview,
  /**
   * D-05: 띠 노출 시작(true)·끝(false)을 PTR 저장소에 알린다 — 저장소는 광고가 보인 회차만 결과 표시를 3초로 연장.
   * 관리자 미리보기는 알리지 않는다.
   */
  onAdVisibleChange?: (visible: boolean) => void
) {
  const pathname = usePathname() ?? "/";
  // 캐시 버전 — 노출 종료로 항목이 비워지면 즉시 다음 유휴 조회(회전·빈도 반영)
  const adsVersion = useSyncExternalStore(subscribePtrRevealAds, getPtrRevealAdsVersion, () => 0);
  const deviceVariant = resolvePtrBandVariantForViewport(frameWidthPx);
  const exposureRef = useRef<Exposure | null>(null);
  const [, force] = useState(0);
  const isPreview = preview !== undefined;
  const previewAd = preview?.ad ?? null;
  const adVisibleRef = useRef(false);
  const onAdVisibleChangeRef = useRef(onAdVisibleChange);
  useEffect(() => {
    onAdVisibleChangeRef.current = onAdVisibleChange;
  });
  const signalAdVisible = useCallback(
    (visible: boolean) => {
      if (isPreview || adVisibleRef.current === visible) return;
      adVisibleRef.current = visible;
      try {
        onAdVisibleChangeRef.current?.(visible);
      } catch {
        /* 광고 신호 실패는 새로고침과 무관 */
      }
    },
    [isPreview]
  );
  // 언마운트 = 띠 끝
  useEffect(() => () => signalAdVisible(false), [signalAdVisible]);
  // 광고 감사 2026-12-01: 화면 정리(언마운트·보관 화면 숨김) = 노출 끝 — 3초 안에 탭을 옮겨도 닫힘·숨김을 바로 기록
  useEffect(() => {
    if (isPreview) return;
    return () => {
      const cur = exposureRef.current;
      if (cur) endPtrRevealExposure(cur);
    };
  }, [isPreview]);
  const membership = useClientMembershipState("ptr-reveal-ad");
  const authReady = membership.status !== "checking";
  const userId = membership.status === "member" ? membership.profile.id : null;

  // CX-06: 계정 바뀜·로그아웃 → 이전 계정의 PTR 캐시·close_only 보류 초기화 (팝업 호스트와 같은 신원 판정)
  useEffect(() => {
    if (isPreview) return;
    notePtrRevealIdentity({ authReady, userId, deviceKey: ensureClientInstanceId() });
  }, [isPreview, authReady, userId]);

  useEffect(() => {
    if (isPreview) return;
    if (frameWidthPx > 0) ensurePtrRevealAd(pathname, deviceVariant);
  }, [isPreview, pathname, deviceVariant, frameWidthPx, snap.phase, adsVersion]);

  const holding = snap.phase === "REFRESHING" || snap.phase === "SUCCESS" || snap.phase === "ERROR";

  // 사이클 시작 시 광고 고정(당김 중 교체 금지), IDLE 복귀 시 노출 종료 처리
  useEffect(() => {
    const cur = exposureRef.current;
    if (isPreview) {
      exposureRef.current =
        previewAd && snap.phase !== "IDLE"
          ? { id: "preview", ad: previewAd, impressed: true, finished: true, variant: deviceVariant, pathname }
          : null;
      force((n) => n + 1);
      return;
    }
    if (snap.phase === "IDLE") {
      signalAdVisible(false);
      if (cur) endPtrRevealExposure(cur);
      if (cur) {
        exposureRef.current = null;
        loadedUrlRef.current = null;
        force((n) => n + 1);
      }
      return;
    }
    if (!cur) {
      const ad = readPtrRevealAd(pathname, deviceVariant);
      if (ad) {
        exposureRef.current = {
          id: newPlatformPopupExposureId(),
          ad,
          impressed: false,
          finished: false,
          variant: deviceVariant,
          pathname,
        };
        force((n) => n + 1);
      }
    }
  }, [snap.phase, pathname, isPreview, previewAd, deviceVariant, signalAdVisible]);

  const exposure = exposureRef.current;
  // v4 §3-7: 휴대폰 띠가 없으면 태블릿 띠를 태블릿 배치(가운데 잘림)로 — 단일 판정 `pickPtrBandForDevice`
  const picked =
    exposure && (isPreview || exposure.variant === deviceVariant)
      ? pickPtrBandForDevice(exposure.ad.bands, deviceVariant)
      : null;
  const band = picked?.band ?? null;
  const layoutVariant = picked?.layoutVariant ?? deviceVariant;
  const phoneFallback = picked?.phoneFallback ?? false;

  const deviceKeyRef = useRef<string | null>(null);
  const deviceKey = () => (deviceKeyRef.current ??= ensureClientInstanceId());

  const loadedUrlRef = useRef<string | null>(null);
  const onImageShown = useCallback((url: string) => {
    loadedUrlRef.current = url;
    force((n) => n + 1);
  }, []);

  // 노출 = 유지 단계 + 임계 높이 이상 + 이 띠 이미지가 실제 로드·표시됨 + 화면 전면
  useEffect(() => {
    const ex = exposureRef.current;
    if (!ex || ex.impressed || ex.finished || !band) return;
    if (!holding || snap.pullPx < DIBAY_PTR_THRESHOLD_PX) return;
    if (loadedUrlRef.current !== band.imageUrl) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    ex.impressed = true;
    ex.creativeId = band.creativeId;
    signalAdVisible(true);
    void recordPlatformPopupEvent({
      campaignId: ex.ad.campaignId,
      creativeId: band.creativeId,
      surface: ex.ad.surface,
      eventType: "impression",
      source: "renderer",
      exposureId: ex.id,
      deviceKey: deviceKey(),
      meta: { placement: "ptr_reveal", variant: deviceVariant },
    }).catch(() => {});
  });

  const router = useRouter();
  const onCta = useCallback(() => {
    const ex = exposureRef.current;
    if (isPreview || !ex || !band) return;
    /** 광고 감사 R-1: 이동은 노출당 1회 — 연타해도 click·landing 을 다시 기록하지 않는다 (계약 §4.6) */
    if (ex.finished) return;
    const href = ex.ad.href.trim();
    if (!isHrefSafe(href)) {
      notifyDestinationOpenFailed();
      return;
    }
    const base = {
      campaignId: ex.ad.campaignId,
      creativeId: band.creativeId,
      surface: ex.ad.surface,
      source: "click_handler" as const,
      exposureId: ex.id,
      deviceKey: deviceKey(),
    };
    /**
     * 광고 감사 R-2: 팝업과 같은 이동 SSOT(`openDestination`) — 내부 경로는 앱 라우터, 외부 주소는 인앱 브라우저
     * (이전: `location.assign` 으로 앱 화면 자체가 외부 사이트로 넘어감). landing_success/failure = 이동 시작 결과,
     * click 기록이 끝난 뒤 남겨 같은 노출에서 순서가 뒤바뀌지 않게 한다.
     */
    const clickRecorded = recordPlatformPopupEvent({ ...base, eventType: "click", meta: { placement: "ptr_reveal", href } }).catch(
      () => {}
    );
    let opened = false;
    try {
      const parsed = parseDestinationHref(href);
      if (parsed.ok) {
        if (parsed.ref.kind !== "external_url") {
          recordPromotionContentVisitClient({ hrefOrEventId: href, sourceChannel: "PTR" });
        }
        opened = openDestination(parsed.ref, router);
      } else {
        notifyDestinationOpenFailed();
      }
    } catch {
      opened = false;
      notifyDestinationOpenFailed();
    }
    void clickRecorded.then(() =>
      recordPlatformPopupEvent({
        ...base,
        eventType: opened ? "landing_success" : "landing_failure",
        meta: { placement: "ptr_reveal", href },
      }).catch(() => {})
    );
    if (!ex.finished) {
      ex.finished = true;
      finishPtrRevealExposure(pathname, ex.ad);
    }
  }, [band, pathname, router, isPreview]);

  // 상태 표시(스피너·문구) 최대 폭 = 소재의 statusZone 폭 — 광고 표기·CTA 영역 침범 금지
  // (휴대폰에서 태블릿 띠를 대신 그릴 때는 휴대폰 띠의 상태 자리 — `ptrBandAppZonesPx`)
  const statusZonePx =
    frameWidthPx > 0
      ? ptrBandAppZonesPx({ variant: layoutVariant, frameWidthPx, slotHeightPx: snap.pullPx, phoneFallback }).status
      : null;
  const statusMaxWidthPx = statusZonePx ? Math.floor(statusZonePx.widthPx) : null;

  return {
    active: Boolean(exposure && band),
    statusMaxWidthPx,
    exposure,
    band,
    deviceVariant,
    /** 띠 배치 변형 — 휴대폰에서 태블릿 띠로 대신 그릴 때 "tablet" */
    layoutVariant,
    /** 휴대폰 폭에 태블릿 띠를 대신 그림 — 문구 안전영역 앞에 맞춰 자름 */
    phoneFallback,
    holding,
    showGuides: Boolean(preview?.showGuides),
    onImageShown,
    onCta,
  };
}

export function DibayPtrRevealAdLayer({
  reveal,
  frameWidthPx,
  slotHeightPx,
}: {
  reveal: ReturnType<typeof useDibayPtrRevealAd>;
  frameWidthPx: number;
  slotHeightPx: number;
}) {
  const { t } = useI18n();
  const { exposure, band } = reveal;
  if (!exposure || !band || frameWidthPx <= 0) return null;
  return (
    <DibayPtrRevealBand
      variant={reveal.layoutVariant}
      imageUrl={band.imageUrl}
      altText={band.altText}
      logoUrl={exposure.ad.bands.logo?.imageUrl ?? null}
      frameWidthPx={frameWidthPx}
      slotHeightPx={slotHeightPx}
      adLabel={t("ptr_ad_label")}
      ctaLabel={exposure.ad.ctaLabel || t("ptr_ad_cta_default")}
      interactive={reveal.holding}
      onCta={reveal.onCta}
      onImageShown={reveal.onImageShown}
      showGuides={reveal.showGuides}
      phoneFallback={reveal.phoneFallback}
    />
  );
}
