import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(`${ROOT}/${path}`, "utf8");

/**
 * 광고 이력 — 화면은 광고 콘솔 이력(`AdsConsoleHistoryView` · `/api/admin/ads-console/history`) 하나.
 * 마무리 R1: 9단계에서 지운 옛 이력 API(`/api/admin/advertising/history`)만 쓰던 원장 투영(load-ads-history-ledger ·
 * project-history-timeline · historical-amount · event-authority-matrix · types)은 삭제 — 그 투영을 검사하던 CUT R7 시험도 삭제.
 */
describe("광고 이력 화면", () => {
  it("history page is read-only (no mutation writer)", () => {
    const page = read("app/admin/advertising/history/page.tsx");
    expect(() => read("app/api/admin/advertising/history/route.ts")).toThrow();
    expect(page).toContain("AdsConsoleHistoryView");
    expect(page).not.toContain('mode="history"');
    expect(() => read("components/admin/ads/AdminAdsHistoryLedgerView.tsx")).toThrow();
  });

  it("옛 이력 API 만 쓰던 원장 투영 파일이 없다", () => {
    expect(
      [
        "lib/admin/ads-history/load-ads-history-ledger.ts",
        "lib/admin/ads-history/project-history-timeline.ts",
        "lib/admin/ads-history/historical-amount.ts",
        "lib/admin/ads-history/event-authority-matrix.ts",
        "lib/admin/ads-history/types.ts",
      ].filter((f) => existsSync(`${ROOT}/${f}`))
    ).toEqual([]);
  });
});
