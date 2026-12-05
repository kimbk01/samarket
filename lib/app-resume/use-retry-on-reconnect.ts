"use client";

import { useEffect, useId, useRef } from "react";
import { registerAppResumeTask } from "@/lib/app-resume/app-resume-coordinator.client";
import type { AppResumeTrigger } from "@/lib/app-resume/app-resume-coordinator";

/**
 * 실패 화면 자동 다시 읽기 (설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D3 · Owner 「PR A 구현」).
 *
 * 화면이 **오류 상태일 때만**(`active`) 복귀 조정자에 작업을 등록해, 연결이 돌아오거나(`reconnect`) 앱이 다시 보이면(`resume`)
 * 그 화면의 기존 「다시 시도」 함수를 부른다. 오류가 풀리거나 화면이 사라지면 해제한다.
 * - **연결 복귀로 부르는 것은 화면이 보이는 구간(앱 복귀~다음 숨김)당 1회.** 독립 재감사 F1·N1(2026-12-03):
 *   느린 API 하나 + 다른 요청 성공이 「문제 → 정상」 신호를 반복해, 다시 시도 → 또 멈춤 → 또 신호의 순환이 생길 수 있었다.
 *   다시 시도는 시작하자마자 오류 상태를 풀기 때문에 「오류가 풀리면 권한 재부여」로는 순환을 못 막는다 → 권한을
 *   조정자의 복귀 순번(`ctx.epoch`)에 묶는다: 같은 순번에서는 1회, 앱이 한 번이라도 다시 보이면(이 화면이 그때 정상이었어도)
 *   새 순번이라 다시 1회(재감사 3차 — 불리언 표시가 정상인 복귀를 못 봐 다음 끊김에서 영영 막히던 문제). 앱 복귀 다시 시도는 매번 1회.
 *   (같은 보이는 구간에서 두 번째 오류는 「다시 시도」 버튼·다음 앱 복귀가 맡는다.)
 *   앱 복귀·연결 복귀가 같은 순번에서 5초 안에 겹치면 1번만 읽는다(감사 2차 §7-9). 5초가 지난 뒤 연결 복귀는 다시 읽는다 —
 *   끊긴 채 복귀해 앱 복귀 다시 읽기가 실패한 화면이 연결이 돌아왔을 때 실패로 남지 않게(재감사 2026-12-05 결함 1).
 * - 같은 작업이 실행 중이면 겹쳐 부르지 않는다(조정자). 문서 새로고침 금지 — `retry` 는 제자리 다시 읽기.
 * - 성공한 화면은 등록하지 않으므로 평상시 요청 0. 화면 인스턴스마다 다른 작업 ID(같은 화면 두 개가 서로 덮지 않음).
 */
/** 앱 복귀·연결 복귀 겹침 판정 창 — 조정자 관문 기다림 최대 1.5초 + 여유 */
export const RETRY_ON_RECONNECT_OVERLAP_MS = 5_000;

export function useRetryOnReconnect(
  name: string,
  active: boolean,
  retry: () => unknown,
  triggers: readonly AppResumeTrigger[] = ["resume", "reconnect"]
): void {
  const instanceId = useId();
  const retryRef = useRef(retry);
  /** 연결 복귀 다시 시도를 마지막으로 쓴 복귀 순번 */
  const reconnectEpochRef = useRef<number | null>(null);
  /** 마지막으로 다시 읽은 순번·시각(복귀 종류 무관) — 겹침 막기 */
  const lastRunRef = useRef<{ epoch: number; at: number } | null>(null);
  useEffect(() => {
    retryRef.current = retry;
  }, [retry]);

  const triggerKey = triggers.join(",");
  useEffect(() => {
    if (!active) return;
    return registerAppResumeTask({
      id: `retry-on-reconnect:${name}:${instanceId}`,
      lane: "auth",
      auth: "none",
      triggers: triggerKey.split(",") as AppResumeTrigger[],
      run: async (ctx) => {
        if (ctx.trigger === "reconnect" && reconnectEpochRef.current === ctx.epoch) return;
        const now = Date.now();
        const last = lastRunRef.current;
        if (last && last.epoch === ctx.epoch && now - last.at < RETRY_ON_RECONNECT_OVERLAP_MS) return;
        if (ctx.trigger === "reconnect") reconnectEpochRef.current = ctx.epoch;
        lastRunRef.current = { epoch: ctx.epoch, at: now };
        await retryRef.current();
      },
    });
  }, [name, instanceId, active, triggerKey]);
}
