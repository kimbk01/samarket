import { NextRequest, NextResponse } from "next/server";
import { manilaLastNDaysRangeUtc } from "@/lib/admin/metrics/manila-period";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { readThroughAdminShortSharedCache } from "@/lib/admin/ops-console/admin-short-shared-cache";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 정산-3 (DIPICK 감사 v2 2026-12-02): 레거시 「보류 정산」 지표는 상황판에서 뺐다 —
 * store_settlements 생성 중단(LEGACY_STORE_SETTLEMENT_WRITER_ENABLED=false). 응답 kpis 에서도 내려보내지 않는다.
 */
function withoutLegacyHeldSettlements(dash: Record<string, unknown>): Record<string, unknown> {
  const kpis = dash.kpis;
  if (!kpis || typeof kpis !== "object") return dash;
  const { held_settlements_count: _held, ...rest } = kpis as Record<string, unknown>;
  return { ...dash, kpis: rest };
}

/** 대시보드·점검 RPC 공용 캐시 — 메모리 10초 · 서버 간 15초 (감사 C-1) */
const OPS_SUMMARY_RPC_CACHE_TTL_MS = 10_000;
const OPS_SUMMARY_RPC_SHARED_REVALIDATE_SEC = 15;

function isMissingFunctionMessage(msg: string): boolean {
  return /function .* does not exist|Could not find the function/i.test(msg);
}

export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: "server_config" }, { status: 503 });
  }
  const sbAny = sb as any;

  const sp = req.nextUrl.searchParams;
  const daysRaw = Number(sp.get("days") ?? "7");
  const days = Number.isFinite(daysRaw) ? Math.min(30, Math.max(1, Math.floor(daysRaw))) : 7;

  // 일 경계는 Asia/Manila 자정 — RPC 일별 버킷(AT TIME ZONE 'Asia/Manila')과 동일 달력.
  const { todayStartIso, todayEndExIso, rangeStartIso } = manilaLastNDaysRangeUtc(days);

  // 1) 대시보드 + 점검 RPC 와 자동 조치 숫자 2개를 한 번에 (감사 C-1).
  //    대시보드·점검은 관리자 개인 값이 없어 짧은 공용 캐시(15초)로 창·서버끼리 나눠 쓴다. 실패는 공유하지 않는다.
  type RpcPlain = { data: unknown; errorMessage: string | null };
  const toPlain = (r: { data?: unknown; error?: { message?: string } | null }): RpcPlain => ({
    data: r?.data ?? null,
    errorMessage: r?.error ? String(r.error.message ?? "rpc_error") : null,
  });
  const loadRpcs = async (): Promise<{ dash: RpcPlain; health: RpcPlain }> => {
    const [dashRes, healthRes] = await Promise.all([
      sbAny.rpc("admin_delivery_operations_dashboard", {
        p_today_start: todayStartIso,
        p_today_end_ex: todayEndExIso,
        p_range_start: rangeStartIso,
        p_range_end_ex: todayEndExIso,
        // S-12 / DB-2 — 실시간 상황판은 처리 큐 화면: 기존과 같이 전 매장 집계 (통계 화면만 실매장 기본).
        p_include_test: true,
      }),
      sbAny.rpc("admin_delivery_operations_health"),
    ]);
    return { dash: toPlain(dashRes), health: toPlain(healthRes) };
  };
  const countByStatus = (status: string) =>
    sbAny
      .from("delivery_operation_alert_actions")
      .select("id", { head: true, count: "exact" })
      .eq("action_status", status);

  const [rpcs, failedRes, pendingRes] = await Promise.all([
    readThroughAdminShortSharedCache(`ops-console-summary-rpcs|d${days}`, loadRpcs, {
      ttlMs: OPS_SUMMARY_RPC_CACHE_TTL_MS,
      revalidateSec: OPS_SUMMARY_RPC_SHARED_REVALIDATE_SEC,
      shareable: (v) => v.dash.errorMessage == null && v.health.errorMessage == null,
    }),
    countByStatus("failed"),
    countByStatus("pending_approval"),
  ]);

  const dashErrMsg = rpcs.dash.errorMessage;
  if (dashErrMsg != null) {
    if (isMissingFunctionMessage(dashErrMsg)) {
      return NextResponse.json(
        { ok: false, error: "rpc_missing_admin_delivery_operations_dashboard", hint: "Apply migration admin_delivery_operations_dashboard" },
        { status: 503 }
      );
    }
    // T-17 — DB 원문은 서버 기록에만
    return internalErrorResponse("rpc_failed_dashboard", "[admin ops-console summary]", dashErrMsg);
  }

  let healthPatch: Record<string, unknown> = {};
  const hm = rpcs.health.errorMessage;
  if (hm == null && rpcs.health.data != null) {
    healthPatch = { health: rpcs.health.data };
  } else if (hm != null) {
    if (isMissingFunctionMessage(hm)) {
      healthPatch = {
        health: null,
        health_rpc_missing: true,
        health_rpc_hint: "Apply migration 20260516120000_delivery_operations_recovery_center",
      };
    } else {
      console.error("[admin ops-console summary] health", hm.slice(0, 240));
      healthPatch = { health: null, health_rpc_error: "health_rpc_failed" };
    }
  } else {
    healthPatch = { health: null };
  }

  const dashData = rpcs.dash.data;
  const deliveryOps =
    dashData != null && typeof dashData === "object"
      ? { ...withoutLegacyHeldSettlements(dashData as Record<string, unknown>), ...healthPatch, query: { days } }
      : { ...healthPatch, query: { days } };

  // 1.5) 큐 행(주문 단위 합치기·ID 보강·우선순위·페이지)은 GET /api/admin/ops-console/queue 가 DB 에서 한 번에 만든다 (R7).

  // 2) 자동 조치 숫자 — 조회 실패는 null(화면 「—」), 0 으로 바꾸지 않는다 (감사 E-2).
  const countOrNull = (r: { count?: number | null; error?: { message?: string } | null }, tag: string) => {
    if (r?.error) {
      console.error("[admin ops-console summary]", tag, String(r.error.message ?? "").slice(0, 240));
      return null;
    }
    return typeof r?.count === "number" && Number.isFinite(r.count) ? r.count : null;
  };
  const failedAutoActions = countOrNull(failedRes, "failed_count");
  const pendingApprovals = countOrNull(pendingRes, "pending_count");

  // 운영 스위치(platform_runtime_settings)는 읽는 실행기가 없어 요약·경고에서 뺐다 (감사 v3 6-2). 표는 이력으로 남는다.
  return NextResponse.json({
    ok: true,
    viewer_admin_id: admin.userId,
    generated_at: new Date().toISOString(),
    deliveryOps,
    kpi: {
      failed_auto_actions: failedAutoActions,
      pending_approvals: pendingApprovals,
    },
  });
}

