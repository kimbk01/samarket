"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { NetworkStatusBar } from "@/components/net/NetworkStatusBar";
import { isCallSurfaceTransitionPath } from "@/components/route-transition/call-surface-transition-path";

/**
 * 네트워크 안내 띠 진입점 — 셸(`ConditionalAppShell`)이 그린다.
 * - 통화 화면: 예전 띠 그대로(기기 `offline` 이벤트일 때 예전 문구만) — 통화 변경 규정(통화 화면 표시 무변경).
 * - 그 밖: 단일 상태 띠 `NetworkStatusBar` (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §5-2).
 *   예전 위쪽 노란 알약(2줄 문장·탭을 덮고 누르기를 막음 — 결함 7)은 통화 화면 밖에서 쓰지 않는다.
 */
function useLegacyOnlineFlag(): boolean {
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

function CallSurfaceLegacyBanner() {
  const { t } = useI18n();
  const legacyOnline = useLegacyOnlineFlag();
  if (legacyOnline) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-network-notice="legacy"
      className="pointer-events-none fixed inset-x-0 top-0 z-[100] flex justify-center px-3 pt-[max(0.5rem,var(--safe-top))]"
    >
      <div className="pointer-events-auto max-w-lg rounded-full border border-[color:var(--overlay-border)] bg-[color:color-mix(in_srgb,#d4a017_10%,#fff)] px-4 py-2 text-center text-[length:var(--overlay-body-2-size)] font-medium text-[color:var(--overlay-warning)] shadow-[var(--overlay-elevation-1)]">
        {t("app_connectivity_offline")}
      </div>
    </div>
  );
}

export function WebConnectivityBanner() {
  const pathname = usePathname();
  if (isCallSurfaceTransitionPath(pathname)) return <CallSurfaceLegacyBanner />;
  return <NetworkStatusBar />;
}
