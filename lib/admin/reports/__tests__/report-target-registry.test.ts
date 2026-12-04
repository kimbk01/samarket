/**
 * 신고 대상 등록부 = 운영 신고 표 CHECK 제약 (재감사 v2 §3 · 1-1 자동 검사 ①).
 * 운영 enum 의 모든 대상 종류가 등록부에 정확히 한 번 · 세지 않는 줄은 이유 필수 · 대상 칸 이름 일치.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import {
  REPORT_TABLES,
  REPORT_TABLE_ADMIN_ACTIONABLE,
  REPORT_TABLE_TARGET_COLUMN,
  REPORT_TARGET_REGISTRY,
  type ReportTable,
} from "@/lib/admin/reports/report-target-registry";

type SnapTable = { targets: (string | null)[]; statuses: string[]; targetColumn: string | null };
const snapshot = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "lib/admin/reports/report-target-enum-snapshot.json"), "utf8")
) as { tables: Record<string, SnapTable> };
const tables = snapshot.tables;

describe("report target registry = production report enums", () => {
  it("스냅숏의 모든 신고 표가 등록부 표 목록에 있고, 반대도 같다", () => {
    expect(Object.keys(tables).sort()).toEqual([...REPORT_TABLES].sort());
  });

  it("운영 enum 의 모든 대상 종류가 등록부에 정확히 한 번", () => {
    const failures: string[] = [];
    for (const [table, snap] of Object.entries(tables)) {
      for (const target of snap.targets) {
        const n = REPORT_TARGET_REGISTRY.filter((r) => r.table === table && r.target === target).length;
        if (n !== 1) failures.push(`${table}.${String(target)}: ${n}`);
      }
    }
    for (const r of REPORT_TARGET_REGISTRY) {
      if (!tables[r.table]?.targets.includes(r.target)) failures.push(`${r.table}.${String(r.target)}: not in production enum`);
    }
    expect(failures).toEqual([]);
  });

  it("세지 않는 줄은 이유가 있고, 세는 줄의 칸은 처리 대기 레지스트리에 있다", () => {
    const keys = new Set(ADMIN_ACTION_QUEUE_REGISTRY.map((d) => d.key as string));
    for (const r of REPORT_TARGET_REGISTRY) {
      if (r.category == null) expect(r.excludedReason, `${r.table}.${String(r.target)}`).toBeTruthy();
      else expect(keys.has(r.category), `${r.category}`).toBe(true);
    }
  });

  it("대상 칸 이름 = 운영 칸 이름 · 처리 대기 상태는 운영 상태 값 안에 있다", () => {
    for (const t of REPORT_TABLES) {
      const snap = tables[t] as SnapTable;
      expect(REPORT_TABLE_TARGET_COLUMN[t as ReportTable], t).toBe(snap.targetColumn);
      for (const s of REPORT_TABLE_ADMIN_ACTIONABLE[t]) expect(snap.statuses, `${t}.${s}`).toContain(s);
    }
  });
});
