"use client";

import { useEffect, useRef } from "react";
import { DELIVERY_AD_IMPRESSION_VIEWABILITY } from "@/lib/stores/advertising/delivery-ad-event-contract";

type Props = {
  enabled: boolean;
  exposureToken: string | null | undefined;
  sessionSeed: string;
  onImpressionRecorded?: (impressionEventId: string | null) => void;
};

function postEvent(path: string, body: Record<string, unknown>) {
  const json = JSON.stringify(body);
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([json], { type: "application/json" });
      if (navigator.sendBeacon(path, blob)) return;
    }
  } catch {
    /* fall through */
  }
  void fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: json,
    keepalive: true,
    credentials: "include",
  }).catch(() => {});
}

/**
 * 노출 1회 = 탭 세션당 (노출 토큰 · 시청 세션) 1번만 보낸다.
 * 회전 배너는 판이 바뀔 때마다 인스턴스를 새로 만들어(key=slide.id) 인스턴스 ref 만으로는
 * 같은 토큰을 다시 보냈다 — 모듈 단위 Set 으로 서버 중복 키(토큰·세션)와 같은 기준으로 막는다.
 * DIPICK 배너 회전·StoresHomeHeroBanner·스폰서 카드 모두 이 훅을 거친다.
 */
const sentImpressionKeys = new Set<string>();

function impressionDedupeKey(exposureToken: string, sessionSeed: string): string {
  return `${exposureToken}|${sessionSeed}`;
}

/** 이 탭에서 이미 보낸 노출인지 — true 면 이번 호출이 보낼 권리를 얻었다 */
export function claimDeliveryAdImpression(exposureToken: string, sessionSeed: string): boolean {
  const key = impressionDedupeKey(exposureToken, sessionSeed);
  if (sentImpressionKeys.has(key)) return false;
  sentImpressionKeys.add(key);
  return true;
}

export function hasDeliveryAdImpressionBeenSent(exposureToken: string, sessionSeed: string): boolean {
  return sentImpressionKeys.has(impressionDedupeKey(exposureToken, sessionSeed));
}

/** 시험 전용 */
export function resetDeliveryAdImpressionDedupeForTests(): void {
  sentImpressionKeys.clear();
}

/**
 * CUT G — customer-only viewability observer.
 * Owner/Admin preview must pass enabled=false.
 */
export function useDeliveryAdImpressionObserver(
  elementRef: React.RefObject<Element | null>,
  props: Props
) {
  const firedRef = useRef(false);
  /** ADC-03 — 노출 1회 기록은 토큰(=광고·지면 노출) 단위. 같은 인스턴스에서 토큰이 바뀌면 다시 측정. */
  const firedTokenRef = useRef<string | null>(null);
  const dwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!props.enabled || !props.exposureToken) return;
    if (firedTokenRef.current !== props.exposureToken) {
      firedTokenRef.current = props.exposureToken;
      firedRef.current = false;
    }
    const exposureToken = props.exposureToken;
    if (hasDeliveryAdImpressionBeenSent(exposureToken, props.sessionSeed)) return;
    const el = elementRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const cleanup = () => {
      if (dwellTimerRef.current) {
        clearTimeout(dwellTimerRef.current);
        dwellTimerRef.current = null;
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry || firedRef.current) return;
        const visible =
          typeof document === "undefined" || document.visibilityState === "visible";
        const ratioOk = entry.isIntersecting && entry.intersectionRatio >= DELIVERY_AD_IMPRESSION_VIEWABILITY.minVisibleRatio;
        if (!visible || !ratioOk) {
          cleanup();
          return;
        }
        if (dwellTimerRef.current) return;
        dwellTimerRef.current = setTimeout(() => {
          if (firedRef.current) return;
          if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
          firedRef.current = true;
          if (!claimDeliveryAdImpression(exposureToken, props.sessionSeed)) return;
          const eventId =
            typeof crypto !== "undefined" && "randomUUID" in crypto
              ? crypto.randomUUID()
              : `imp_${Date.now()}`;
          postEvent("/api/stores/ads/impression", {
            exposureToken: props.exposureToken,
            eventId,
            sessionSeed: props.sessionSeed,
            occurredAt: new Date().toISOString(),
          });
          props.onImpressionRecorded?.(null);
        }, DELIVERY_AD_IMPRESSION_VIEWABILITY.minDwellMs);
      },
      { threshold: [0, DELIVERY_AD_IMPRESSION_VIEWABILITY.minVisibleRatio, 1] }
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
      cleanup();
    };
  }, [elementRef, props.enabled, props.exposureToken, props.sessionSeed, props.onImpressionRecorded]);
}

export function reportDeliveryAdClick(input: {
  exposureToken: string;
  sessionSeed: string;
  impressionEventId?: string | null;
  destinationType?: string;
  destinationId?: string;
}) {
  const eventId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `clk_${Date.now()}`;
  postEvent("/api/stores/ads/click", {
    exposureToken: input.exposureToken,
    eventId,
    sessionSeed: input.sessionSeed,
    impressionEventId: input.impressionEventId ?? null,
    destinationType: input.destinationType,
    destinationId: input.destinationId,
    occurredAt: new Date().toISOString(),
  });
}
