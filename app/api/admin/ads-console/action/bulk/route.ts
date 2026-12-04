import { NextRequest, NextResponse } from "next/server";
import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import { runWithAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { adsConsoleNeedsAdsGate } from "@/lib/admin/ads-console/server/run-ads-console-action";
import { runAdsConsoleBulk } from "@/lib/admin/ads-console/server/run-ads-console-bulk";
import { adsConsoleBulkSummary, parseAdsConsoleBulkBody } from "@/lib/admin/ads-console/bulk-actions";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { parseAdsConsoleActionScope } from "@/lib/admin/ads-console/action-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/ads-console/action/bulk — body { action: pause|end|delete, items: [{kind,id}] (최대 50), reason, fault?, lang, scope? }
 * scope(범위판) = 건마다 범위 검사 — 범위 밖 건은 그 행만 out_of_scope 실패(완료 n · 실패 m 결과 그대로).
 * 단건 조치를 한 건씩 부른다(판정 표 재검사 · 기존 처리 함수 · 다시 시도 없음) → 행마다 결과.
 * 권한: 광고(ads) 키가 필요한 종류가 하나라도 있으면 ads 키 · 배달 광고·매장 팝업은 처리기가 business 키를 강제한다.
 * 감사: 건마다 기존 처리 함수가 기록하고, 이 route 는 묶음 1건(조치·사유·성공/실패 건)을 `ads_console.bulk_<조치>` 로 1줄 남긴다.
 */
export async function POST(req: NextRequest) {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const base = await requireAdminFirst();
  if (!base.ok) return base.response;
  const raw = (await req.clone().json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = parseAdsConsoleBulkBody(raw);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const scope = parseAdsConsoleActionScope(raw?.scope);
  if (!scope.ok) return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });

  let adminUserId: string;
  if (parsed.items.some((it) => adsConsoleNeedsAdsGate(it.kind))) {
    // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 건마다 단건 조치가 같은 scope 로 범위 검사를 먼저 한다
    const gate = await gateAdminActorPermissionInScope(base, "ads", scope.scope);
    if (!gate.ok) return gate.response;
    adminUserId = gate.actor.userId;
  } else {
    adminUserId = base.actor.userId;
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const results = await runWithAdminPermissionScope(scope.scope, () =>
    runAdsConsoleBulk(req, {
      sb,
      adminUserId,
      action: parsed.action,
      items: parsed.items,
      reason: parsed.reason,
      fault: parsed.fault,
      lang: parsed.lang,
      scope: scope.scope,
    })
  );
  const summary = adsConsoleBulkSummary(results);
  if (summary.done > 0) {
    await appendAdminRouteAudit(sb, req, {
      actorId: adminUserId,
      targetType: "ads_console",
      targetId: null,
      action: `ads_console.bulk_${parsed.action}`,
      after: {
        reason: parsed.reason,
        done: results.filter((r) => r.ok).map((r) => `${r.kind}:${r.id}`),
        failed: results.filter((r) => !r.ok).map((r) => `${r.kind}:${r.id}:${r.error ?? ""}`),
      },
    });
  }
  return NextResponse.json({ ok: true, results, ...summary });
}
