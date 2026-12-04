/**
 * 재감사 v2 §5-8 — 「요청당 Supabase 호출 5회 초과 어드민·cron 라우트는 예산 등록 필수」.
 * 판정 기준 = 저장소에 둔 운영 계수기 7일 스냅숏(`lib/perf/fixtures/supabase-route-rollup-7d-*.json`).
 * 예산 표에 없는 라우트는 하루 1,000호출 미만이면 감시(request-budget-watch)에 잡히지 않았다(감사 P16).
 * 새 스냅숏으로 바꿀 때는 같은 조회(파일 머리 `source`·`window`)를 다시 돌려 파일을 교체한다.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROUTE_SUPABASE_CALL_BUDGET,
  ROUTE_SUPABASE_CALL_UNIT_BUDGET,
  UNBUDGETED_ROUTE_PER_REQUEST_ALERT,
} from "@/lib/perf/request-budget";
import { budgetKeyToRollupMetric, routeToRollupMetric } from "@/lib/perf/supabase-call-counter";

type Snap = { rows: Array<{ metric: string; calls: number; requests: number }> };

const DIR = path.join(process.cwd(), "lib/perf/fixtures");
const latest = readdirSync(DIR)
  .filter((f) => /^supabase-route-rollup-7d-\d{4}-\d{2}-\d{2}\.json$/.test(f))
  .sort()
  .at(-1);

/** 판정 범위: 어드민 페이지·어드민 API·cron (감사 범위). 사용자 라우트는 이 검사 밖. */
function isAdminOrCronMetric(metric: string): boolean {
  return metric.startsWith("admin.") || metric === "admin" || metric.startsWith("api.admin.") || metric.startsWith("api.cron.");
}

/** 지금 저장소에 있는 라우트·페이지의 계수기 metric (라우트 그룹 `(x)` 은 주소에서 빠짐). 지워진 라우트는 예산을 요구하지 않는다. */
function existingRouteMetrics(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string, segs: string[]) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        const group = e.name.startsWith("(") && e.name.endsWith(")");
        walk(path.join(dir, e.name), group ? segs : [...segs, e.name]);
      } else if (e.name === "route.ts" || e.name === "page.tsx") {
        out.add(routeToRollupMetric(`/${segs.join("/")}`));
      }
    }
  };
  walk(path.join(process.cwd(), "app"), []);
  return out;
}

describe("예산 등록 검사 — 운영 계수기 스냅숏 기준", () => {
  it("스냅숏 파일이 있고, 라우트 찾기가 실제 라우트를 찾는다", () => {
    expect(latest).toBeTruthy();
    const existing = existingRouteMetrics();
    expect(existing.has("api.admin.users.:id")).toBe(true);
    expect(existing.has("admin.messenger")).toBe(true);
  });

  it(`요청당 ${UNBUDGETED_ROUTE_PER_REQUEST_ALERT}회 초과 어드민·cron 라우트는 모두 예산 키가 있다`, () => {
    const snap = JSON.parse(readFileSync(path.join(DIR, String(latest)), "utf8")) as Snap;
    const budgeted = new Set(Object.keys(ROUTE_SUPABASE_CALL_BUDGET).map(budgetKeyToRollupMetric));
    const existing = existingRouteMetrics();
    const missing = snap.rows
      .filter((r) => isAdminOrCronMetric(r.metric) && existing.has(r.metric) && r.requests > 0 && r.calls / r.requests > UNBUDGETED_ROUTE_PER_REQUEST_ALERT)
      .filter((r) => !budgeted.has(r.metric))
      .map((r) => `${r.metric} ${(r.calls / r.requests).toFixed(2)}`);
    expect(missing).toEqual([]);
  });

  /** 재감사 v2 §7 정리 (2026-12-04): 라우트를 지우면 예산 키도 같은 PR 에서 지운다 — 없는 라우트 키는 감시를 헛돌게 한다 */
  it("예산 표의 모든 키는 지금 있는 라우트·페이지다 (없는 라우트 키 = 실패)", () => {
    const existing = existingRouteMetrics();
    const keys = [...Object.keys(ROUTE_SUPABASE_CALL_BUDGET), ...Object.keys(ROUTE_SUPABASE_CALL_UNIT_BUDGET)];
    const stale = keys.filter((k) => {
      const at = k.lastIndexOf("@");
      return !existing.has(routeToRollupMetric(at > 0 ? k.slice(0, at) : k));
    });
    expect(stale).toEqual([]);
  });
});
