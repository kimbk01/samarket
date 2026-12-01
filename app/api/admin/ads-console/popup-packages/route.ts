import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { loadPopupAdPackages } from "@/lib/admin/ads-console/c2/popup-packages-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — 매장 팝업 상품 목록 (상품·가격 화면이 저장 뒤 다시 읽는다 · 조회 = 활성 관리자 전원, 다른 상품 읽기 API 와 같음).
 * 조회 실패는 503 (빈 목록과 구분).
 */
export async function GET(): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  const packages = await loadPopupAdPackages(sb);
  if (packages == null) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 503 });
  return NextResponse.json({ ok: true, packages });
}

/**
 * PATCH /api/admin/ads-console/popup-packages — 매장 팝업 상품 금액·일수·판매 (설계 v3 §4 「상품·가격」)
 * body { id, expectedUpdatedAt, priceMinor, durationDays, isActive, reason }
 * → RPC `admin_update_platform_popup_ad_package` (낙관적 잠금 · 감사 1행). 다른 관리자가 먼저 저장했으면 409.
 * 권한 = ads (화면 쓰기 확인도 같은 ads 키 — 설계 v4 7-7: 예전 화면은 배달 가격 화면의 business 키로 확인해 서로 달랐다).
 */
export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    expectedUpdatedAt?: string;
    priceMinor?: number;
    durationDays?: number;
    isActive?: boolean;
    reason?: string;
  };
  const id = String(body.id ?? "").trim();
  const expected = String(body.expectedUpdatedAt ?? "").trim();
  if (!id || !expected) return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  if (!String(body.reason ?? "").trim()) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  const { data, error } = await sb.rpc("admin_update_platform_popup_ad_package", {
    p_id: id,
    p_admin: gate.actor.userId,
    p_price_minor: body.priceMinor == null ? null : Math.round(Number(body.priceMinor)),
    p_duration_days: body.durationDays == null ? null : Math.floor(Number(body.durationDays)),
    p_is_active: typeof body.isActive === "boolean" ? body.isActive : null,
    p_expected_updated_at: expected,
  });
  if (error) {
    console.warn("[ads-console/popup-packages] rpc failed", error.message);
    return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
  }
  const r = (data ?? {}) as { ok?: boolean; error?: string };
  if (r.ok !== true) {
    const code = r.error ?? "save_failed";
    const status = code === "stale_updated_at" ? 409 : code === "forbidden" ? 403 : code === "not_found" ? 404 : 400;
    return NextResponse.json({ ok: false, error: code }, { status });
  }
  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "platform_popup_ad_package",
    targetId: id,
    action: "ads_console.popup_package.update",
    before: null,
    after: {
      price_minor: body.priceMinor ?? null,
      duration_days: body.durationDays ?? null,
      is_active: typeof body.isActive === "boolean" ? body.isActive : null,
      reason: String(body.reason ?? "").trim(),
    },
  });
  return NextResponse.json({ ok: true });
}
