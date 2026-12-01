import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { adsConsoleNeedsAdsGate } from "@/lib/admin/ads-console/server/run-ads-console-action";
import { runAdsConsoleBulk } from "@/lib/admin/ads-console/server/run-ads-console-bulk";
import { adsConsoleBulkSummary, parseAdsConsoleBulkBody } from "@/lib/admin/ads-console/bulk-actions";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/ads-console/action/bulk — body { action: pause|end|delete, items: [{kind,id}] (최대 50), reason, fault?, lang }
 * 단건 조치를 한 건씩 부른다(판정 표 재검사 · 기존 처리 함수 · 다시 시도 없음) → 행마다 결과.
 * 권한: 광고(ads) 키가 필요한 종류가 하나라도 있으면 ads 키 · 배달 광고·매장 팝업은 처리기가 business 키를 강제한다.
 * 감사: 건마다 기존 처리 함수가 기록하고, 이 route 는 묶음 1건(조치·사유·성공/실패 건)을 `ads_console.bulk_<조치>` 로 1줄 남긴다.
 */
export async function POST(req: NextRequest) {
  const parsed = parseAdsConsoleBulkBody(await req.clone().json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });

  let adminUserId: string;
  if (parsed.items.some((it) => adsConsoleNeedsAdsGate(it.kind))) {
    const gate = await requireAdminPermission("ads");
    if (!gate.ok) return gate.response;
    adminUserId = gate.actor.userId;
  } else {
    const gate = await requireAdminApiUser();
    if (!gate.ok) return gate.response;
    adminUserId = gate.userId;
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const results = await runAdsConsoleBulk(req, {
    sb,
    adminUserId,
    action: parsed.action,
    items: parsed.items,
    reason: parsed.reason,
    fault: parsed.fault,
    lang: parsed.lang,
  });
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
