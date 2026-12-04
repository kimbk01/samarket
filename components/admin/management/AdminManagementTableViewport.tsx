"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref, type UIEventHandler } from "react";

/**
 * 표 틀 모양 (재감사 v2 §6-11 S2 — 모든 관리자 표는 이 틀 하나로 감싼다).
 * - `card` (기본): 둥근 모서리 + 테두리 + 흰 바탕 카드.
 * - `none`: 테두리·바탕 없음 — 이미 카드·섹션 안에 놓인 표(예전 `<div className="overflow-x-auto">`)와 같은 모양.
 */
export type AdminManagementTableFrame = "card" | "none";

export type AdminManagementTableViewportLayout = {
  frame?: AdminManagementTableFrame;
  /** 세로 스크롤도 이 틀이 맡는다 (높이 제한 `max-h-*` 을 className 으로 함께 줌 — 예전 `overflow-auto max-h-72`) */
  scrollY?: boolean;
  className?: string;
};

const BASE = "w-full max-w-full overflow-x-auto";
const TOUCH = "[-webkit-overflow-scrolling:touch]";
const CARD = "rounded-ui-rect border border-sam-border bg-sam-surface";

/** 틀 class 단일 정의 — 화면 전후 비교 시험(`admin-table-viewport-conversion.test.ts`)이 이 함수로 대조한다. */
export function adminManagementTableViewportClassName({
  frame = "card",
  scrollY = false,
  className = "",
}: AdminManagementTableViewportLayout = {}): string {
  return [BASE, scrollY ? "overflow-y-auto" : "overflow-y-visible", frame === "card" ? CARD : "", TOUCH, className]
    .filter(Boolean)
    .join(" ");
}

/** `viewportRef` 와 안쪽 측정 ref 를 함께 건다. */
function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref && typeof ref === "object") (ref as { current: T | null }).current = value;
}

/**
 * Sole horizontal overflow owner for management tables.
 * Body / page must not scroll on X; this viewport may.
 *
 * 선택 (재감사 v2 §6-11 — 예전 자체 감싸개와 같은 모양을 이 틀로 낸다):
 * - `regionLabel`: 키보드로 가로 스크롤하는 영역(`role=region`·`aria-label`·`tabIndex=0`) — 예전 매장 캐시 장부 `HorizontalScrollRegion`.
 * - `overflowHint`: 옆으로 넘칠 때만 위에 안내 글자 + 오른쪽 그림자.
 */
export function AdminManagementTableViewport(
  props: AdminManagementTableViewportLayout & {
    children: ReactNode;
    onHorizontalScroll?: UIEventHandler<HTMLDivElement>;
    viewportRef?: Ref<HTMLDivElement>;
    /** 기존 시험·QA 가 보는 표식 (`data-admin-coupon-list-scroll` 등) */
    dataAttrs?: Readonly<Record<`data-${string}`, string>>;
    "aria-busy"?: boolean;
    regionLabel?: string;
    overflowHint?: string;
  }
) {
  const {
    children,
    frame,
    scrollY,
    className,
    onHorizontalScroll,
    viewportRef,
    dataAttrs,
    "aria-busy": ariaBusy,
    regionLabel,
    overflowHint,
  } = props;
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      innerRef.current = el;
      assignRef(viewportRef, el);
    },
    [viewportRef]
  );
  useEffect(() => {
    const el = innerRef.current;
    if (!el || !overflowHint) return;
    const measure = () =>
      setOverflow({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [overflowHint]);

  const viewport = (
    <div
      ref={setRef}
      onScroll={onHorizontalScroll}
      data-admin-mgmt-table-viewport="1"
      aria-busy={ariaBusy}
      {...(regionLabel ? { role: "region", "aria-label": regionLabel, tabIndex: 0 } : {})}
      {...dataAttrs}
      className={adminManagementTableViewportClassName({ frame, scrollY, className })}
    >
      {children}
    </div>
  );
  if (!overflowHint) return viewport;
  return (
    <div className="relative min-w-0">
      {overflow.left || overflow.right ? (
        <p className="mb-1 sam-text-xxs text-sam-muted" data-scroll-hint="1">
          {overflowHint}
        </p>
      ) : null}
      {viewport}
      {overflow.right ? (
        <div className="pointer-events-none absolute bottom-0 right-0 top-6 w-6 bg-gradient-to-l from-black/10 to-transparent" aria-hidden />
      ) : null}
    </div>
  );
}
