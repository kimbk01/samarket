"use client";

/**
 * 피드 배너 광고 풀 — 화면(자리)마다 한 번 받고 자리 고르기는 화면에서 (Community FIX-8 · 마켓 홈·카테고리 같은 규칙).
 * - PV-3: 서버가 정한 `validUntil` 에 다시 받는다(화면은 기간을 판정하지 않는다).
 * - 당겨서 새로고침 = `refresh()` 로 1회 다시 받는다 — 풀 재조회 시각이 광고 끝 시각이라, 기다리면 어드민에서 새로 켠·재개한
 *   광고가 열린 앱에 앱을 다시 열기 전까지 나오지 않는다 (2026-12-01 운영 확인).
 * - gate(선택, 라운지): 허브 재진입 60초 규칙(D1 §4) — 같은 조건·같은 재조회 차례면 다시 받지 않고 다음 재조회 시각만 다시 건다.
 * 요청 키 = `feed-ad-pool:<query>` 단일 비행 (같은 자리 요청이 겹치면 하나만 나간다).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { feedAdPoolRefreshDelayMs, type FeedAdPublicCampaign } from "@/lib/ads/feed-ad-public-projection";
import { runSingleFlight } from "@/lib/http/run-single-flight";

export type FeedAdPoolGate = {
  isFresh: (key: string) => boolean;
  markLoaded: (key: string) => void;
  reset: () => void;
};

/**
 * @param query 광고 풀 요청 쿼리 (`domain`·`placement`·`pool=1`…) — null 이면 광고 자리가 없는 화면(풀 비움)
 */
export function useFeedAdPool(
  query: string | null,
  gate?: FeedAdPoolGate | null
): { pool: FeedAdPublicCampaign[] | null; refresh: () => void } {
  const [pool, setPool] = useState<FeedAdPublicCampaign[] | null>(null);
  const [tick, setTick] = useState(0);
  const refreshAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (query == null) {
      setPool(null);
      /** 광고 풀을 비웠으니 기록도 지운다 — 60초 안에 광고 자리가 있는 탭으로 돌아와도 다시 받게 */
      gate?.reset();
      refreshAtRef.current = null;
      return;
    }
    let cancelled = false;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const key = `feed-ad-pool:${query}`;
    const gateKey = `${key}:${tick}`;
    if (gate?.isFresh(gateKey)) {
      const at = refreshAtRef.current;
      if (at != null) refreshTimer = setTimeout(() => setTick((n) => n + 1), Math.max(0, at - Date.now()));
      return () => {
        if (refreshTimer) clearTimeout(refreshTimer);
      };
    }
    void runSingleFlight(key, async () => {
      const r = await fetch(`/api/feed-ads/active?${query}`, { credentials: "include" });
      return (await r.json()) as { campaigns?: FeedAdPublicCampaign[]; validUntil?: string | null };
    })
      .then((j) => {
        if (cancelled) return;
        setPool(Array.isArray(j.campaigns) ? j.campaigns : []);
        gate?.markLoaded(gateKey);
        const delay = feedAdPoolRefreshDelayMs(j.validUntil);
        refreshAtRef.current = delay != null ? Date.now() + delay : null;
        if (delay != null) refreshTimer = setTimeout(() => setTick((n) => n + 1), delay);
      })
      .catch(() => {
        if (!cancelled) setPool([]);
      });
    return () => {
      cancelled = true;
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [query, tick, gate]);

  /** 당겨서 새로고침 — 재진입 기록을 지우고 1회 다시 받는다 */
  const refresh = useCallback(() => {
    gate?.reset();
    setTick((n) => n + 1);
  }, [gate]);

  return { pool, refresh };
}
