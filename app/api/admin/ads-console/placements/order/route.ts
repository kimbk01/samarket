import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  parsePlacementOrderBody,
  savePlacementOrder,
} from "@/lib/admin/ads-console/placements/server/save-placement-order";
import { placementSpot } from "@/lib/admin/ads-console/placements/placement-registry";
import { adsOutOfScopeResponse, readAdsScopeFromRequest } from "@/lib/admin/ads-console/server/ads-scope-guard";
import { runWithAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";
import { adsConsoleSpotDomainInScope } from "@/lib/admin/ads-console/domain-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/ads-console/placements/order — 「순서 저장」 (광고 설계 v4 §6-7 · 결함 7-8 · 7-9).
 * body `{ spot, target?, items: [{ id, expected }] (위가 먼저), revision?, scope? }` — scope(범위판) = 자리 도메인이 다르면 403 out_of_scope.
 * 「위가 먼저」를 표마다 순서 칸 방향으로 바꿔 쓴다. 읽은 값과 다르면 409(다른 관리자 저장을 덮어쓰지 않음).
 * 권한 = 그 표의 원래 편집 키 (DIPICK = business · 홈 배너 = settings · 그 밖 = ads).
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const raw = await req.json().catch(() => null);
  const parsed = parsePlacementOrderBody(raw);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  // 범위판(정보 공유) — 자리 도메인이 범위가 아니면 403 (5단계 D1)
  const scopeRead = readAdsScopeFromRequest(req, raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null);
  if (!scopeRead.ok) return scopeRead.response;
  if (scopeRead.scope && !adsConsoleSpotDomainInScope(placementSpot(parsed.body.spot).domain, scopeRead.scope)) {
    return adsOutOfScopeResponse();
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  // 정보 공유 5단계 D7: 자리 범위 검사를 통과한 뒤에만 범위 문맥 — 표별 편집 키 검사가 `community` 키를 인정
  return runWithAdminPermissionScope(scopeRead.scope, () => savePlacementOrder(req, sb, parsed.body));
}
