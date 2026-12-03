"use client";

import { startTransition, useEffect, useState } from "react";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";

/**
 * 첫 그리기 카드 수 제한 — 감사 `docs/audit/lounge-entry-full-audit-2026-12-03.md` §8 P5-1.
 * 처음 그릴 때만 `capAtMount()` 장으로 제한하고, 그 그리기가 화면에 나간 뒤(다음 프레임) 낮은 우선순위로 제한을 푼다(`null`).
 * - `eligibleAtMount` = 새로 들어올 때(돌아오기·위치 복원이 아닐 때). 마운트 때 값만 쓴다.
 * - hydration 첫 그림(서버 HTML 과 같아야 함)에는 제한하지 않는다.
 * 반환 `null` = 제한 없음.
 */
export function useFirstPaintCardCap(eligibleAtMount: boolean, capAtMount: () => number): number | null {
  const shellHydrated = useShellHydrated();
  const [limit, setLimit] = useState<number | null>(() => {
    if (!shellHydrated || !eligibleAtMount) return null;
    const cap = capAtMount();
    return cap > 0 ? cap : null;
  });
  useEffect(() => {
    if (limit == null || typeof window === "undefined") return;
    const raf = window.requestAnimationFrame(() => {
      startTransition(() => setLimit(null));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [limit]);
  return limit;
}
