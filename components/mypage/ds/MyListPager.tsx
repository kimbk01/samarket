"use client";

import { DibaySpinner } from "@/components/ui/DibaySpinner";
import { useCallback, useEffect, useId, useRef } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { LoadMoreFailedRow } from "@/components/net/LoadMoreFailedRow";
import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";
import type { AppResumeTrigger } from "@/lib/app-resume/app-resume-coordinator";
import { Sam } from "@/lib/ui/sam-component-classes";

/** 다음 쪽 자동 다시 받기는 연결 복귀만 — 앱 복귀는 화면 첫 쪽 다시 읽기가 맡는다 */
const LOAD_MORE_RETRY_TRIGGERS: readonly AppResumeTrigger[] = ["reconnect"];

export type MyListPagerProps = {
  hasMore: boolean;
  loading: boolean;
  /** 다음 페이지 실패 — 자동 로드를 멈추고 목록 끝 「불러오지 못했어요 · 다시 시도」 한 줄(`LoadMoreFailedRow`) */
  error?: boolean | null;
  onLoadMore: () => void | Promise<unknown>;
};

/**
 * 커서 "더 보기" (최종 설계 §1.2) — 하단 도달 시 자동 로드 + [더 보기] 버튼.
 * 실패 시 다음 쪽 실패 단일 정의 `LoadMoreFailedRow` + 연결 복귀 때 다음 쪽 1번 자동 다시 받기(네트워크 오류 안내 단일 정의).
 * 같은 페이저의 중복 호출은 `runSingleFlight` 로 하나로 합친다.
 * 첫 페이지 로딩·오류는 `MyStateView` 담당 — 이 부품은 목록 아래 추가 페이지만.
 */
export function MyListPager({ hasMore, loading, error, onLoadMore }: MyListPagerProps) {
  const { t } = useI18n();
  const flightKey = `mypage-list-pager:${useId()}`;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const failed = Boolean(error);

  /** Promise 를 돌려준다 — 실패 줄 「다시 시도」가 끝날 때까지 스피너 */
  const load = useCallback(
    () =>
      runSingleFlight(flightKey, async () => {
        await onLoadMore();
      }).catch(() => undefined),
    [flightKey, onLoadMore]
  );
  /** 다음 쪽 실패 중 연결이 돌아오면 그 다음 쪽만 1번 다시 받는다 — 부르는 화면은 이 등록을 따로 하지 않는다 */
  useRetryOnReconnect("my-list-pager", failed, load, LOAD_MORE_RETRY_TRIGGERS);

  const autoEnabled = hasMore && !loading && !failed;
  useEffect(() => {
    if (!autoEnabled) return;
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) load();
      },
      { rootMargin: "0px 0px 240px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [autoEnabled, load]);

  if (!hasMore && !failed) return null;

  if (failed) return <LoadMoreFailedRow onRetry={load} testId="my-list-pager-error" />;

  return (
    <div ref={sentinelRef} data-testid="my-list-pager" className="flex justify-center px-4 py-4">
      <button
        type="button"
        data-testid="my-list-pager-more"
        onClick={load}
        disabled={loading}
        aria-busy={loading}
        className={`${Sam.btn.ghostCombo} ${Sam.btn.sm} ${Sam.focusRing} min-w-[120px]`}
      >
        {loading ? (
          <DibaySpinner size="sm" label={t("common_loading")} />
        ) : (
          t("mypage_comp_ds_load_more")
        )}
      </button>
    </div>
  );
}
