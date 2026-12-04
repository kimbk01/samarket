/**
 * 병합 전 재감사 (2026-12-04 결함 4) — 배달 대시보드 처리 대기 숫자도 「숫자·소리 = 처리 가능자만」(재감사 5)과 같은 판정.
 * 예전: 최고관리자 범위(FULL_QUEUE_SCOPE)로 센 결과를 그대로 보여 재무 키 없는 관리자도 Cash 충전 대기 숫자를 봤다.
 * 지금: 공유 캐시는 전체 범위로 두고, 보는 사람 범위로 칸을 forbidden 처리한 뒤 지표를 만든다(종과 같은 판정 함수).
 */
import "@/lib/i18n/admin-catalog";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { restrictAdminQueueResultsToScope } from "@/lib/admin/admin-action-queue";
import type { AdminActionQueueCategoryResult } from "@/lib/admin/admin-action-queue-registry";
import { DELIVERY_METRIC_DEFINITIONS, resolveDeliveryQueueMetric } from "@/lib/admin/metrics/delivery-metrics";

const row = (key: AdminActionQueueCategoryResult["key"], count: number): AdminActionQueueCategoryResult => ({
  key,
  count,
  status: "ok",
  inTotal: true,
  nextActor: "admin",
  listHref: "/admin",
});

describe("배달 대시보드 처리 대기 = 보는 사람 범위", () => {
  const full = [row("cash_charges", 3), row("orders_attention", 2)];
  it("재무 키 없는 business 관리자 → Cash 충전 칸 forbidden, 주문 칸은 그대로", () => {
    const out = restrictAdminQueueResultsToScope(full, { isSuperAdmin: false, permissions: ["business"] });
    expect(out.find((c) => c.key === "cash_charges")).toMatchObject({ status: "forbidden", count: null });
    expect(out.find((c) => c.key === "orders_attention")).toMatchObject({ status: "ok", count: 2 });
    const cashDef = DELIVERY_METRIC_DEFINITIONS.find((d) => d.source.kind === "queue" && d.source.categories.includes("cash_charges"));
    if (cashDef) expect(resolveDeliveryQueueMetric(cashDef, out).forbidden).toBe(true);
  });
  it("business + finance 관리자·최고관리자는 그대로", () => {
    expect(restrictAdminQueueResultsToScope(full, { isSuperAdmin: false, permissions: ["business", "finance"] })).toEqual(full);
    expect(restrictAdminQueueResultsToScope(full, { isSuperAdmin: true, permissions: [] })).toEqual(full);
  });
  it("배달 대시보드는 보는 사람 범위를 받아 지표 전에 거른다 (페이지 → 대시보드 → 지표)", () => {
    const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");
    expect(read("lib/admin/metrics/load-delivery-metrics.ts")).toMatch(/restrictAdminQueueResultsToScope\(\s*queueRes\.categories,\s*viewerScope\)/);
    expect(read("lib/admin/domain-dashboard/load-delivery-domain-dashboard.ts")).toMatch(/loadDeliveryMetrics\(sb,\s*new Date\(\),\s*viewerScope\)/);
    expect(read("app/admin/delivery/page.tsx")).toMatch(/loadDeliveryDomainDashboard\(\{\s*isSuperAdmin:\s*access\.actor\.isSuperAdmin,\s*permissions:\s*access\.actor\.permissions\s*\}\)/);
  });
});
