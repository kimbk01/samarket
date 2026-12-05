"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { NetworkNoticeIcon, type NetworkNoticeTone } from "@/components/net/network-status-icons";
import {
  getNetworkHealthCause,
  getNetworkHealthServerState,
  getNetworkHealthState,
  subscribeNetworkHealth,
  type NetworkHealthState,
} from "@/lib/net/network-health.client";
import { noteEntryNetworkNotice } from "@/lib/telemetry/entry-telemetry.client";
import type { MessageKey } from "@/lib/i18n/messages";

/**
 * 네트워크 상태 띠 — 단일 정의 (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §5-2 · Owner 「승인, 구현 진행」 2026-12-05).
 *
 * 레거시 앱 실측(유튜브·페이스북, 12-05)과 같은 구조: 내용은 그대로 두고 아래쪽 한 줄로만 알린다 · 누를 버튼 없음 ·
 * 연결이 돌아오면 초록 「다시 연결됨」 2초 → 사라짐. 위치·색은 `app/app-bottom-nav.css` `.network-status-bar`.
 * 판정은 `lib/net/network-health.client.ts` 하나. 화면 안 실패 상자와 같이 띄우지 않는다(화면은 `LoadFailureState`).
 * 통화 화면은 이 띠를 그리지 않는다 — `WebConnectivityBanner` 가 예전 띠를 그대로 그린다(통화 변경 규정).
 */
export const NETWORK_STATUS_BAR_RESTORED_MS = 2_000;
/** 띠가 하단 탭 위에 있을 때 높이 — 떠 있는 버튼 올림 값(CSS `--network-status-bar-h`)과 같다 */
export const NETWORK_STATUS_BAR_HEIGHT_PX = 32;

const LABEL: Record<NetworkNoticeTone, MessageKey> = {
  device_offline: "net_bar_offline",
  device_unstable: "net_bar_unstable",
  dibay_unreachable: "net_bar_dibay",
  restored: "net_bar_restored",
};

function useBrowserOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    if (typeof navigator === "undefined") return;
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

/** 띠에 보일 문제 상태 — 판정이 정상이어도 브라우저가 끊김이면 끊김(예전 띠와 같은 기준) */
export function resolveNetworkNoticeProblem(health: NetworkHealthState, browserOnline: boolean): Exclude<NetworkHealthState, "ok"> | null {
  if (health !== "ok") return health;
  return browserOnline ? null : "device_offline";
}

export function NetworkStatusBar() {
  const { t } = useI18n();
  const health = useSyncExternalStore(subscribeNetworkHealth, getNetworkHealthState, getNetworkHealthServerState);
  const browserOnline = useBrowserOnline();
  const problem = resolveNetworkNoticeProblem(health, browserOnline);
  const [restored, setRestored] = useState(false);
  const prevProblemRef = useRef<typeof problem>(null);
  const lastNotedRef = useRef<NetworkHealthState>("ok");

  /** 문제 → 정상 전환에서만 「다시 연결됨」 2초 */
  useEffect(() => {
    const prev = prevProblemRef.current;
    prevProblemRef.current = problem;
    if (problem) {
      setRestored(false);
      return;
    }
    if (!prev) return;
    setRestored(true);
    const timer = window.setTimeout(() => setRestored(false), NETWORK_STATUS_BAR_RESTORED_MS);
    return () => window.clearTimeout(timer);
  }, [problem]);

  /** 진입 기록 1줄 — 판정 상태가 바뀔 때(문서당 상한은 기록 쪽) */
  useEffect(() => {
    if (health === lastNotedRef.current) return;
    lastNotedRef.current = health;
    noteEntryNetworkNotice(health, getNetworkHealthCause());
  }, [health]);

  const tone: NetworkNoticeTone | null = problem ?? (restored ? "restored" : null);

  /** 떠 있는 버튼 올림 — 띠가 보이는 동안 html 표시만 단다. 올림 값은 띠가 아래쪽 전체 폭일 때만 CSS 가 준다(`app/app-bottom-nav.css`) */
  useEffect(() => {
    const root = document.documentElement;
    if (!tone) {
      root.removeAttribute("data-network-notice");
      return;
    }
    root.setAttribute("data-network-notice", tone);
    return () => {
      root.removeAttribute("data-network-notice");
    };
  }, [tone]);

  if (!tone) return null;
  return (
    <div role="status" aria-live="polite" className="network-status-bar" data-tone={tone} data-network-notice={tone}>
      <NetworkNoticeIcon tone={tone} />
      <span>{t(LABEL[tone])}</span>
    </div>
  );
}
