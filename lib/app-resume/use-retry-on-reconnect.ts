"use client";

import { useEffect, useId, useRef } from "react";
import { registerAppResumeTask } from "@/lib/app-resume/app-resume-coordinator.client";
import { getConnectivityRestoredSeq } from "@/lib/net/connectivity-restored-event";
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
 *   앱 복귀·연결 복귀가 같은 순번에서 5초 안에 겹치면 그 자리에서는 1번만 읽는다(감사 2차 §7-9). 5초가 지난 뒤 연결 복귀는 다시 읽는다 —
 *   끊긴 채 복귀해 앱 복귀 다시 읽기가 실패한 화면이 연결이 돌아왔을 때 실패로 남지 않게(재감사 2026-12-05 결함 1).
 * - **놓친 연결 복귀 신호도 1번 받는다** (최종 감사 2026-12-06 결함 1 — 실패 화면이 남던 두 경우):
 *   ① 5초 안이라 미룬 연결 복귀: 창이 끝날 때까지 화면이 여전히 실패면(작업이 아직 등록돼 있으면) 그때 1번 읽는다.
 *      앞 다시 읽기가 성공해 오류가 풀리면 등록 해제와 함께 취소된다 → 성공한 화면은 두 번 읽지 않는다.
 *   ② 다시 읽기가 오류를 잠깐 풀어 작업이 빠진 사이에 온 연결 복귀: 다시 실패해 등록될 때 마지막 다시 읽기 뒤에 신호가 있었으면 1번 읽는다.
 *   ③ 다시 읽는 동안(조정자가 같은 작업 실행 중이라 신호를 넘기지 않음) 온 연결 복귀: 끝났는데 여전히 실패면 1번 더.
 *   ①은 연결 복귀 1회 권한, ②③은 따로 둔 「따라잡기 1회」 권한(같은 순번 1회)을 쓴다 — 오래된 신호로 따라잡기가 헛돌아도
 *   진짜 연결 복귀 권한은 남는다(재감사 B). 같은 순번 최대 2번 → 순환 없음.
 * - 같은 작업이 실행 중이면 겹쳐 부르지 않는다(조정자). 문서 새로고침 금지 — `retry` 는 제자리 다시 읽기.
 * - 성공한 화면은 등록하지 않으므로 평상시 요청 0. 화면 인스턴스마다 다른 작업 ID(같은 화면 두 개가 서로 덮지 않음).
 */
/** 앱 복귀·연결 복귀 겹침 판정 창 — 조정자 관문 기다림 최대 1.5초 + 여유 */
export const RETRY_ON_RECONNECT_OVERLAP_MS = 5_000;

/**
 * 순환·겹침 막기 기록.
 * - `reconnectEpoch`: 연결 복귀 1회 권한을 쓴 순번 (진짜 연결 복귀 신호 · 5초 창 뒤로 미룬 신호)
 * - `catchupEpoch`: 놓친 신호 따라잡기 1회를 쓴 순번 — 연결 복귀 권한과 따로 둔다. 따라잡기는 신호가 오래된 것인지
 *   (화면이 정상이던 동안 온 신호인지) 가릴 수 없어서, 그것이 권한을 써 버리면 진짜 연결 복귀 때 다시 읽지 못한다(재감사 B).
 * - `lastRun`: 마지막으로 다시 읽은 순번·시각(복귀 종류 무관) — 겹침 막기
 */
type RetryGuard = {
  reconnectEpoch: number | null;
  catchupEpoch: number | null;
  lastRun: { epoch: number; at: number; seq: number } | null;
};

const newRetryGuard = (): RetryGuard => ({ reconnectEpoch: null, catchupEpoch: null, lastRun: null });

/**
 * 실패 화면이 다시 읽기마다 사라졌다 다시 그려지는 경우(공통 실패 화면 `LoadFailureState`)의 기록 — 화면 인스턴스가 바뀌어도
 * 같은 열쇠면 같은 기록을 써서 「같은 순번 연결 복귀 1회」가 유지된다(최종 감사 2026-12-06 결함 4 · 재감사 F1·N1 순환 차단 유지).
 * 같은 열쇠 실패 화면이 **동시에** 여러 개면 자리 번호(#0·#1…)로 나눠 서로 막지 않는다(재감사 C — 내정보 설정 화면 칸 2개 등).
 * 하나가 사라졌다 다시 그려지면 비어 있는 가장 작은 자리 = 같은 기록. 오래된 것부터 지워 개수를 묶는다.
 */
const sharedRetryGuards = new Map<string, RetryGuard>();
const SHARED_RETRY_GUARD_MAX = 64;
/** 지금 화면에 떠 있는 실패 화면이 쓰는 자리 */
const occupiedRetryGuardSlots = new Set<string>();

function claimSharedRetryGuard(key: string): { slot: string; guard: RetryGuard } {
  let i = 0;
  while (occupiedRetryGuardSlots.has(`${key}#${i}`)) i += 1;
  const slot = `${key}#${i}`;
  occupiedRetryGuardSlots.add(slot);
  let g = sharedRetryGuards.get(slot);
  if (!g) {
    g = newRetryGuard();
    sharedRetryGuards.set(slot, g);
    if (sharedRetryGuards.size > SHARED_RETRY_GUARD_MAX) {
      for (const k of sharedRetryGuards.keys()) {
        if (!occupiedRetryGuardSlots.has(k)) {
          sharedRetryGuards.delete(k);
          break;
        }
      }
    }
  }
  return { slot, guard: g };
}

function currentPathname(): string {
  return typeof window === "undefined" ? "" : window.location.pathname;
}

export type RetryOnReconnectOptions = {
  /** 주면 순환·겹침 기록을 이 열쇠로 공유 — 다시 읽기마다 다시 그려지는 실패 화면용 */
  guardKey?: string;
};

export function useRetryOnReconnect(
  name: string,
  active: boolean,
  retry: () => unknown,
  triggers: readonly AppResumeTrigger[] = ["resume", "reconnect"],
  options?: RetryOnReconnectOptions
): void {
  const instanceId = useId();
  const retryRef = useRef(retry);
  /** 이 화면 인스턴스의 기록 (열쇠 없을 때) */
  const ownGuardRef = useRef<RetryGuard>(newRetryGuard());
  const guardKey = options?.guardKey;
  useEffect(() => {
    retryRef.current = retry;
  }, [retry]);

  const triggerKey = triggers.join(",");
  useEffect(() => {
    if (!active) return;
    const claimed = guardKey ? claimSharedRetryGuard(guardKey) : null;
    const claimedPath = currentPathname();
    const g = claimed ? claimed.guard : ownGuardRef.current;
    const listensReconnect = triggerKey.split(",").includes("reconnect");
    let alive = true;
    /** 이 등록에서 다시 읽기가 진행 중 — 늦은 다시 읽기가 겹쳐 나가지 않게(진행 중 신호는 끝난 뒤 따라잡기가 맡는다) */
    let running = false;
    let lateTimer: ReturnType<typeof setTimeout> | null = null;
    const appVisible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
    /** 조정자 밖 늦은 다시 읽기 — 숨김·진행 중이면 하지 않는다(다음 앱 복귀·끝난 뒤 따라잡기가 맡음 · 재감사 E) */
    const runLate = (epoch: number, kind: "reconnect" | "catchup") => {
      if (!alive || running || !appVisible()) return;
      if (kind === "reconnect") {
        if (g.reconnectEpoch === epoch) return;
        g.reconnectEpoch = epoch;
      } else {
        if (g.catchupEpoch === epoch) return;
        g.catchupEpoch = epoch;
      }
      g.lastRun = { epoch, at: Date.now(), seq: getConnectivityRestoredSeq() };
      void retryRef.current();
    };
    // ② 다시 읽기 중(작업 빠짐)에 온 연결 복귀 — 다시 실패해 등록되는 지금 1번 (따라잡기 권한)
    const last = g.lastRun;
    if (listensReconnect && last && getConnectivityRestoredSeq() > last.seq && g.catchupEpoch !== last.epoch) {
      lateTimer = setTimeout(() => {
        lateTimer = null;
        runLate(last.epoch, "catchup");
      }, 0);
    }
    const unregister = registerAppResumeTask({
      id: `retry-on-reconnect:${name}:${instanceId}`,
      lane: "auth",
      auth: "none",
      triggers: triggerKey.split(",") as AppResumeTrigger[],
      run: async (ctx) => {
        if (ctx.trigger === "reconnect" && g.reconnectEpoch === ctx.epoch) return;
        const now = Date.now();
        const seqAtStart = getConnectivityRestoredSeq();
        const prev = g.lastRun;
        if (prev && prev.epoch === ctx.epoch && now - prev.at < RETRY_ON_RECONNECT_OVERLAP_MS) {
          // ① 5초 안 연결 복귀 — 창 끝까지 여전히 실패면 그때 1번 (성공해 해제되면 아래 정리로 취소)
          if (ctx.trigger === "reconnect" && lateTimer === null) {
            lateTimer = setTimeout(() => {
              lateTimer = null;
              runLate(ctx.epoch, "reconnect");
            }, prev.at + RETRY_ON_RECONNECT_OVERLAP_MS - now);
          }
          return;
        }
        if (ctx.trigger === "reconnect") g.reconnectEpoch = ctx.epoch;
        g.lastRun = { epoch: ctx.epoch, at: now, seq: seqAtStart };
        running = true;
        try {
          await retryRef.current();
        } finally {
          running = false;
        }
        // 다시 읽는 동안 온 연결 복귀 — 조정자는 같은 작업이 실행 중이면 신호를 넘기지 않는다(재감사 D).
        // 끝났는데 화면이 여전히 실패(이 등록이 살아 있음)면 1번 더 (따라잡기 권한)
        if (
          alive &&
          listensReconnect &&
          !ctx.signal.aborted &&
          getConnectivityRestoredSeq() > seqAtStart &&
          g.catchupEpoch !== ctx.epoch &&
          g.reconnectEpoch !== ctx.epoch
        ) {
          g.catchupEpoch = ctx.epoch;
          g.lastRun = { epoch: ctx.epoch, at: Date.now(), seq: getConnectivityRestoredSeq() };
          await retryRef.current();
        }
      },
    });
    return () => {
      alive = false;
      if (lateTimer !== null) clearTimeout(lateTimer);
      if (claimed) {
        occupiedRetryGuardSlots.delete(claimed.slot);
        // 기록은 「자동 다시 읽기 때문에 실패 화면이 잠깐 내려간」 경우에만 남긴다(다시 실패해 올라올 때 같은 순번 1회 유지).
        // 화면 이동·직접 「다시 시도」·데이터 도착처럼 다른 이유로 내려가면 지운다 — 같은 복귀 구간에 다시 들어와 또 실패해도
        // 연결 복귀 자동 다시 읽기가 막히지 않게(재감사 2차 낮음).
        const sinceAutoRun = g.lastRun ? Date.now() - g.lastRun.at : Number.POSITIVE_INFINITY;
        const samePath = currentPathname() === claimedPath;
        if (!(samePath && (running || sinceAutoRun < RETRY_ON_RECONNECT_OVERLAP_MS))) {
          sharedRetryGuards.delete(claimed.slot);
        }
      }
      unregister();
    };
  }, [name, instanceId, active, triggerKey, guardKey]);
}
