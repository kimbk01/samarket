"use client";

import { useEffect, useRef, useState } from "react";

/** 입력 없음 쉼에서 「입력」으로 보는 이벤트 — 마우스·키보드·터치·휠 */
export const ADMIN_AUTO_REFRESH_ACTIVITY_EVENTS = ["pointerdown", "mousemove", "keydown", "wheel", "touchstart"] as const;

/**
 * 관리자 화면 주기 갱신 공통 규칙 (자동 갱신 부하 방지).
 * - 탭이 보이지 않으면 멈춘다. 다시 보이면 마지막 실행이 주기보다 오래됐을 때만 한 번 실행한다.
 * - 이전 실행이 끝나지 않았으면 이번 차례는 건너뛴다 (같은 요청 겹침 방지).
 * - `paused` (모달·처리 중 등) 동안은 실행하지 않는다.
 * - 화면을 떠나면(언마운트) 타이머·이벤트를 정리한다.
 * - `idlePauseMs` (선택, 기본 꺼짐 — 2026-11-29 대시보드 자동 갱신 호출 비용 설계 C): 마우스·키보드·터치 입력이
 *   이 시간 동안 없으면 자동 갱신을 쉰다(반환 `idle: true`). 입력이나 창 다시 보임이 오면 바로 1번 실행하고
 *   그때부터 다시 주기대로 돈다. 켜 두고 안 보는 창이 하루 종일 조회하는 것을 막는다.
 *   켜는 화면만 쓴다 — 지금은 대시보드만(운영 콘솔·배달 알림·배달 운영·알림 캠페인 상세는 그대로).
 * 첫 조회(화면 진입·조건 변경)는 이 훅이 아니라 화면이 직접 한다.
 */
export function useAdminAutoRefresh(
  run: () => Promise<unknown> | void,
  opts: { intervalMs: number; enabled?: boolean; paused?: boolean; idlePauseMs?: number }
): { idle: boolean } {
  const runRef = useRef(run);
  const pausedRef = useRef(opts.paused === true);
  const inFlight = useRef(false);
  const lastRunAt = useRef(Date.now());
  const lastInputAt = useRef(Date.now());
  const idleRef = useRef(false);
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    runRef.current = run;
  }, [run]);
  useEffect(() => {
    pausedRef.current = opts.paused === true;
  }, [opts.paused]);

  const enabled = opts.enabled !== false;
  const { intervalMs } = opts;
  const idlePauseMs = opts.idlePauseMs != null && opts.idlePauseMs > 0 ? opts.idlePauseMs : 0;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;
    lastRunAt.current = Date.now();
    lastInputAt.current = Date.now();
    idleRef.current = false;
    setIdle(false);
    const markIdle = (v: boolean) => {
      if (idleRef.current === v) return;
      idleRef.current = v;
      setIdle(v);
    };
    const tick = async () => {
      if (document.visibilityState !== "visible" || pausedRef.current || inFlight.current) return;
      if (idlePauseMs > 0 && Date.now() - lastInputAt.current >= idlePauseMs) {
        markIdle(true);
        return;
      }
      inFlight.current = true;
      lastRunAt.current = Date.now();
      try {
        await runRef.current();
      } finally {
        inFlight.current = false;
      }
    };
    let id = setInterval(() => void tick(), intervalMs);
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;
    /** 쉼에서 깨어남 — 바로 1번(다음 차례: 이 입력이 새로고침·탭 누름이면 그 조회가 먼저 시작되게) + 주기를 지금부터 다시 */
    const resume = () => {
      markIdle(false);
      clearInterval(id);
      id = setInterval(() => void tick(), intervalMs);
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        void tick();
      }, 0);
    };
    /**
     * 마우스가 실제로 움직였을 때만 입력 — 커서를 둔 채 화면 내용이 바뀌면 브라우저가 같은 자리 mousemove 를 보낼 수 있어
     * (독립 재감사 2026-11-29) 그것까지 세면 쉼이 영영 걸리지 않는다.
     */
    let lastPointer: { x: number; y: number } | null = null;
    const onActivity = (ev: Event) => {
      if (ev.type === "mousemove") {
        const m = ev as MouseEvent;
        const at = { x: m.screenX, y: m.screenY };
        const same = lastPointer != null && lastPointer.x === at.x && lastPointer.y === at.y;
        lastPointer = at;
        if (same) return;
      }
      lastInputAt.current = Date.now();
      if (idleRef.current) resume();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (idlePauseMs > 0) {
        lastInputAt.current = Date.now();
        if (idleRef.current) {
          resume();
          return;
        }
      }
      if (Date.now() - lastRunAt.current >= intervalMs) void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    if (idlePauseMs > 0) {
      for (const ev of ADMIN_AUTO_REFRESH_ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { passive: true, capture: true });
    }
    return () => {
      clearInterval(id);
      if (resumeTimer) clearTimeout(resumeTimer);
      /** 자동 갱신을 끄면(enabled false) 쉼 표시도 거둔다 */
      markIdle(false);
      document.removeEventListener("visibilitychange", onVisible);
      if (idlePauseMs > 0) {
        for (const ev of ADMIN_AUTO_REFRESH_ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity, { capture: true });
      }
    };
  }, [enabled, intervalMs, idlePauseMs]);

  return { idle };
}
