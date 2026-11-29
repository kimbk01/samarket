/**
 * D4 매시 이상 감시 — 운영 실측(11-19~11-26)으로 기준값을 재현 시험한다.
 * 설계: docs/audit/supabase-request-surge-2026-11-18/structural-analysis-and-design-2026-11-26.md §5 D4
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_ROUTE_SURGE_LIMITS,
  HOT_RESOURCE_ROUTES,
  anomalyDedupeKey,
  evaluateAdminRouteSurges,
  evaluateHotResources,
  evaluateRealtimeRetryStorms,
  previousHourWindow,
} from "@/lib/perf/hourly-anomaly-watch";
import { loadHotResourceRows, runHourlyAnomalyWatch } from "@/lib/perf/hourly-anomaly-watch.server";

const rt = (platform: string, retries: number, ok: number) => [
  { platform, metric: "channel_subscribe.notifications.timed_out.retry", event_count: Math.ceil(retries / 2) },
  { platform, metric: "channel_subscribe.room_bundle.closed.retry", event_count: Math.floor(retries / 2) },
  { platform, metric: "channel_subscribe.friend_requests.subscribed.initial", event_count: ok },
];

describe("실시간 재시도 폭주 — 운영 실측 재현", () => {
  it("11-26 10시 iOS 재시도 681·성공 0 → 경보", () => {
    expect(evaluateRealtimeRetryStorms(rt("ios", 681, 0))).toEqual([
      { kind: "realtime_retry_storm", platform: "ios", retries: 681, subscribed: 0 },
    ]);
  });
  it("11-23 06시 iOS 594·성공 48 → 경보", () => {
    expect(evaluateRealtimeRetryStorms(rt("ios", 594, 48))).toHaveLength(1);
  });
  it("평상시 최대(11-23 07 iOS 128 · 11-22 16 Android 101/25 · 11-20 13 iOS 73/112) → 경보 없음", () => {
    expect(evaluateRealtimeRetryStorms([...rt("ios", 128, 0), ...rt("android", 101, 25)])).toEqual([]);
    expect(evaluateRealtimeRetryStorms(rt("ios", 73, 112))).toEqual([]);
  });
  it("재시도가 많아도 성공이 충분하면(비율 3배 미만) 경보 없음", () => {
    expect(evaluateRealtimeRetryStorms(rt("android", 240, 100))).toEqual([]);
  });
});

describe("한 방 몰림", () => {
  it("11-26 방 1개 시간당 약 330 → 경보, 평상시 하루 1위 방(하루 396 = 시간당 수십) → 없음", () => {
    const r = evaluateHotResources([
      { path: "/api/community-messenger/rooms/0bbd2940/messages", requests: 326 },
      { path: "/api/community-messenger/rooms/aaaa/messages", requests: 60 },
    ]);
    expect(r).toEqual([{ kind: "hot_resource", path: "/api/community-messenger/rooms/0bbd2940/messages", requests: 326 }]);
  });
  it("통화 세션 조회는 감시 대상이 아니다(통화 규정 — 폴링 유지 결정)", () => {
    expect(HOT_RESOURCE_ROUTES.some((r) => r.includes("calls"))).toBe(false);
  });
});

const adminRow = (metric: string, requests: number, calls: number) => ({ metric, value_count: requests, event_count: calls });

describe("관리자 화면 반복 — 운영 계수기 실측 재현(11-28 14시~11-29 12시 UTC)", () => {
  it("11-29 03시 대시보드 급증(요청 75 · 호출 4,325) → 경보", () => {
    expect(evaluateAdminRouteSurges([adminRow("api.admin.dashboard.overview", 75, 4325)])).toEqual([
      { kind: "admin_route_surge", metric: "api.admin.dashboard.overview", requests: 75, calls: 4325 },
    ]);
  });
  it("고친 뒤 창 1개 사용(11시 요청 34 · 호출 1,415)·창 1개 1시간 내내(요청 60 · 호출 2,500) → 경보 없음", () => {
    expect(evaluateAdminRouteSurges([adminRow("api.admin.dashboard.overview", 34, 1415)])).toEqual([]);
    expect(evaluateAdminRouteSurges([adminRow("api.admin.dashboard.overview", 60, 2500)])).toEqual([]);
  });
  it("요청이 적어도 호출이 상한을 넘으면 경보(요청당 비용 회귀)", () => {
    expect(evaluateAdminRouteSurges([adminRow("api.admin.dashboard.overview", 40, 3200)])).toHaveLength(1);
  });
  it("관리자 종 평상시 최대(16시 요청 90 · 호출 365) → 없음, 창 3개 이상 1시간(요청 150 · 호출 600) → 경보", () => {
    expect(evaluateAdminRouteSurges([adminRow("api.admin.admin-bell", 90, 365)])).toEqual([]);
    expect(evaluateAdminRouteSurges([adminRow("api.admin.admin-bell", 150, 600)])).toHaveLength(1);
  });
  it("경계값 — 상한과 같으면 경보, 1 모자라면 없음(요청·호출 각각)", () => {
    const d = "api.admin.dashboard.overview";
    const b = "api.admin.admin-bell";
    expect(evaluateAdminRouteSurges([adminRow(d, 70, 0)])).toHaveLength(1);
    expect(evaluateAdminRouteSurges([adminRow(d, 69, 2999)])).toEqual([]);
    expect(evaluateAdminRouteSurges([adminRow(d, 0, 3000)])).toHaveLength(1);
    expect(evaluateAdminRouteSurges([adminRow(b, 120, 0)])).toHaveLength(1);
    expect(evaluateAdminRouteSurges([adminRow(b, 119, 499)])).toEqual([]);
    expect(evaluateAdminRouteSurges([adminRow(b, 0, 500)])).toHaveLength(1);
  });
  it("bigint 문자열 값도 숫자로 더한다 · 객체 기본 이름(toString)은 대상 아님", () => {
    expect(
      evaluateAdminRouteSurges([
        { metric: "api.admin.dashboard.overview", value_count: "75", event_count: "4325" } as never,
        adminRow("toString", 9999, 99999),
      ]),
    ).toEqual([{ kind: "admin_route_surge", metric: "api.admin.dashboard.overview", requests: 75, calls: 4325 }]);
  });
  it("같은 라우트 여러 행은 더한다 · 감시 대상 밖 라우트는 무시", () => {
    expect(
      evaluateAdminRouteSurges([
        adminRow("api.admin.admin-bell", 70, 280),
        adminRow("api.admin.admin-bell", 60, 240),
        adminRow("api.admin.inbox", 9999, 99999),
      ]),
    ).toEqual([{ kind: "admin_route_surge", metric: "api.admin.admin-bell", requests: 130, calls: 520 }]);
  });
  it("감시 라우트 키는 계수기 metric 규칙(`/api/a/b` → `api.a.b`)과 같다", () => {
    expect(Object.keys(ADMIN_ROUTE_SURGE_LIMITS).sort()).toEqual(["api.admin.admin-bell", "api.admin.dashboard.overview"]);
  });
  it("라우트별 PHT 날짜당 1건", () => {
    const a = { kind: "admin_route_surge" as const, metric: "api.admin.dashboard.overview" as const, requests: 80, calls: 4000 };
    expect(anomalyDedupeKey(a, Date.parse("2026-11-29T03:07:00Z"))).toBe(
      "hourly_anomaly:admin_route:api.admin.dashboard.overview:2026-11-29",
    );
  });
});

describe("창·중복 알림", () => {
  it("직전 완결 1시간", () => {
    const w = previousHourWindow(Date.parse("2026-11-26T02:07:00Z"));
    expect(new Date(w.start).toISOString()).toBe("2026-11-26T01:00:00.000Z");
    expect(new Date(w.end).toISOString()).toBe("2026-11-26T02:00:00.000Z");
  });
  it("같은 대상은 PHT 날짜별 1건", () => {
    const a = { kind: "realtime_retry_storm" as const, platform: "ios", retries: 600, subscribed: 0 };
    expect(anomalyDedupeKey(a, Date.parse("2026-11-26T01:07:00Z"))).toBe(
      anomalyDedupeKey(a, Date.parse("2026-11-26T04:07:00Z")),
    );
    expect(anomalyDedupeKey(a, Date.parse("2026-11-26T01:07:00Z"))).toBe("hourly_anomaly:rt_retry:ios:2026-11-26");
  });
});

describe("Vercel 한 방 조회", () => {
  it("토큰 없음 → no_token(조회 안 함)", async () => {
    const f = vi.fn();
    const r = await loadHotResourceRows({ start: 0, end: 1 }, { env: {} as NodeJS.ProcessEnv, fetchImpl: f as never });
    expect(r).toEqual({ check: "no_token", rows: [] });
    expect(f).not.toHaveBeenCalled();
  });
  it("토큰 있음 → request_path 별 합", async () => {
    let sent: Record<string, unknown> = {};
    const f = (async (_u: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          result: {
            data: [
              { request_path: "/api/community-messenger/rooms/x/messages", vercel_request_count_sum: 200 },
              { request_path: "/api/community-messenger/rooms/x/messages", vercel_request_count_sum: 30 },
            ],
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const r = await loadHotResourceRows(
      { start: Date.parse("2026-11-26T01:00:00Z"), end: Date.parse("2026-11-26T02:00:00Z") },
      { env: { VERCEL_OBSERVABILITY_TOKEN: "t" } as unknown as NodeJS.ProcessEnv, fetchImpl: f },
    );
    expect(r).toEqual({ check: "ok", rows: [{ path: "/api/community-messenger/rooms/x/messages", requests: 230 }] });
    expect(sent.groupBy).toEqual(["request_path"]);
    expect(String(sent.filter)).toContain("route eq '/api/community-messenger/rooms/[roomId]/messages'");
  });
  it("조회 실패 → failed (감시 전체는 계속)", async () => {
    const f = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
    const r = await loadHotResourceRows({ start: 0, end: 1 }, {
      env: { VERCEL_OBSERVABILITY_TOKEN: "t" } as unknown as NodeJS.ProcessEnv,
      fetchImpl: f,
    });
    expect(r.check).toBe("failed");
  });
});

describe("runHourlyAnomalyWatch", () => {
  function fakeSb(rows: unknown[], adminRows: unknown[] = []) {
    const calls: Array<[string, unknown[]]> = [];
    const make = () => {
      const chain: Record<string, unknown> = {};
      let category = "";
      for (const m of ["select", "eq", "in"]) {
        chain[m] = (...a: unknown[]) => {
          calls.push([m, a]);
          if (m === "eq" && a[0] === "category") category = String(a[1]);
          return chain;
        };
      }
      chain.limit = () =>
        Promise.resolve({ data: category === "server.supabase_route" ? adminRows : rows, error: null });
      return chain;
    };
    return { sb: { from: (t: string) => (calls.push(["from", [t]]), make()) } as never, calls };
  }
  it("이상 없음 → 읽기 2번(실시간 집계·관리자 라우트 계수기), 알림 0", async () => {
    const { sb, calls } = fakeSb(rt("ios", 50, 40));
    const notify = vi.fn();
    const r = await runHourlyAnomalyWatch(sb, Date.parse("2026-11-26T02:07:00Z"), {
      loadHot: async () => ({ check: "no_token", rows: [] }),
      notify: notify as never,
    });
    expect(r.anomalies).toEqual([]);
    expect(r.hotResourceCheck).toBe("no_token");
    expect(notify).not.toHaveBeenCalled();
    expect(calls.filter(([m]) => m === "from")).toEqual([
      ["from", ["cm_monitoring_rollup_hourly"]],
      ["from", ["cm_monitoring_rollup_hourly"]],
    ]);
    expect(calls).toContainEqual(["eq", ["bucket_hour", "2026-11-26T01:00:00.000Z"]]);
    expect(calls).toContainEqual(["eq", ["category", "server.supabase_route"]]);
    expect(calls).toContainEqual(["in", ["metric", ["api.admin.dashboard.overview", "api.admin.admin-bell"]]]);
  });
  it("11-26 재현 → 알림 2건(실시간 폭주 + 한 방 몰림), 각자 다른 dedupe", async () => {
    const { sb } = fakeSb(rt("ios", 681, 0));
    const notify = vi.fn(async () => ({ ok: true }));
    const r = await runHourlyAnomalyWatch(sb, Date.parse("2026-11-26T03:07:00Z"), {
      loadHot: async () => ({ check: "ok", rows: [{ path: "/api/community-messenger/rooms/0bbd/messages", requests: 326 }] }),
      notify: notify as never,
    });
    expect(r.notified).toBe(2);
    const keys = notify.mock.calls.map((c) => (c as unknown as [unknown, { dedupeKey: string }])[1].dedupeKey);
    expect(new Set(keys).size).toBe(2);
  });
});

describe("runHourlyAnomalyWatch — 관리자 화면 반복", () => {
  it("11-29 대시보드 급증 재현 → 알림 1건, 문구에 라우트·요청·호출", async () => {
    const chain = (rows: unknown[]) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in"]) c[m] = () => c;
      c.limit = () => Promise.resolve({ data: rows, error: null });
      return c;
    };
    let n = 0;
    const sb = {
      from: () => (n++ === 0 ? chain([]) : chain([adminRow("api.admin.dashboard.overview", 75, 4325)])),
    } as never;
    const notify = vi.fn(async () => ({ ok: true }));
    const r = await runHourlyAnomalyWatch(sb, Date.parse("2026-11-29T04:07:00Z"), {
      loadHot: async () => ({ check: "no_token", rows: [] }),
      notify: notify as never,
    });
    expect(r.notified).toBe(1);
    const arg = (notify.mock.calls[0] as unknown as [unknown, { title: string; body: string; dedupeKey: string }])[1];
    expect(arg.dedupeKey).toBe("hourly_anomaly:admin_route:api.admin.dashboard.overview:2026-11-29");
    expect(arg.title).toBe("관리자 화면 반복 조회 많음");
    expect(arg.body).toContain("api.admin.dashboard.overview");
    expect(arg.body).toContain("4325");
    expect(arg.body).toContain("75");
  });
});

describe("예약 계약", () => {
  it("vercel.json 매시 7분", () => {
    const crons = (JSON.parse(readFileSync(path.join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: { path: string; schedule: string }[];
    }).crons;
    expect(crons).toContainEqual({ path: "/api/cron/hourly-anomaly-watch", schedule: "7 * * * *" });
  });
});
