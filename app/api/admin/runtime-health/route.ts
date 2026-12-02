import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { aggregateRollupForWatch, readRollupRows } from "@/lib/perf/request-budget-watch.server";
import { evaluateRequestBudget } from "@/lib/perf/request-budget-watch";
import { ADMIN_SCHEDULED_JOBS } from "@/lib/admin/system/scheduled-jobs.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/runtime-health — 시스템 상태 (감사 v3 6-2 · Owner 2026-12-02 「권장안대로 진행」). 최고관리자만.
 * 모두 이미 있는 데이터원:
 *  1) 운영 배포 = Vercel 이 빌드에 넣는 `VERCEL_GIT_COMMIT_SHA`·`VERCEL_GIT_COMMIT_MESSAGE`
 *  2) 요청 예산 24시간 = `cm_monitoring_rollup_hourly`(계수기 집계) + `evaluateRequestBudget`(하루 감시와 같은 판정)
 *  3) 집계 신선도 = 같은 표의 최신 bucket_hour
 *  4) 최근 경보 7일 = `admin_notifications` kind=request_budget_alert (받는 사람별 행 → dedupe_key 로 하나)
 *  5) 예약 작업 = `vercel.json` crons (「마지막 실행」 원장 없음 — Owner 결정 5)
 *  6) DB 기능 = `detect_platform_runtime_capabilities` (맨 아래 접힘)
 * 운영 스위치(platform_runtime_settings)는 읽는 실행기가 없어 화면·저장 API 를 지웠다. 표는 이력으로 남긴다.
 * 칸마다 따로 실패한다 — 한 칸 실패가 화면 전체를 막지 않는다.
 */

const DAY_MS = 24 * 60 * 60_000;
const ALERT_DAYS = 7;
const ALERT_SCAN_LIMIT = 200;

type CapabilitiesRow = {
  pg_version: string | null;
  pg_version_num: number | null;
  supports_pg_cron: boolean;
  supports_publication_column_filter: boolean;
  supports_advanced_rpc: boolean;
  supports_advisory_lock: boolean;
  supports_realtime_optimization: boolean;
  checked_at?: string | null;
};

const CAPABILITIES_COLUMNS =
  "pg_version, pg_version_num, supports_pg_cron, supports_publication_column_filter, supports_advanced_rpc, supports_advisory_lock, supports_realtime_optimization, checked_at";

/** 예산 경보 표 한 줄 — over_budget = 예산 넘음 · unbudgeted = 예산 없이 호출 많음 */
type BudgetAlertRow = {
  kind: "over_budget" | "unbudgeted";
  route: string;
  calls: number;
  requests: number;
  perRequest: number | null;
  budget: number | null;
  factor: number | null;
};

type Part<T> = { ok: true; data: T } | { ok: false; error: string };

async function part<T>(run: () => Promise<T>): Promise<Part<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (e) {
    return { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 160) || "failed" };
  }
}

/**
 * 기능 감지 RPC → 실패하면 마지막 저장 행.
 * 감지 함수의 「여러 열 스칼라 서브쿼리(42601)」 결함은 20271031100000 마이그레이션에서 고쳤다.
 * 저장 행 대체는 그 마이그레이션이 없는 환경·일시 오류에서 화면이 비지 않게 남겨 둔다.
 */
async function loadCapabilities(sb: ReturnType<typeof getSupabaseServer>): Promise<CapabilitiesRow | null> {
  const s = sb as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const capRes = await s.rpc("detect_platform_runtime_capabilities", { p_force: false });
  if (!capRes.error) return (capRes.data ?? null) as CapabilitiesRow | null;
  const rowRes = await s.from("platform_runtime_capabilities").select(CAPABILITIES_COLUMNS).eq("singleton", 1).maybeSingle();
  if (rowRes.error) throw new Error(String(capRes.error.message ?? "capabilities_failed"));
  return (rowRes.data ?? null) as CapabilitiesRow | null;
}

export async function GET() {
  const admin = await requireSuperAdmin();
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: "server_config" }, { status: 503 });
  }
  const s = sb as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const nowMs = Date.now();

  const sha = String(process.env.VERCEL_GIT_COMMIT_SHA ?? "").trim();
  const message = String(process.env.VERCEL_GIT_COMMIT_MESSAGE ?? "").split("\n")[0]?.trim() ?? "";

  const [budget, freshness, alerts, capabilities] = await Promise.all([
    part(async () => {
      const rows = await readRollupRows(sb, new Date(nowMs - DAY_MS).toISOString());
      const agg = aggregateRollupForWatch(rows, nowMs);
      const result = evaluateRequestBudget({ last24h: agg.last24h, previousDailyTotals: [], testCalls24h: agg.testCalls24h });
      // 하루 감시와 같은 경보 2종: 예산 넘은 라우트 + 예산이 없는데 호출이 많은 라우트(unbudgeted_route)
      const over = result.breaches
        .flatMap((b): BudgetAlertRow[] => {
          if (b.kind === "route_over_budget") {
            return [
              {
                kind: "over_budget",
                route: b.route,
                calls: b.calls,
                requests: b.requests,
                perRequest: b.perRequest,
                budget: b.budget,
                factor: b.budget > 0 ? Math.round((b.perRequest / b.budget) * 10) / 10 : null,
              },
            ];
          }
          if (b.kind === "unbudgeted_route") {
            return [
              {
                kind: "unbudgeted",
                route: b.metric,
                calls: b.calls,
                requests: b.requests,
                perRequest: b.requests > 0 ? Math.round((b.calls / b.requests) * 10) / 10 : null,
                budget: null,
                factor: null,
              },
            ];
          }
          return [];
        })
        .sort((a, b) => (b.factor ?? 0) - (a.factor ?? 0) || b.calls - a.calls);
      return {
        total24h: result.total24h,
        counterSilent: result.breaches.some((b) => b.kind === "counter_silent"),
        overBudget: over,
      };
    }),
    part(async () => {
      const { data, error } = await s
        .from("cm_monitoring_rollup_hourly")
        .select("bucket_hour")
        .order("bucket_hour", { ascending: false })
        .limit(1);
      if (error) throw new Error(String(error.message ?? "rollup_failed"));
      const row = ((data ?? []) as { bucket_hour?: string | null }[])[0];
      return { latestBucketHour: row?.bucket_hour ?? null };
    }),
    part(async () => {
      const { data, error } = await s
        .from("admin_notifications")
        .select("dedupe_key, title, body, created_at")
        .eq("kind", "request_budget_alert")
        .gte("created_at", new Date(nowMs - ALERT_DAYS * DAY_MS).toISOString())
        .order("created_at", { ascending: false })
        .limit(ALERT_SCAN_LIMIT);
      if (error) throw new Error(String(error.message ?? "alerts_failed"));
      const seen = new Set<string>();
      const items: { dedupeKey: string; title: string; body: string | null; createdAt: string }[] = [];
      for (const r of (data ?? []) as { dedupe_key: string; title: string; body: string | null; created_at: string }[]) {
        if (seen.has(r.dedupe_key)) continue;
        seen.add(r.dedupe_key);
        items.push({ dedupeKey: r.dedupe_key, title: r.title, body: r.body, createdAt: r.created_at });
      }
      return { items, truncated: (data ?? []).length >= ALERT_SCAN_LIMIT };
    }),
    part(() => loadCapabilities(sb)),
  ]);

  return NextResponse.json({
    ok: true,
    generatedAt: new Date(nowMs).toISOString(),
    deploy: { sha: sha ? sha.slice(0, 7) : null, message: message || null },
    budget,
    freshness,
    alerts,
    crons: ADMIN_SCHEDULED_JOBS,
    capabilities,
  });
}
