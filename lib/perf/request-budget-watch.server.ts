/**
 * K5 — 요청 예산 운영 감시 실행부. 호출: `/api/cron/request-budget-watch` (하루 1회 09:00 PHT).
 * 계수기 집계(`cm_monitoring_rollup_hourly`)를 읽어 판정하고, 경보가 있을 때만 관리자 알림 1건(하루 1회 dedupe).
 * 2026-11-26 C — `VERCEL_OBSERVABILITY_TOKEN` 이 있으면 라우트·하루 합계 판정은 Vercel 관측(예산을 정한 측정)으로 한다.
 *   Vercel 조회가 없거나 실패하면 지금처럼 계수기로 판정. 시험 기기 호출 수(참고 표시)는 계수기에만 있어 계수기 값을 쓴다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminNotification } from "@/lib/admin/notifications/admin-notification-service";
import { translateBy } from "@/lib/i18n/translate-by";
import { DAILY_TOTAL_BASELINE_DAYS } from "@/lib/perf/request-budget";
import {
  evaluateRequestBudget,
  summarizeBreach,
  type RequestBudgetWatchResult,
  type RouteUsage,
} from "@/lib/perf/request-budget-watch";
import {
  SUPABASE_ROUTE_CATEGORY,
  SUPABASE_ROUTE_TEST_CATEGORY,
  SUPABASE_ROUTE_UNITS_CATEGORY,
} from "@/lib/perf/supabase-call-counter";
import { loadVercelRequestBudgetUsage } from "@/lib/perf/request-budget-vercel-usage.server";

/** 판정에 쓴 측정 — vercel(예산 기준과 같은 측정) · counter(Vercel 조회 불가 시) */
export type RequestBudgetWatchSource = "vercel" | "counter";

const PAGE = 1000;
const MAX_PAGES = 100;
const DAY_MS = 24 * 60 * 60_000;

export type RollupRow = { bucket_hour: string; category: string; metric: string; event_count: number; value_count: number };

export async function readRollupRows(sb: SupabaseClient, sinceIso: string): Promise<RollupRow[]> {
  const out: RollupRow[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await sb
      .from("cm_monitoring_rollup_hourly")
      .select("bucket_hour, category, metric, event_count, value_count")
      .in("category", [SUPABASE_ROUTE_CATEGORY, SUPABASE_ROUTE_TEST_CATEGORY, SUPABASE_ROUTE_UNITS_CATEGORY])
      .gte("bucket_hour", sinceIso)
      .order("bucket_hour", { ascending: true })
      .order("metric", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as RollupRow[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

export function aggregateRollupForWatch(rows: RollupRow[], nowMs: number) {
  const last24hStart = nowMs - DAY_MS;
  const last7dStart = nowMs - 7 * DAY_MS;
  const byMetric = new Map<string, RouteUsage>();
  /** §5-9 저빈도 라우트 판정용 7일 라우트 합계 (실사용 category 만) */
  const byMetric7d = new Map<string, RouteUsage>();
  const dayTotals = new Array<number>(DAILY_TOTAL_BASELINE_DAYS).fill(0);
  let testCalls24h = 0;
  for (const r of rows) {
    const t = Date.parse(r.bucket_hour);
    if (!Number.isFinite(t)) continue;
    const calls = Number(r.event_count) || 0;
    const requests = Number(r.value_count) || 0;
    /** 2026-11-22 단위 행(받는 사람 수)은 호출 수가 아님 — 24시간 라우트에 단위로만 더한다(합계·전일 비교 제외) */
    if (r.category === SUPABASE_ROUTE_UNITS_CATEGORY) {
      if (t >= last24hStart) {
        const u = byMetric.get(r.metric) ?? { metric: r.metric, calls: 0, requests: 0 };
        u.units = (u.units ?? 0) + calls;
        byMetric.set(r.metric, u);
      }
      continue;
    }
    if (t >= last7dStart && r.category === SUPABASE_ROUTE_CATEGORY) {
      const w = byMetric7d.get(r.metric) ?? { metric: r.metric, calls: 0, requests: 0 };
      w.calls += calls;
      w.requests += requests;
      byMetric7d.set(r.metric, w);
    }
    if (t >= last24hStart) {
      if (r.category === SUPABASE_ROUTE_TEST_CATEGORY) {
        testCalls24h += calls;
        continue;
      }
      const u = byMetric.get(r.metric) ?? { metric: r.metric, calls: 0, requests: 0 };
      u.calls += calls;
      u.requests += requests;
      byMetric.set(r.metric, u);
      continue;
    }
    if (r.category !== SUPABASE_ROUTE_CATEGORY) continue;
    const dayIndex = Math.floor((last24hStart - t - 1) / DAY_MS);
    if (dayIndex >= 0 && dayIndex < DAILY_TOTAL_BASELINE_DAYS) dayTotals[dayIndex]! += calls;
  }
  return { last24h: [...byMetric.values()], last7d: [...byMetric7d.values()], previousDailyTotals: dayTotals, testCalls24h };
}

export async function runRequestBudgetWatch(
  sb: SupabaseClient,
  nowMs: number = Date.now(),
): Promise<RequestBudgetWatchResult & { source: RequestBudgetWatchSource; notified: boolean }> {
  const since = new Date(nowMs - (DAILY_TOTAL_BASELINE_DAYS + 1) * DAY_MS).toISOString();
  const rows = await readRollupRows(sb, since);
  const counterInput = aggregateRollupForWatch(rows, nowMs);
  const vercel = await loadVercelRequestBudgetUsage(nowMs);
  const source: RequestBudgetWatchSource = vercel ? "vercel" : "counter";
  const result = evaluateRequestBudget(
    vercel
      ? {
          last24h: vercel.last24h,
          /** 저빈도 7일 판정은 계수기 값(Vercel 관측은 24시간 창만) */
          last7d: counterInput.last7d,
          previousDailyTotals: vercel.previousDailyTotals,
          testCalls24h: counterInput.testCalls24h,
        }
      : counterInput,
  );
  console.info("[request-budget-watch] judged", {
    source,
    window: vercel ? `${vercel.windowStart}~${vercel.windowEnd}` : "last24h",
    total24h: result.total24h,
    breaches: result.breaches.length,
  });
  if (result.breaches.length === 0) return { ...result, source, notified: false };

  const items = `[${source}] ${result.breaches.slice(0, 12).map(summarizeBreach).join(" · ")}`;
  console.error("[request-budget-watch] breach", { count: result.breaches.length, total24h: result.total24h, items });
  const day = new Date(nowMs + 8 * 60 * 60_000).toISOString().slice(0, 10);
  const r = await createAdminNotification(sb, {
    broadcastPermission: null,
    requiredPermission: null,
    kind: "request_budget_alert",
    severity: "warning",
    title: translateBy("ko", "admin_request_budget_alert_title", { count: result.breaches.length }),
    body: translateBy("ko", "admin_request_budget_alert_body", {
      total: result.total24h,
      test: result.testCalls24h,
      items,
    }),
    dedupeKey: `request_budget_alert:${day}`,
    push: true,
  });
  if (!r.ok) console.error("[request-budget-watch] notify_failed", r.error);
  return { ...result, source, notified: r.ok };
}
