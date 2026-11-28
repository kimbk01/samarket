"use client";

/**
 * 관리자 표 폭 대응 — 셸에 1개 (설계 docs/audit/admin-owner-viewport-gate-audit-2026-11-28.md §4-3).
 *
 * - C (< 600): 관리자 화면(포털로 뜬 드로어 포함) 안 모든 `<table>` 칸에 열 이름을 붙인다 → CSS 가 행을 카드로 그린다.
 *   격자표(`data-admin-table="grid"`)는 제외(표 안 가로 스크롤 유지).
 * - C·M (< 1024): 가로로 넘치는데 가로 스크롤 틀 밖에 있는 표에 `data-admin-table-overflow="1"` → CSS 가 표 자체를
 *   가로 스크롤 상자로 만든다(본문이 `overflow-x: hidden` 이라 그냥 두면 오른쪽 열이 잘려 보이지 않는다).
 * - E (≥ 1024): 아무것도 하지 않는다(지금 PC 화면 그대로).
 *
 * 화면이 바뀌어 표가 새로 그려지면 관찰자가 한 프레임 뒤에 다시 붙인다. 속성만 붙이고 노드는 만들지 않는다(React 트리 불변).
 */

import { useEffect } from "react";
import { useAdminWindowClass } from "@/lib/admin/layout/admin-window-class";
import { applyAdminTableCardLabels, isAdminGridTable } from "@/lib/admin/layout/admin-table-card-labels";

const OVERFLOW_ATTR = "data-admin-table-overflow";
/** 관찰자 처리 최소 간격 — 실시간 목록이 자주 바뀌어도 초당 4번 이하 */
const PASS_MIN_INTERVAL_MS = 250;
/** 조상 가로 스크롤 틀 여부는 표마다 한 번만 계산(조상 구조는 표가 사는 동안 그대로) */
const scrollAncestorCache = new WeakMap<HTMLElement, boolean>();

function hasHorizontalScrollAncestor(table: HTMLElement): boolean {
  const cached = scrollAncestorCache.get(table);
  if (cached !== undefined) return cached;
  const found = computeHorizontalScrollAncestor(table);
  scrollAncestorCache.set(table, found);
  return found;
}

function computeHorizontalScrollAncestor(table: HTMLElement): boolean {
  let el = table.parentElement;
  while (el && !el.hasAttribute("data-admin-main-content") && el !== document.body) {
    const ox = getComputedStyle(el).overflowX;
    if (ox === "auto" || ox === "scroll") return true;
    el = el.parentElement;
  }
  return false;
}

function syncOverflow(table: HTMLTableElement): void {
  if (hasHorizontalScrollAncestor(table)) {
    if (table.hasAttribute(OVERFLOW_ATTR)) table.removeAttribute(OVERFLOW_ATTR);
    return;
  }
  const parent = table.parentElement;
  const overflowing = parent ? table.scrollWidth > parent.clientWidth + 1 : false;
  if (overflowing && !table.hasAttribute(OVERFLOW_ATTR)) table.setAttribute(OVERFLOW_ATTR, "1");
  // 이미 표시된 표는 스스로 스크롤 상자라 scrollWidth 가 그대로 크다 — 넓어져 안 넘칠 때만 뗀다.
  if (!overflowing && table.hasAttribute(OVERFLOW_ATTR) && table.scrollWidth <= table.clientWidth + 1) {
    table.removeAttribute(OVERFLOW_ATTR);
  }
}

export function AdminTableCardModeHost() {
  const windowClass = useAdminWindowClass();

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (windowClass === "E") {
      document.querySelectorAll(`[${OVERFLOW_ATTR}]`).forEach((t) => t.removeAttribute(OVERFLOW_ATTR));
      return;
    }
    let frame = 0;
    let timer = 0;
    let lastPass = 0;
    const pass = () => {
      frame = 0;
      timer = 0;
      lastPass = Date.now();
      const tables = document.querySelectorAll<HTMLTableElement>("[data-admin] table");
      tables.forEach((table) => {
        if (windowClass === "C" && !isAdminGridTable(table)) {
          applyAdminTableCardLabels(table);
          if (table.hasAttribute(OVERFLOW_ATTR)) table.removeAttribute(OVERFLOW_ATTR);
          return;
        }
        syncOverflow(table);
      });
    };
    const schedule = () => {
      if (frame || timer) return;
      const wait = PASS_MIN_INTERVAL_MS - (Date.now() - lastPass);
      if (wait > 0) {
        timer = window.setTimeout(() => {
          timer = 0;
          frame = window.requestAnimationFrame(pass);
        }, wait);
        return;
      }
      frame = window.requestAnimationFrame(pass);
    };
    pass();
    const mo = new MutationObserver(schedule);
    // characterData: 언어 전환 등 머리글 글자만 바뀌어도 이름표를 다시 붙인다(처리는 간격 제한·글자 비교만이라 가볍다)
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", schedule);
    return () => {
      mo.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
      if (timer) window.clearTimeout(timer);
    };
  }, [windowClass]);

  return null;
}
