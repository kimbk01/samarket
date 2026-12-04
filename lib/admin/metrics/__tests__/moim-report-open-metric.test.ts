/**
 * 재감사 v2 §6-b — 대시보드 「모임 신고」 숫자와 사이드바·종 배지(처리 대기 칸 `moim_reports`)가 같은 상태 상수를 쓴다.
 * 예전: 대시보드는 접수(received)만, 배지는 접수 + 검토 중(MOIM_REPORT_ADMIN_ACTIONABLE) — 검토 중 건이 있으면 숫자가 달랐다.
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { MOIM_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";
import { getAdminActionQueueCategoryDef } from "@/lib/admin/admin-action-queue-registry";
import { COMMUNITY_METRIC_DEFINITIONS } from "@/lib/admin/metrics/community-metrics";
import { makeMemorySupabase } from "@/lib/admin/__tests__/helpers/postgrest-memory-fake";

vi.mock("server-only", () => ({}));

describe("모임 신고 대시보드 숫자 = 처리 대기 칸 (§6-b)", () => {
  it("지표 정의: 이동 주소 = 처리 대기 칸 목록 주소", () => {
    const def = COMMUNITY_METRIC_DEFINITIONS.find((d) => d.id === "community.moim.reports_open");
    expect(def).toBeTruthy();
    expect(def!.href).toBe(getAdminActionQueueCategoryDef("moim_reports").listHref);
    expect(COMMUNITY_METRIC_DEFINITIONS.some((d) => String(d.id).includes("moim.reports_received"))).toBe(false);
  });

  it("세는 식: 상태 상수 MOIM_REPORT_ADMIN_ACTIONABLE (접수 + 검토 중)", async () => {
    const m = makeMemorySupabase({
      tables: {
        moim_reports: [
          { id: "1", status: "received" },
          { id: "2", status: "reviewing" },
          { id: "3", status: "resolved" },
        ],
      },
    });
    const { loadCommunityMetrics } = await import("@/lib/admin/metrics/load-community-metrics");
    const snap = await loadCommunityMetrics(m.sb as never, { period: "today" as never });
    expect(snap.values.get("community.moim.reports_open" as never)?.value).toBe(2);
    expect(MOIM_REPORT_ADMIN_ACTIONABLE).toEqual(["received", "reviewing"]);
  });

  it("재발 방지: 모임 신고 숫자 코드에 상태 글자를 직접 쓰지 않는다", () => {
    const src = readFileSync(path.join(process.cwd(), "lib/admin/metrics/load-community-metrics.ts"), "utf8");
    expect(src).not.toMatch(/from\("moim_reports"\)[^\n]*\.eq\("status"/);
  });
});
