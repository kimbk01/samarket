"use client";

import { useEffect } from "react";
import { noteAppReviewAppOpen } from "@/lib/app-review/note-app-review-moment";

/**
 * 앱 스토어 리뷰 요청 — 앱을 연 날 기록(기기 저장만) + 폰에 남은 진행 중 기록 복구(있을 때만 요청).
 * 리뷰 플러그인이 있을 때만 동작하고, 가벼운 입구만 불러온다. 설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §10-7 H.
 */
export function AppReviewActiveDayHost() {
  useEffect(() => {
    noteAppReviewAppOpen();
    const onVisible = () => {
      if (document.visibilityState === "visible") noteAppReviewAppOpen();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return null;
}
