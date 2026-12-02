/** 정보 공유 단독 운영 2단계 — 목록 CSV 내보내기 공용 함수 동작 시험 */
import { describe, expect, it } from "vitest";
import { adminCsvCell, buildAdminCsv, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";

describe("adminCsvCell", () => {
  it("쉼표·따옴표·줄바꿈은 따옴표로 감싸고 따옴표는 두 번", () => {
    expect(adminCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  });
  it("수식으로 읽힐 첫 글자(= + - @ 탭 CR)는 앞에 '", () => {
    expect(adminCsvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(adminCsvCell("@cmd")).toBe("'@cmd");
    expect(adminCsvCell("\tx")).toBe("'\tx");
    expect(adminCsvCell("-12.5")).toBe("-12.5");
  });
  it("빈 값은 빈 칸", () => {
    expect(adminCsvCell(null)).toBe("");
    expect(adminCsvCell(undefined)).toBe("");
  });
});

describe("buildAdminCsv", () => {
  it("BOM + CRLF", () => {
    const csv = buildAdminCsv(["a", "b"], [[1, "x"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toBe("﻿a,b\r\n1,x\r\n");
  });
});

describe("fetchAllAdminPages", () => {
  const source = (n: number) => Array.from({ length: n }, (_, i) => i);
  it("마지막 쪽이 덜 차면 멈춘다", async () => {
    const rows = source(250);
    const calls: number[] = [];
    const r = await fetchAllAdminPages(async (offset, limit) => {
      calls.push(offset);
      return { rows: rows.slice(offset, offset + limit), total: null };
    }, 100);
    expect(r).toEqual({ rows, truncated: false });
    expect(calls).toEqual([0, 100, 200]);
  });
  it("전체 수에 닿으면 빈 쪽을 더 부르지 않는다", async () => {
    const rows = source(200);
    const calls: number[] = [];
    const r = await fetchAllAdminPages(async (offset, limit) => {
      calls.push(offset);
      return { rows: rows.slice(offset, offset + limit), total: 200 };
    }, 100);
    expect(r?.rows.length).toBe(200);
    expect(calls).toEqual([0, 100]);
  });
  it("상한에 닿으면 truncated", async () => {
    const r = await fetchAllAdminPages(async (_o, limit) => ({ rows: source(limit), total: null }), 100, 300);
    expect(r?.rows.length).toBe(300);
    expect(r?.truncated).toBe(true);
  });
  it("한 쪽이라도 실패하면 null", async () => {
    const r = await fetchAllAdminPages(async (offset) => (offset === 100 ? null : { rows: source(100), total: null }), 100);
    expect(r).toBeNull();
  });
});
