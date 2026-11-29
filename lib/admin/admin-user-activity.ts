"use client";

/**
 * 관리자 화면 「입력」 감지 공용 (2026-11-29 · 대시보드 자동 갱신 호출 비용 설계 C · 관리자 종 같은 규칙 · Owner 「넣어라」).
 * 마우스·키보드·터치·휠. 마우스는 실제로 움직였을 때만 — 커서를 둔 채 화면 내용이 바뀌면 브라우저가 같은 자리
 * mousemove 를 보낼 수 있어(독립 재감사 2026-11-29) 그것까지 세면 쉼이 영영 걸리지 않는다.
 */
export const ADMIN_USER_ACTIVITY_EVENTS = ["pointerdown", "mousemove", "keydown", "wheel", "touchstart"] as const;

/** 입력이 올 때마다 `cb`. 반환 = 해제 */
export function subscribeAdminUserActivity(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  let lastPointer: { x: number; y: number } | null = null;
  const onActivity = (ev: Event) => {
    if (ev.type === "mousemove") {
      const m = ev as MouseEvent;
      const at = { x: m.screenX, y: m.screenY };
      const same = lastPointer != null && lastPointer.x === at.x && lastPointer.y === at.y;
      lastPointer = at;
      if (same) return;
    }
    cb();
  };
  for (const ev of ADMIN_USER_ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { passive: true, capture: true });
  return () => {
    for (const ev of ADMIN_USER_ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity, { capture: true });
  };
}
