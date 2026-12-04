"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { APP_MESSENGER_SPLIT_MIN_PX } from "@/lib/ui/app-viewport-layout-breakpoints";
import { useShellDocumentHints } from "@/components/layout/ShellDocumentHintsProvider";

const QUERY = `(min-width: ${APP_MESSENGER_SPLIT_MIN_PX}px)`;

function subscribe(onChange: () => void) {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
}

function getSnapshot() {
  return window.matchMedia(QUERY).matches;
}

/** 통화 경로(`/community-messenger/calls*`) — 첫 그림을 PR 이전처럼 늘 1단으로 둔다(통화 변경 규정 · 재감사 1회차 MEDIUM-1) */
function isCommunityMessengerCallsPath(pathname: string | null): boolean {
  return /^\/community-messenger\/calls(?:-v\d+)?(?:\/|$)/.test(String(pathname ?? "").split("?")[0] ?? "");
}

/**
 * 768px+ — 메신저 Kakao형 master-detail (모바일 full-page와 분리).
 * 서버·hydration 값 = 지난 화면 구간 쿠키(`dibay_vp`) — 없으면 1단. 예전에는 늘 1단이라 태블릿 문서 열기 때 1단 → 2단으로 바뀌었다
 * (남은 위험 설계 판 2 §7-2-10). 통화 경로는 예전 그대로 1단.
 */
export function useIsMessengerSplitViewport() {
  const { viewport } = useShellDocumentHints();
  const callsPath = isCommunityMessengerCallsPath(usePathname());
  return useSyncExternalStore(subscribe, getSnapshot, () => !callsPath && viewport === "split");
}
