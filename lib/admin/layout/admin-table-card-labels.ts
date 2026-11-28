/**
 * 관리자 표 → 휴대폰 카드 줄 (설계 docs/audit/admin-owner-viewport-gate-audit-2026-11-28.md §4-3 · 레거시 Shopify Table
 * 「작은 화면에서 목록, 열 머리글은 값의 이름표 · 기본 자리 labeled」).
 *
 * 화면마다 표를 다시 만들지 않고, 셸(`AdminTableCardModeHost`)이 관리자 화면 안의 모든 `<table>` 칸에
 * 「이 칸의 열 이름」을 `data-admin-label` 로 붙인다. 폭 < 600 CSS(`app/samarket-components.css` 「관리자 표 카드 줄」)가
 * 행을 카드로, 칸을 「이름: 값」 줄로 그린다. 열을 숨기지 않으므로 휴대폰에서 사라지는 값이 없다.
 *
 * DOM 만 다루는 순수 함수 — 시험 `lib/admin/__tests__/admin-table-card-labels.test.ts`.
 */

/** 카드 줄로 바꾸지 않는 표 — 일별 통계·대사표처럼 행·열이 함께 의미를 갖는 격자표 (표 안 가로 스크롤 유지). */
export const ADMIN_TABLE_GRID_ATTR = "data-admin-table";
export const ADMIN_TABLE_GRID_VALUE = "grid";

export const ADMIN_CELL_LABEL_ATTR = "data-admin-label";
export const ADMIN_CELL_COL_ATTR = "data-admin-col";

/**
 * 머리글 칸 글자. innerText 를 쓰지만, 카드 모드(폭 < 600)에서는 머리글 칸이 숨겨져 있어 사실상 textContent 와 같다
 * (2026-11-28 기준 관리자 머리글에 폭별 짧은/긴 이름을 함께 둔 곳은 없음).
 */
function cellText(el: Element): string {
  const raw = (el as HTMLElement).innerText ?? el.textContent ?? "";
  return raw.replace(/\s+/g, " ").trim();
}

/**
 * 머리글 이름 캐시 — 머리글 글자(textContent, 화면 배치 계산 없음)가 같으면 innerText 를 다시 읽지 않는다.
 * 실시간으로 행만 바뀌는 목록에서 관찰자가 자주 불러도 배치 계산이 일어나지 않게.
 */
const headerCache = new WeakMap<HTMLTableElement, { sig: string; labels: string[] }>();

function cachedHeaderLabels(table: HTMLTableElement): string[] {
  // 글자 + 줄마다 칸 수·합친 칸 수 — 글자 없는 칸(선택·작업)이 생기거나 colSpan 이 바뀌어도 다시 읽는다
  const head = table.tHead;
  const shape = head
    ? Array.from(head.rows)
        .map((r) => Array.from(r.cells).map((c) => c.colSpan || 1).join(","))
        .join("|")
    : "";
  const sig = `${shape}#${head?.textContent ?? ""}`;
  const hit = headerCache.get(table);
  if (hit && hit.sig === sig) return hit.labels;
  const labels = readAdminTableHeaderLabels(table);
  headerCache.set(table, { sig, labels });
  return labels;
}

/**
 * 머리글 줄에서 열 번호 → 열 이름. 여러 줄 머리글이면 마지막 줄을 기준으로, 위 줄의 colSpan 이름은 앞에 붙인다.
 * 빈 머리글(선택칸·작업칸)은 "" — 카드에서 이름표 없이 값만 보인다.
 */
export function readAdminTableHeaderLabels(table: HTMLTableElement): string[] {
  const head = table.tHead;
  if (!head || head.rows.length === 0) return [];
  const grid: string[][] = [];
  for (let r = 0; r < head.rows.length; r += 1) {
    const row = head.rows[r];
    const labels: string[] = [];
    for (const cell of Array.from(row.cells)) {
      const span = Math.max(1, cell.colSpan || 1);
      const text = cellText(cell);
      for (let i = 0; i < span; i += 1) labels.push(text);
    }
    grid.push(labels);
  }
  const last = grid[grid.length - 1] ?? [];
  return last.map((label, col) => {
    const parents = grid
      .slice(0, -1)
      .map((row) => row[col] ?? "")
      .filter((p) => p && p !== label);
    return [...parents, label].filter(Boolean).join(" · ");
  });
}

/** 표 본문(머리글 밖) 칸마다 열 이름·열 번호를 붙인다. 이미 같은 값이면 건드리지 않는다(관찰자 반복 방지). */
export function applyAdminTableCardLabels(table: HTMLTableElement): void {
  const labels = cachedHeaderLabels(table);
  const bodies: HTMLTableSectionElement[] = [...Array.from(table.tBodies)];
  if (table.tFoot) bodies.push(table.tFoot);
  for (const body of bodies) {
    for (const row of Array.from(body.rows)) {
      let col = 0;
      for (const cell of Array.from(row.cells)) {
        const span = Math.max(1, cell.colSpan || 1);
        // 행 안 머리글 칸(<th>)은 그 자체가 이름 — 이름표를 붙이지 않는다(키·값 표).
        const label = cell.tagName === "TH" || span > 1 ? "" : labels[col] ?? "";
        const colValue = String(col);
        if (cell.getAttribute(ADMIN_CELL_LABEL_ATTR) !== label) cell.setAttribute(ADMIN_CELL_LABEL_ATTR, label);
        if (cell.getAttribute(ADMIN_CELL_COL_ATTR) !== colValue) cell.setAttribute(ADMIN_CELL_COL_ATTR, colValue);
        col += span;
      }
    }
  }
}

export function isAdminGridTable(table: Element): boolean {
  return table.getAttribute(ADMIN_TABLE_GRID_ATTR) === ADMIN_TABLE_GRID_VALUE;
}
