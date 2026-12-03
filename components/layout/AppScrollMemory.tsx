"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  appScrollKey,
  captureAppScroll,
  ensureAppScrollManualRestoration,
  getAppScrollRoot,
  isAppScrollMemoryPath,
  isAppScrollVisitTrackedPath,
  noteAppScrollVisit,
  readAppScroll,
  restoreAppScroll,
  saveAppScroll,
  scrollAppToTopUnlessAppliedForKey,
} from "@/lib/navigation/app-scroll-memory";
import { isBottomNavShowing } from "@/lib/main-menu/bottom-nav-controller";

const SAVE_THROTTLE_MS = 150;

/**
 * 앱 전체 스크롤 규칙 (`lib/navigation/app-scroll-memory.ts`) — `ConditionalAppShell` 에 1개.
 * 들어가면 맨 위 · 뒤로/탭 복귀면 그 화면 위치 · 탭 다시 누르기면 맨 위 · 화면 안 조건 변경은 손대지 않음.
 */
export function AppScrollMemory() {
  /**
   * Next 라우터 값만 쓴다 — 셸의 `window.location.search` 기반 값은 화면 전환 첫 렌더에 직전 화면 검색 조건이 남아
   * 다른 키(`/mypage?from=…&section=chats`)로 저장돼 탭 복귀 복원이 안 되던 결함(2026-11-03 Production 실측).
   */
  const pathname = usePathname() ?? "";
  const search = useSearchParams()?.toString() ?? "";
  const key = appScrollKey(pathname, search);
  const managed = isAppScrollMemoryPath(pathname);
  /** 저장 대상 키 — 이 화면의 위치를 정한 뒤에만 설정 (전환 직후 이전 화면 값으로 덮어쓰지 않게) */
  const activeKeyRef = useRef<string | null>(null);

  const visitTracked = !managed && isAppScrollVisitTrackedPath(pathname);

  useLayoutEffect(() => {
    activeKeyRef.current = null;
    /**
     * D4 (Owner 「D4 진행」 2026-11-09): 메신저 방은 위치를 스스로 정하지만 방문 순서에는 넣는다 —
     * 방 → 링크·상세 → 뒤로 가 「돌아옴」으로 판정돼야 방이 보던 위치로 진입한다(`messenger-room-return-entry`).
     * 스크롤 저장·복원은 하지 않는다.
     */
    if (visitTracked) {
      noteAppScrollVisit(key, window.history.length);
      return;
    }
    if (!managed) return;
    ensureAppScrollManualRestoration();
    const visit = noteAppScrollVisit(key, window.history.length);
    let cancel: (() => void) | null = null;
    /** 누름 순간 같은 주소로 이미 맨 위로 맞췄으면 다시 쓰지 않는다(확정 직후 강제 스타일·배치 계산 방지 — 감사 2026-12-03 §5 P1) */
    if (visit === "return") {
      const snap = readAppScroll(key);
      if (snap && snap.y > 0) cancel = restoreAppScroll(snap);
      else scrollAppToTopUnlessAppliedForKey(key);
    } else if (visit === "new" || visit === "top") {
      scrollAppToTopUnlessAppliedForKey(key);
    }
    activeKeyRef.current = key;
    return () => {
      cancel?.();
    };
  }, [key, managed, visitTracked]);

  useEffect(() => {
    let lastAt = 0;
    let trailing: number | null = null;
    const saveNow = () => {
      const k = activeKeyRef.current;
      if (!k) return;
      /** 하단 탭 즉시 교체 중에는 화면에 다른 탭(보관 화면·뼈대)이 보인다 — 이전 화면 키로 저장하지 않는다 */
      if (isBottomNavShowing()) return;
      lastAt = Date.now();
      saveAppScroll(k, captureAppScroll(getAppScrollRoot()));
    };
    const onScroll = (ev: Event) => {
      const root = getAppScrollRoot();
      const t = ev.target;
      const fromRoot = t === root || ((t === document || t === window) && (root === document.documentElement || root === document.body));
      if (!fromRoot) return;
      const elapsed = Date.now() - lastAt;
      if (elapsed >= SAVE_THROTTLE_MS) {
        saveNow();
        return;
      }
      if (trailing == null) {
        trailing = window.setTimeout(() => {
          trailing = null;
          saveNow();
        }, SAVE_THROTTLE_MS - elapsed);
      }
    };
    /** 카드·링크를 누르는 순간 위치를 확정 (이동 직전 값) */
    const onClickCapture = (ev: MouseEvent) => {
      const t = ev.target;
      if (t instanceof Element && t.closest("a[href]")) saveNow();
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("click", onClickCapture, true);
    window.addEventListener("pagehide", saveNow);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("click", onClickCapture, true);
      window.removeEventListener("pagehide", saveNow);
      if (trailing != null) window.clearTimeout(trailing);
    };
  }, []);

  return null;
}
