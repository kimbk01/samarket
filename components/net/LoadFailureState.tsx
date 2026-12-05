"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { NetworkNoticeIcon, type NetworkNoticeTone } from "@/components/net/network-status-icons";
import {
  getNetworkHealthServerState,
  getNetworkHealthState,
  subscribeNetworkHealth,
  type NetworkHealthState,
} from "@/lib/net/network-health.client";
import type { MessageKey } from "@/lib/i18n/messages";

/**
 * 「내용 없음 + 불러오기 실패」 화면 — 단일 정의 (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §5-1 B·D ·
 * Owner 「승인, 구현 진행」 2026-12-05).
 *
 * 규칙:
 * - **내용이 화면에 있으면 이 화면을 쓰지 않는다** — 내용 그대로 + 상태 띠(`NetworkStatusBar`)만(§5-1 A).
 * - 아이콘·제목·설명 1줄·채운 버튼 「다시 시도」. 문구는 띠 판정(끊김·느림·DIBAY)에 맞춰 하나.
 * - 「다시 시도」 = 그 화면 첫 쪽만 제자리 다시 읽기(부르는 쪽 `onRetry`). 누르면 버튼 자리 스피너 · 끝날 때까지 다시 못 누름(D).
 * - 연결 복귀 자동 다시 읽기는 부르는 쪽 `useRetryOnReconnect` 가 한다(이 화면은 그리기만).
 */
type FailureCopy = { title: MessageKey; body: MessageKey; tone: Exclude<NetworkNoticeTone, "restored"> };

export function resolveLoadFailureCopy(health: NetworkHealthState): FailureCopy {
  if (health === "device_offline") {
    return { title: "load_fail_offline_title", body: "load_fail_offline_body", tone: "device_offline" };
  }
  if (health === "device_unstable") {
    return { title: "load_fail_unstable_title", body: "load_fail_later_body", tone: "device_unstable" };
  }
  /** DIBAY 서버 쪽이거나 아직 판정 전 — 휴대폰 탓으로 단정하지 않는다 */
  return { title: "load_fail_dibay_title", body: "load_fail_later_body", tone: "dibay_unreachable" };
}

function useHealthWithBrowserOffline(): NetworkHealthState {
  const health = useSyncExternalStore(subscribeNetworkHealth, getNetworkHealthState, getNetworkHealthServerState);
  const [browserOffline, setBrowserOffline] = useState(false);
  useEffect(() => {
    if (typeof navigator === "undefined") return;
    setBrowserOffline(navigator.onLine === false);
    const on = () => setBrowserOffline(false);
    const off = () => setBrowserOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return health === "ok" && browserOffline ? "device_offline" : health;
}

export function LoadFailureState({
  onRetry,
  className = "",
  compact = false,
  testId,
}: {
  /** 그 화면 첫 쪽 제자리 다시 읽기. Promise 를 돌려주면 끝날 때까지 스피너 */
  onRetry: () => unknown;
  className?: string;
  /** 홈 섹션처럼 좁은 칸 — 위아래 여백만 줄인다 */
  compact?: boolean;
  testId?: string;
}) {
  const { t } = useI18n();
  const health = useHealthWithBrowserOffline();
  const copy = resolveLoadFailureCopy(health);
  const [retrying, setRetrying] = useState(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const handleRetry = useCallback(() => {
    if (retrying) return;
    setRetrying(true);
    let result: unknown;
    try {
      result = onRetry();
    } catch {
      result = null;
    }
    void Promise.resolve(result)
      .catch(() => undefined)
      .finally(() => {
        if (aliveRef.current) setRetrying(false);
      });
  }, [onRetry, retrying]);

  return (
    <div
      role="alert"
      data-load-failure={copy.tone}
      data-testid={testId}
      className={`flex flex-col items-center justify-center px-6 text-center ${compact ? "py-6" : "py-14"} ${className}`}
    >
      <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-sam-surface-muted text-sam-muted">
        <NetworkNoticeIcon tone={copy.tone} className="h-7 w-7" />
      </span>
      <p className="text-[15px] font-bold text-sam-fg">{t(copy.title)}</p>
      <p className="mt-1 text-[13px] leading-5 text-sam-muted">{t(copy.body)}</p>
      <button
        type="button"
        onClick={handleRetry}
        disabled={retrying}
        aria-busy={retrying}
        aria-label={retrying ? t("load_fail_retrying") : undefined}
        className="mt-4 inline-flex h-10 min-w-[8.5rem] items-center justify-center rounded-ui-rect bg-sam-primary px-5 text-[14px] font-bold text-sam-on-primary active:bg-sam-primary-hover disabled:opacity-90"
      >
        {retrying ? (
          <span
            aria-hidden
            className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none"
          />
        ) : (
          t("common_retry")
        )}
      </button>
    </div>
  );
}
