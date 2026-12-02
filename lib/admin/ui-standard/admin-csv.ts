/**
 * 어드민 목록 CSV 내보내기 공용 (정보 공유 단독 운영 2단계 · CTA 표준 「CSV 내보내기」 · 2026-12-02).
 * - 지금 화면의 필터 그대로 목록 API 를 쪽 단위로 끝까지(상한 `ADMIN_CSV_MAX_ROWS`) 읽어 CSV 로 만든다 — 새 서버 API 없음.
 * - 엑셀이 한글을 읽도록 BOM, 수식으로 읽히는 첫 글자(= + - @)는 ' 를 붙인다(광고 결제 CSV 와 같은 규칙).
 * Client-safe.
 */

export const ADMIN_CSV_MAX_ROWS = 5000;

/** CSV 한 칸 — 쉼표·따옴표·줄바꿈이 있으면 따옴표로 감싼다. 수식으로 읽힐 첫 글자(= + - @ 탭 CR)는 앞에 ' */
export function adminCsvCell(v: string | number | boolean | null | undefined): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildAdminCsv(header: readonly string[], rows: readonly (readonly (string | number | boolean | null | undefined)[])[]): string {
  const lines = [header.map(adminCsvCell).join(",")];
  for (const r of rows) lines.push(r.map(adminCsvCell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

/**
 * 쪽 단위 목록을 끝까지 읽는다. `fetchPage(offset, limit)` 은 그 쪽 행과 전체 수(모르면 null)를 준다.
 * 상한에 닿으면 `truncated: true` (화면이 「앞 n건만」 안내).
 */
export async function fetchAllAdminPages<T>(
  fetchPage: (offset: number, limit: number) => Promise<{ rows: T[]; total: number | null } | null>,
  pageSize: number,
  maxRows = ADMIN_CSV_MAX_ROWS
): Promise<{ rows: T[]; truncated: boolean } | null> {
  const out: T[] = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const page = await fetchPage(offset, Math.min(pageSize, maxRows - offset));
    if (!page) return null;
    out.push(...page.rows);
    if (page.rows.length < Math.min(pageSize, maxRows - offset)) return { rows: out, truncated: false };
    if (page.total != null && out.length >= page.total) return { rows: out, truncated: false };
  }
  return { rows: out, truncated: true };
}

/** 브라우저에서 CSV 파일로 내려받기 */
export function downloadAdminCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 파일 이름용 필리핀 날짜 `YYYYMMDD-HHmm` */
export function adminCsvStamp(now = new Date()): string {
  const m = new Date(now.getTime() + 8 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${m.getUTCFullYear()}${p(m.getUTCMonth() + 1)}${p(m.getUTCDate())}-${p(m.getUTCHours())}${p(m.getUTCMinutes())}`;
}
