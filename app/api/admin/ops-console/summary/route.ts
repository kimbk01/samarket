import { NextRequest, NextResponse } from "next/server";
import { manilaLastNDaysRangeUtc } from "@/lib/admin/metrics/manila-period";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { getSupabaseServer } from "@/lib/chat/supabase-server";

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

  // 1) Delivery ops dashboard + health (single roundtrip each)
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

  const dashErr = dashRes.error as { message?: string } | null;
  if (dashErr) {
    const msg = String(dashErr.message ?? "");
    if (/function .* does not exist|Could not find the function/i.test(msg)) {
      return NextResponse.json(
        { ok: false, error: "rpc_missing_admin_delivery_operations_dashboard", hint: "Apply migration admin_delivery_operations_dashboard" },
        { status: 503 }
      );
    }
    return NextResponse.json({ ok: false, error: "rpc_failed_dashboard", message: msg.slice(0, 240) }, { status: 500 });
  }

  let healthPatch: Record<string, unknown> = {};
  const he = healthRes.error as { message?: string } | null;
  if (!he && healthRes.data != null) {
    healthPatch = { health: healthRes.data };
  } else if (he) {
    const hm = String(he.message ?? "");
    if (/function .* does not exist|Could not find the function/i.test(hm)) {
      healthPatch = {
        health: null,
        health_rpc_missing: true,
        health_rpc_hint: "Apply migration 20260516120000_delivery_operations_recovery_center",
      };
    } else {
      healthPatch = {
        health: null,
        health_rpc_error: hm.slice(0, 200),
      };
    }
  } else {
    healthPatch = { health: null };
  }

  const deliveryOps =
    dashRes.data != null && typeof dashRes.data === "object"
      ? { ...withoutLegacyHeldSettlements(dashRes.data as Record<string, unknown>), ...healthPatch, query: { days } }
      : { ...healthPatch, query: { days } };

  // 1.5) 큐 행(주문 단위 합치기·ID 보강·우선순위·페이지)은 GET /api/admin/ops-console/queue 가 DB 에서 한 번에 만든다 (R7).
  //      여기서는 KPI·차트·health 만 돌려준다 — 이전의 600건 상한 보강 조회는 없앴다.

  // 2) Auto actions counts (fast KPI)
  const [{ count: failedAutoActions }, { count: pendingApprovals }] = await Promise.all([
    sbAny
      .from("delivery_operation_alert_actions")
      .select("id", { head: true, count: "exact" })
      .eq("action_status", "failed"),
    sbAny
      .from("delivery_operation_alert_actions")
      .select("id", { head: true, count: "exact" })
      .eq("action_status", "pending_approval"),
  ]);

  // 운영 스위치(platform_runtime_settings)는 읽는 실행기가 없어 요약·경고에서 뺐다 (감사 v3 6-2). 표는 이력으로 남는다.
  return NextResponse.json({
    ok: true,
    viewer_admin_id: admin.userId,
    generated_at: new Date().toISOString(),
    deliveryOps,
    kpi: {
      failed_auto_actions: Number.isFinite(failedAutoActions) ? failedAutoActions : 0,
      pending_approvals: Number.isFinite(pendingApprovals) ? pendingApprovals : 0,
    },
  });
}

