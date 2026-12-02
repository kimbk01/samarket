import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SETTLEMENT_ORPHAN_RELATED_TYPES,
  SETTLEMENT_TEST_RELATED_TYPES,
  memberPointColumns,
  parseSettlementSource,
  pointLedgerSettlementCategory,
} from "../settlement-contract";

const SQL = readFileSync("supabase/migrations/20271202160000_admin_finance_settlement_archive_test_orphan.sql", "utf8");

describe("결제·정산 — 삭제 전 보관 기록 · 시험 지급 · 근거 끊김", () => {
  it("보관 기록 전환은 「archive」만", () => {
    expect(parseSettlementSource("archive")).toBe("archive");
    expect(parseSettlementSource("live")).toBe("live");
    expect(parseSettlementSource(null)).toBe("live");
    expect(parseSettlementSource("ARCHIVE")).toBe("live");
  });

  it("시험 실행 표식 줄은 「시험 지급」, 충전은 충전 그대로", () => {
    for (const rt of SETTLEMENT_TEST_RELATED_TYPES) expect(pointLedgerSettlementCategory("admin_credit", rt)).toBe("test");
    expect(pointLedgerSettlementCategory("charge", "qa_runtime")).toBe("charge");
    expect(pointLedgerSettlementCategory("admin_credit", "admin_manual")).toBe("admin");
  });

  it("「시험 지급」 칸은 시험 포함에서만", () => {
    expect(memberPointColumns(false)).not.toContain("test");
    expect(memberPointColumns(true)).toContain("test");
  });

  it("DB 분류·끊김 대상 목록이 TS 와 같다", () => {
    const testLine = SQL.split("\n").find((l) => l.includes("then 'test'")) ?? "";
    for (const rt of SETTLEMENT_TEST_RELATED_TYPES) expect(testLine).toContain(`'${rt}'`);
    for (const rt of SETTLEMENT_ORPHAN_RELATED_TYPES) expect(SQL).toContain(`when '${rt}' then not exists`);
  });

  it("보관 행 읽기는 허용 표만 · 서버 전용", () => {
    expect(SQL).toContain("admin_finance_arch: table not allowed");
    expect(SQL).toContain("revoke all on function %s from public, anon, authenticated");
    expect(SQL).not.toMatch(/\b(insert|update|delete)\s+(into\s+)?(public|archive)\./i);
  });
});
