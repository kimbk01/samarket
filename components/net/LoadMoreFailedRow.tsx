"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibaySpinner } from "@/components/ui/DibaySpinner";

/**
 * 목록 끝 「더 불러오지 못했어요 · 다시 시도」 한 줄 — 다음 쪽 실패 단일 정의
 * (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-1 · 시안 §6① · Owner 「24건 모두 구현」 2026-12-05).
 *
 * 다음 쪽 실패를 「목록 끝」으로 보이지 않는다(거짓 「모두 불러옴」 금지). 누르면 그 다음 쪽만 다시 받는다.
 * 연결 문제면 하단 띠가 함께 보이고, 연결 복귀 때 부르는 쪽이 자동으로 1회 다시 받는다.
 */
export function LoadMoreFailedRow({ onRetry, testId }: { onRetry: () => unknown; testId?: string }) {
  const { t } = useI18n();
  const [retrying, setRetrying] = useState(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const handle = useCallback(() => {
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
      data-load-more-failed
      data-testid={testId}
      className="flex items-center justify-center gap-2 border-t border-sam-border px-4 py-3 text-[13px] text-sam-muted"
    >
      <span>{t("load_more_failed")}</span>
      <button
        type="button"
        onClick={handle}
        disabled={retrying}
        aria-busy={retrying}
        className="inline-flex min-h-8 min-w-[4.5rem] items-center justify-center rounded-ui-rect px-2 font-bold text-sam-primary disabled:opacity-90"
      >
        {retrying ? <DibaySpinner size="sm" tone="current" decorative /> : t("common_retry")}
      </button>
    </div>
  );
}
