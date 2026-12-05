import { describe, expect, it } from "vitest";
import { evaluateRequestBudget } from "@/lib/perf/request-budget-watch";
import { aggregateRollupForWatch } from "@/lib/perf/request-budget-watch.server";
import { routeToRollupMetric } from "@/lib/perf/supabase-call-counter";

const HOME_FEED = routeToRollupMetric("/api/stores/home-feed"); // 예산 10.5 (2026-11-19 admin_settings 묶음 16.6→14.9, 매장 탐색 단계 묶음 14.9→10.5)

describe("evaluateRequestBudget", () => {
  it("예산 × 1.2 이하면 경보 없음", () => {
    const r = evaluateRequestBudget({
      last24h: [{ metric: HOME_FEED, calls: 1250, requests: 100 }],
      previousDailyTotals: [2000, 2100],
      testCalls24h: 0,
    });
    expect(r.breaches).toEqual([]);
  });
  it("예산 × 1.2 초과 라우트 경보", () => {
    const r = evaluateRequestBudget({
      last24h: [{ metric: HOME_FEED, calls: 2100, requests: 100 }],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(r.breaches).toEqual([
      { kind: "route_over_budget", route: "/api/stores/home-feed", perRequest: 21, budget: 10.5, calls: 2100, requests: 100 },
    ]);
  });
  it("요청이 적은 라우트는 1회당 판정 제외", () => {
    const r = evaluateRequestBudget({ last24h: [{ metric: HOME_FEED, calls: 500, requests: 5 }], previousDailyTotals: [], testCalls24h: 0 });
    expect(r.breaches).toEqual([]);
  });
  it("예산 없는 라우트가 하루 1,000건 이상이면 경보, unknown(미들웨어)은 제외", () => {
    const r = evaluateRequestBudget({
      last24h: [
        { metric: "api.new-route", calls: 1200, requests: 100 },
        { metric: "unknown", calls: 50_000, requests: 0 },
      ],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(r.breaches).toEqual([{ kind: "unbudgeted_route", metric: "api.new-route", calls: 1200, requests: 100 }]);
  });
  it("예산 없는 라우트: 하루 1,000건 미만이어도 24시간 요청 30회 이상·1회당 5 초과면 바로 경보 (2026-12-06 F8)", () => {
    const r = evaluateRequestBudget({
      last24h: [
        { metric: "api.me.mypage-summary-x", calls: 520, requests: 40 }, // 13/회 — 예전에는 7일 판정까지 기다림
        { metric: "api.light-route", calls: 120, requests: 40 }, // 3/회 — 경보 없음
        { metric: "api.rare-route", calls: 200, requests: 10 }, // 요청 적음 — 7일 판정으로
      ],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(r.breaches).toEqual([{ kind: "unbudgeted_route", metric: "api.me.mypage-summary-x", calls: 520, requests: 40 }]);
  });
  it("하루 총량이 직전 중앙값 × 1.5 초과면 경보", () => {
    const r = evaluateRequestBudget({
      last24h: [{ metric: "unknown", calls: 16_000, requests: 0 }],
      previousDailyTotals: [10_000, 9_000, 0, 11_000],
      testCalls24h: 0,
    });
    expect(r.baselineMedian).toBe(10_000);
    expect(r.breaches).toEqual([{ kind: "daily_total", total: 16_000, baselineMedian: 10_000, factor: 1.6 }]);
  });
  it("계수기가 0건이면 경보(감시 장치 고장 감지)", () => {
    expect(evaluateRequestBudget({ last24h: [], previousDailyTotals: [], testCalls24h: 0 }).breaches).toEqual([
      { kind: "counter_silent" },
    ]);
  });
});

describe("aggregateRollupForWatch", () => {
  it("최근 24시간·이전 날짜별·시험 기기를 나눈다", () => {
    const now = Date.parse("2026-11-20T01:00:00Z");
    const rows = [
      { bucket_hour: "2026-11-19T10:00:00Z", category: "server.supabase_route", metric: HOME_FEED, event_count: 100, value_count: 10 },
      { bucket_hour: "2026-11-19T11:00:00Z", category: "server.supabase_route", metric: HOME_FEED, event_count: 50, value_count: 5 },
      { bucket_hour: "2026-11-19T11:00:00Z", category: "server.supabase_route_test", metric: HOME_FEED, event_count: 70, value_count: 7 },
      { bucket_hour: "2026-11-18T12:00:00Z", category: "server.supabase_route", metric: HOME_FEED, event_count: 30, value_count: 3 },
      { bucket_hour: "2026-11-17T12:00:00Z", category: "server.supabase_route", metric: HOME_FEED, event_count: 20, value_count: 2 },
    ];
    const a = aggregateRollupForWatch(rows, now);
    expect(a.last24h).toEqual([{ metric: HOME_FEED, calls: 150, requests: 15 }]);
    expect(a.testCalls24h).toBe(70);
    expect(a.previousDailyTotals.slice(0, 2)).toEqual([30, 20]);
  });
});

/**
 * 재감사 v2 §5-9 — 24시간 요청 30회 미만 라우트(어드민·cron)도 「요청당 호출 수」로 판정한다.
 * 최소 표본: 24시간 30회 미만이면 7일 합계로, 7일 요청 3회 이상일 때만(어드민 처리기는 요청마다 호출 수가 거의 고정 —
 * 하루 1회 cron 도 7일이면 7회). 예전엔 이런 라우트가 예산 초과여도 경보가 0 이었다.
 */
describe("evaluateRequestBudget — 저빈도 라우트 (§5-9)", () => {
  const FEE = routeToRollupMetric("/api/admin/store-fee-policies/overview");
  it("예산 등록 라우트: 24시간 요청이 적으면 7일 평균으로 경보", () => {
    const r = evaluateRequestBudget({
      last24h: [{ metric: HOME_FEED, calls: 300, requests: 3 }],
      last7d: [{ metric: HOME_FEED, calls: 1400, requests: 10 }],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(r.breaches).toEqual([
      { kind: "route_over_budget", route: "/api/stores/home-feed", perRequest: 140, budget: 10.5, calls: 1400, requests: 10, window: "7d" },
    ]);
  });
  it("7일 요청 3회 미만은 표본 부족으로 제외", () => {
    const r = evaluateRequestBudget({
      last24h: [{ metric: HOME_FEED, calls: 200, requests: 2 }],
      last7d: [{ metric: HOME_FEED, calls: 200, requests: 2 }],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(r.breaches).toEqual([]);
  });
  it("예산 없는 라우트: 7일 요청 3회 이상 + 요청당 5회 초과면 경보(하루 1,000건 미만이어도)", () => {
    const r = evaluateRequestBudget({
      last24h: [{ metric: "api.admin.new-thing", calls: 60, requests: 3 }],
      last7d: [{ metric: "api.admin.new-thing", calls: 180, requests: 10 }],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(r.breaches).toEqual([{ kind: "unbudgeted_route", metric: "api.admin.new-thing", calls: 180, requests: 10, window: "7d" }]);
  });
  it("store-fee-policies/overview — 2중 가드 제거 뒤 예산 9: 코드 계산 9/요청은 경보 없음, 예전 운영 실측 11.67 은 경보", () => {
    const ok = evaluateRequestBudget({
      last24h: [],
      last7d: [{ metric: FEE, calls: 27, requests: 3 }],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(ok.breaches.filter((b) => b.kind !== "counter_silent")).toEqual([]);
    const old = evaluateRequestBudget({
      last24h: [],
      last7d: [{ metric: FEE, calls: 35, requests: 3 }],
      previousDailyTotals: [],
      testCalls24h: 0,
    });
    expect(old.breaches.filter((b) => b.kind === "route_over_budget").map((b) => ("route" in b ? b.route : ""))).toEqual([
      "/api/admin/store-fee-policies/overview",
    ]);
  });
  it("aggregateRollupForWatch 가 7일 라우트 합계를 만든다", () => {
    const now = Date.parse("2026-12-04T12:00:00Z");
    const rows = [
      { bucket_hour: "2026-12-04T10:00:00Z", category: "server.supabase_route", metric: "a", event_count: 10, value_count: 1 },
      { bucket_hour: "2026-12-01T10:00:00Z", category: "server.supabase_route", metric: "a", event_count: 20, value_count: 2 },
      { bucket_hour: "2026-11-26T10:00:00Z", category: "server.supabase_route", metric: "a", event_count: 99, value_count: 9 },
    ];
    const agg = aggregateRollupForWatch(rows, now);
    expect(agg.last7d).toEqual([{ metric: "a", calls: 30, requests: 3 }]);
  });
});
