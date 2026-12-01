"use client";

/**
 * 피드 배너 광고 풀 — 화면(자리)마다 한 번 받고 자리 고르기는 화면에서 (Community FIX-8 · 마켓 홈·카테고리 같은 규칙).
 * - PV-3: 서버가 정한 `validUntil` 에 다시 받는다(화면은 기간을 판정하지 않는다).
 * - 당겨서 새로고침 = `refresh()` 로 1회 다시 받는다 — 풀 재조회 시각이 광고 끝 시각이라, 기다리면 어드민에서 새로 켠·재개한
 *   광고가 열린 앱에 앱을 다시 열기 전까지 나오지 않는다 (2026-12-01 운영 확인).
 * - gate(선택, 라운지): 허브 재진입 60초 규칙(D1 §4) — 같은 조건·같은 재조회 차례면 다시 받지 않고 다음 재조회 시각만 다시 건다.
 * - 다시 섞기: 앱이 30분 이상 숨겨졌다가 돌아오면(복귀 조정자 · visibilitychange·Capacitor appStateChange 를 복귀 1회로 묶음)
 *   `onLongResume`(화면이 세션 id 새로 만들기·섞기 차례 올리기)을 부르고 풀을 1회 다시 받는다 — 복귀 1회당 풀 요청 1회.
 * 요청 키 = `feed-ad-pool:<query>` 단일 비행 (같은 자리 요청이 겹치면 하나만 나간다).
 *
 * 광고 감사 2026-12-01 피드 배너 (Owner 「피드 배너 진행」):
 * - 응답은 받은 조건(query)과 묶는다 — 탭·카테고리를 바꾸면 새 응답 전에는 배너를 그리지 않는다(예전: 직전 주제 풀로 그려
 *   주제 배너가 「전체」 탭에 새고 노출이 다른 화면으로 기록됨).
 * - 앱이 60초 이상 숨겨졌다 돌아오면 1회 다시 받는다(허브 재진입 60초 규칙 D1 §4 와 같은 값) — 예전에는 30분 이상 숨김·당김·
 *   광고 끝 시각에만 다시 받아, 어드민에서 정지·삭제한 배너가 열린 앱에 최대 6시간 남았다. 서버 풀은 공유 캐시(어드민 저장 시 즉시 만료)라
 *   다시 받기는 운영 DB 읽기를 늘리지 않는다.
 * - 당김·복귀 다시 받기는 브라우저 HTTP 캐시를 건너뛴다(`cache: "reload"`) — 예전에는 15초 안이면 옛 응답이 왔다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { feedAdPoolRefreshDelayMs, type FeedAdPublicCampaign } from "@/lib/ads/feed-ad-public-projection";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { registerAppResumeTask } from "@/lib/app-resume/app-resume-coordinator.client";

/** 이만큼 이상 숨겨졌다 돌아오면 광고 자리·순서를 다시 섞는다 (2026-12-01) */
export const FEED_AD_RESHUFFLE_MIN_HIDDEN_MS = 30 * 60 * 1000;
/** 이만큼 이상 숨겨졌다 돌아오면 광고 풀을 다시 받는다 — 허브 재진입 60초 규칙(D1 §4)과 같은 값 */
export const FEED_AD_POOL_RESUME_MIN_HIDDEN_MS = 60 * 1000;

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
  gate?: FeedAdPoolGate | null,
  opts?: { onLongResume?: () => void }
): { pool: FeedAdPublicCampaign[] | null; refresh: () => void } {
  /** 받은 조건과 함께 저장 — 지금 조건과 다르면(탭·카테고리 바꿈 직후) 아직 없음으로 본다 */
  const [loaded, setLoaded] = useState<{ query: string; campaigns: FeedAdPublicCampaign[] } | null>(null);
  const pool = query != null && loaded?.query === query ? loaded.campaigns : null;
  const [tick, setTick] = useState(0);
  const refreshAtRef = useRef<number | null>(null);
  /** 다음 1회 요청은 브라우저 HTTP 캐시를 건너뛴다(당김·복귀) */
  const bypassHttpCacheRef = useRef(false);

  useEffect(() => {
    if (query == null) {
      setLoaded(null);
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
      if (at != null)
        refreshTimer = setTimeout(() => {
          bypassHttpCacheRef.current = true;
          setTick((n) => n + 1);
        }, Math.max(0, at - Date.now()));
      return () => {
        if (refreshTimer) clearTimeout(refreshTimer);
      };
    }
    const bypass = bypassHttpCacheRef.current;
    bypassHttpCacheRef.current = false;
    void runSingleFlight(bypass ? `${key}:reload` : key, async () => {
      const r = await fetch(`/api/feed-ads/active?${query}`, {
        credentials: "include",
        ...(bypass ? { cache: "reload" as RequestCache } : {}),
      });
      return (await r.json()) as { campaigns?: FeedAdPublicCampaign[]; validUntil?: string | null };
    })
      .then((j) => {
        if (cancelled) return;
        setLoaded({ query, campaigns: Array.isArray(j.campaigns) ? j.campaigns : [] });
        gate?.markLoaded(gateKey);
        const delay = feedAdPoolRefreshDelayMs(j.validUntil);
        refreshAtRef.current = delay != null ? Date.now() + delay : null;
        // 광고 끝·시작 시각 다시 받기도 브라우저 HTTP 캐시(15초)를 건너뛴다 — 끝난 광고가 옛 응답으로 한 번 더 나오지 않게
        if (delay != null)
          refreshTimer = setTimeout(() => {
            bypassHttpCacheRef.current = true;
            setTick((n) => n + 1);
          }, delay);
      })
      .catch(() => {
        if (!cancelled) setLoaded({ query, campaigns: [] });
      });
    return () => {
      cancelled = true;
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [query, tick, gate]);

  /** 당겨서 새로고침 — 재진입 기록을 지우고 1회 다시 받는다 */
  const refresh = useCallback(() => {
    gate?.reset();
    bypassHttpCacheRef.current = true;
    setTick((n) => n + 1);
  }, [gate]);

  const onLongResumeRef = useRef(opts?.onLongResume);
  useEffect(() => {
    onLongResumeRef.current = opts?.onLongResume;
  });
  // 복귀 1회당 풀 요청 1회 — 60초 이상 숨김이면 다시 받고, 30분 이상이면 그 전에 다시 섞기(onLongResume)
  useEffect(() => {
    if (query == null) return;
    return registerAppResumeTask({
      id: `feed-ad-pool-resume:${query}`,
      lane: "background",
      auth: "none",
      minHiddenMs: FEED_AD_POOL_RESUME_MIN_HIDDEN_MS,
      run: (ctx) => {
        if (ctx.hiddenMs == null || ctx.hiddenMs >= FEED_AD_RESHUFFLE_MIN_HIDDEN_MS) onLongResumeRef.current?.();
        refresh();
      },
    });
  }, [query, refresh]);

  return { pool, refresh };
}
