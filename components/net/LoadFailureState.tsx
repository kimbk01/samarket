"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibaySpinner } from "@/components/ui/DibaySpinner";
import { NetworkNoticeIcon, type LoadFailureIconTone } from "@/components/net/network-status-icons";
import {
  getNetworkHealthServerState,
  getNetworkHealthState,
  subscribeNetworkHealth,
  type NetworkHealthState,
} from "@/lib/net/network-health.client";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AppResumeTrigger } from "@/lib/app-resume/app-resume-coordinator";
import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";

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
type FailureCopy = { title: MessageKey; body: MessageKey; tone: Exclude<LoadFailureIconTone, "restored"> };

/**
 * 실패 종류 — 부르는 쪽이 아는 것만 넘긴다.
 * - `auto`(기본): 연결 판정으로 문구를 고른다. 판정이 정상이면 서버가 응답했는데 실패한 것 → 「불러오지 못했어요」(연결 탓으로 단정하지 않음 · 감사 2차 3번).
 * - `forbidden`: 권한 없음(403) — 다시 시도해도 같으므로 버튼 없이 문구만.
 */
export type LoadFailureReason = "auto" | "forbidden";

export function resolveLoadFailureCopy(health: NetworkHealthState, reason: LoadFailureReason = "auto"): FailureCopy {
  if (reason === "forbidden") {
    return { title: "load_fail_generic_title", body: "load_fail_forbidden_body", tone: "generic" };
  }
  if (health === "device_offline") {
    return { title: "load_fail_offline_title", body: "load_fail_offline_body", tone: "device_offline" };
  }
  if (health === "device_unstable") {
    return { title: "load_fail_unstable_title", body: "load_fail_later_body", tone: "device_unstable" };
  }
  if (health === "dibay_unreachable") {
    return { title: "load_fail_dibay_title", body: "load_fail_later_body", tone: "dibay_unreachable" };
  }
  return { title: "load_fail_generic_title", body: "load_fail_later_body", tone: "generic" };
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

/** 화면이 이미 앱 복귀 때 스스로 다시 읽을 때 쓰는 자동 다시 읽기 신호 — 연결 복귀만 */
export const LOAD_FAILURE_RECONNECT_ONLY: readonly AppResumeTrigger[] = ["reconnect"];

export function LoadFailureState({
  onRetry,
  className = "",
  compact = false,
  testId,
  reason = "auto",
  detail,
  autoRetryOnReconnect = true,
  autoRetryTriggers,
}: {
  /** 그 화면 첫 쪽 제자리 다시 읽기. Promise 를 돌려주면 끝날 때까지 스피너 */
  onRetry?: () => unknown;
  className?: string;
  /** 홈 섹션처럼 좁은 칸 — 위아래 여백만 줄인다 */
  compact?: boolean;
  testId?: string;
  reason?: LoadFailureReason;
  /**
   * 서버가 알려 준 뜻 있는 이유(로그인 필요·설정 안 됨·없는 글 등) — 연결이 정상일 때만 설명 줄 대신 보인다.
   * 연결 문제(끊김·느림·DIBAY)일 때는 연결 문구가 더 정확하므로 쓰지 않는다(재감사 결함 4).
   */
  detail?: string | null;
  /**
   * 연결이 돌아오거나 앱이 다시 보이면 `onRetry` 를 1번 부른다(설계 §5-3·C 「실패 화면 자동 다시 읽기」 · 최종 감사 2026-12-06 결함 4).
   * 화면이 이미 `useRetryOnReconnect` 로 같은 다시 읽기를 등록했으면 `false` — 두 번 부르지 않게.
   */
  autoRetryOnReconnect?: boolean;
  /**
   * 자동 다시 읽기 신호 — 기본은 연결 복귀·앱 복귀 둘 다.
   * 화면이 이미 앱 복귀 때 스스로 다시 읽으면(`useRefetchOnPageShowRestore` 등) `["reconnect"]` — 앱 복귀 1번에 요청 2번 나가지 않게(재감사 2차).
   */
  autoRetryTriggers?: readonly AppResumeTrigger[];
}) {
  const { t } = useI18n();
  /** 다시 읽기마다 이 화면이 사라졌다 다시 그려져도 같은 경로·같은 실패 화면이면 같은 순환 막기 기록 */
  const [retryGuardKey] = useState(
    () => `load-failure:${typeof window === "undefined" ? "" : window.location.pathname}:${testId ?? ""}`
  );
  const autoRetryActive = autoRetryOnReconnect && reason !== "forbidden" && !!onRetry;
  const onRetryRef = useRef(onRetry);
  useEffect(() => {
    onRetryRef.current = onRetry;
  }, [onRetry]);
  const autoRetry = useCallback(() => onRetryRef.current?.(), []);
  useRetryOnReconnect(testId ?? "load-failure", autoRetryActive, autoRetry, autoRetryTriggers, { guardKey: retryGuardKey });
  const health = useHealthWithBrowserOffline();
  const copy = resolveLoadFailureCopy(health, reason);
  const detailText = detail?.trim() && copy.tone === "generic" && reason !== "forbidden" ? detail.trim() : null;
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
      result = onRetry?.();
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
      <p className="mt-1 text-[13px] leading-5 text-sam-muted" data-load-failure-detail={detailText ? "" : undefined}>
        {detailText ?? t(copy.body)}
      </p>
      {reason === "forbidden" || !onRetry ? null : (
      <button
        type="button"
        onClick={handleRetry}
        disabled={retrying}
        aria-busy={retrying}
        aria-label={retrying ? t("load_fail_retrying") : undefined}
        className="mt-4 inline-flex h-10 min-w-[8.5rem] items-center justify-center rounded-ui-rect bg-sam-primary px-5 text-[14px] font-bold text-sam-on-primary active:bg-sam-primary-hover disabled:opacity-90"
      >
        {retrying ? (
          <DibaySpinner size="sm" tone="current" decorative />
        ) : (
          t("common_retry")
        )}
      </button>
      )}
    </div>
  );
}
