"use client";

/**
 * 터치 기기에서 잘린 글자 전체 보기 (설계 docs/audit/admin-owner-viewport-gate-audit-2026-11-28.md §3-4 W4).
 *
 * 잘린 글자(`truncate`·`line-clamp`)의 전체 값이 마우스 올림 설명(`title`)에만 있으면 손가락으로는 볼 수 없다
 * (2026-11-28 정적 검사: 관리자 36곳 · 매장 사장님 4곳). 화면마다 고치지 않고, 마우스가 없는 기기(`hover: none`)에서
 * 실제로 잘려 있는 `title` 글자를 누르면 그 아래에 전체 값을 작게 띄운다. 다시 누르거나 스크롤하면 닫힌다.
 * 링크·버튼 자체는 원래 동작(이동·실행)을 막지 않는다 — 그 안의 잘린 글자만 대상.
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

type Reveal = { text: string; left: number; top: number; width: number };

const INTERACTIVE = "a[href], button, input, select, textarea, label, [role='button'], [role='link'], summary";

export function isVisuallyTruncated(el: HTMLElement): boolean {
  return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
}

export function TruncatedTitleRevealHost({ scope }: { scope: string }) {
  const [reveal, setReveal] = useState<Reveal | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const touchOnly = window.matchMedia("(hover: none)");
    const onClick = (e: MouseEvent) => {
      if (!touchOnly.matches) return;
      const target = e.target as Element | null;
      const el = target?.closest?.("[title]") as HTMLElement | null;
      if (!el || !el.closest(scope)) {
        setReveal(null);
        return;
      }
      if (el.matches(INTERACTIVE)) return;
      const text = (el.getAttribute("title") ?? "").trim();
      if (!text || !isVisuallyTruncated(el)) {
        setReveal(null);
        return;
      }
      const r = el.getBoundingClientRect();
      const width = Math.min(window.innerWidth - 24, Math.max(200, r.width));
      const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
      setReveal((cur) => (cur && cur.text === text ? null : { text, left, top: r.bottom + 4, width }));
    };
    const close = () => setReveal(null);
    document.addEventListener("click", onClick);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [scope]);

  if (!reveal || typeof document === "undefined") return null;
  return createPortal(
    <div
      role="tooltip"
      data-admin-truncate-reveal="1"
      className="fixed z-[1450] max-h-[40dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[14px] leading-5 text-sam-fg shadow-lg"
      style={{ left: reveal.left, top: Math.min(reveal.top, window.innerHeight - 80), width: reveal.width }}
      onClick={() => setReveal(null)}
    >
      {reveal.text}
    </div>,
    document.body
  );
}
