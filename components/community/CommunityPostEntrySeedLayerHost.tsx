"use client";

import { useEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import { usePathname } from "next/navigation";
import { noteCommunityAppPathname } from "@/lib/community/community-post-entry-nav";
import {
  getCommunityPostSeedLayerServerState,
  getCommunityPostSeedLayerState,
  markCommunityPostSeedLayerViewReady,
  subscribeCommunityPostSeedLayer,
  type CommunityPostSeedLayerState,
} from "@/lib/community/open-community-post";

type SeedLayerViewComponent = ComponentType<{ state: CommunityPostSeedLayerState }>;

/** 그림 부품(주제 줄·작성자 줄·화면 전환 계산) — 앱 시작 묶음에 넣지 않고 한가할 때 1번 받는다 */
let viewPromise: Promise<SeedLayerViewComponent> | null = null;
function loadSeedLayerView(): Promise<SeedLayerViewComponent> {
  viewPromise ??= import("@/components/community/CommunityPostEntrySeedLayer").then(
    (m) => m.CommunityPostEntrySeedLayerView,
    (err: unknown) => {
      viewPromise = null;
      throw err;
    }
  );
  return viewPromise;
}

const PRELOAD_IDLE_TIMEOUT_MS = 3_000;

/**
 * 라운지 글 읽기 첫 화면 층의 셸 쪽 — 셸에 1번(`ConditionalAppShell`). 하는 일만:
 * ① 주소 변화 알림(‹ 기록 유지 규칙) ② 층 상태 구독 ③ 그림 부품 미리 받기(한가할 때 1번).
 * 그림 부품은 **받아진 부품 자체를 상태로 들고** 그린다 — 지연 부품(`dynamic`)으로 감싸면 이미 받은 뒤에도 첫 그리기가
 * 한 번 멈춰(Suspense) 누른 프레임에 층이 안 나올 수 있다(재감사). 받아진 뒤에만 글 열기가 층을 켠다.
 */
export function CommunityPostEntrySeedLayerHost() {
  const pathname = usePathname();
  useEffect(() => {
    noteCommunityAppPathname(pathname);
  }, [pathname]);

  const [View, setView] = useState<SeedLayerViewComponent | null>(null);
  useEffect(() => {
    let cancelled = false;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const preload = () => {
      loadSeedLayerView().then(
        (C) => {
          if (cancelled) return;
          setView(() => C);
          markCommunityPostSeedLayerViewReady();
        },
        () => {
          /* 조각 받기 실패 — 층 없이 평소 이동(글 열기는 그대로) */
        }
      );
    };
    let cancelSchedule: () => void;
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(preload, { timeout: PRELOAD_IDLE_TIMEOUT_MS });
      cancelSchedule = () => w.cancelIdleCallback?.(id);
    } else {
      const t = window.setTimeout(preload, 1_500);
      cancelSchedule = () => window.clearTimeout(t);
    }
    return () => {
      cancelled = true;
      cancelSchedule();
    };
  }, []);

  const state = useSyncExternalStore(
    subscribeCommunityPostSeedLayer,
    getCommunityPostSeedLayerState,
    getCommunityPostSeedLayerServerState
  );
  if (!state || !View) return null;
  return <View key={`${state.postId}:${state.shownAt}`} state={state} />;
}
