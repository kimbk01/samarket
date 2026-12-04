"use client";

import { useEffect } from "react";
import { fetchHubPublicConfig } from "@/lib/hub/hub-public-config.client";

/**
 * 허브 첫 화면 자리용 공개 설정 받기 (남은 위험 설계 판 2 §7-1-2) — 첫 그림 뒤 쉬는 시간 1회 + 포그라운드 복귀 때.
 * 통화·메신저 방 경로에서는 받지 않는다(`fetchHubPublicConfig` 안에서 판정). 그림 없음.
 */
export function HubPublicConfigWarmer() {
  useEffect(() => {
    const run = () => void fetchHubPublicConfig(window.location.pathname);
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
      .requestIdleCallback;
    const id = ric ? ric(run, { timeout: 5000 }) : window.setTimeout(run, 2500);
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (ric && cic) cic(id);
      else window.clearTimeout(id);
    };
    // 문서당 1회 등록 — 경로가 바뀔 때마다 다시 받지 않는다(60초 간격은 받기 함수가 지킨다)
  }, []);
  return null;
}
