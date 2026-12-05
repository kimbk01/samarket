"use client";

import { useEffect } from "react";
import { noteAppReviewActiveDay } from "@/lib/app-review/app-review-runtime";

/**
 * 앱 스토어 리뷰 요청 — 앱을 연 날 기록 (기기 저장만, 서버 요청 없음).
 * 설치 앱·리뷰 플러그인이 있을 때만 센다. 설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §4-2 조건 6.
 */
export function AppReviewActiveDayHost() {
  useEffect(() => {
    noteAppReviewActiveDay();
    const onVisible = () => {
      if (document.visibilityState === "visible") noteAppReviewActiveDay();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return null;
}
