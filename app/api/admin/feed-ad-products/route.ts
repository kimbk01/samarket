import { NextRequest, NextResponse } from "next/server";
import { adsOutOfScopeResponse, loadAdProductDomain, readAdsScopeFromRequest } from "@/lib/admin/ads-console/server/ads-scope-guard";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import {
  listFeedAdProducts,
  updateFeedAdProduct,
  type FeedAdProductPatch,
} from "@/lib/ads/feed-ad-products";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/feed-ad-products — all products (incl. inactive). */
export async function GET() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const products = await listFeedAdProducts(sb, { activeOnly: false });
  return NextResponse.json({ ok: true, products });
}

/**
 * PATCH /api/admin/feed-ad-products — update duration/price/active/sort/titles/extend max days(`extendMaxDays` 1~365).
 * 광고 감사 A-1: `ads` 권한 · 사유 필수 · `expectedUpdatedAt` 이 다르면 409 (덮어쓰기 없음).
 */
export async function PATCH(req: NextRequest) {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const base = await requireAdminFirst();
  if (!base.ok) return base.response;
  let body: FeedAdProductPatch & { id?: string; expectedUpdatedAt?: string; reason?: string; scope?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  // 범위판(정보 공유 › 광고 › 상품·가격) — 상품 domain 칸이 범위가 아니면 403 (5단계 D1)
  const scopeRead = readAdsScopeFromRequest(req, body as unknown as Record<string, unknown>);
  if (!scopeRead.ok) return scopeRead.response;
  // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 같은 scope 로 아래에서 상품 도메인을 대조한다
  const gate = await gateAdminActorPermissionInScope(base, "ads", scopeRead.scope);
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const id = String(body.id ?? "").trim();
  if (!id) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }
  const reason = parseAdminReason(body.reason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }
  if (scopeRead.scope && (await loadAdProductDomain(sb, "feed_ad_products", id)) !== scopeRead.scope) {
    return adsOutOfScopeResponse();
  }

  const beforeProducts = await listFeedAdProducts(sb, { activeOnly: false }).catch(() => []);
  const beforeProduct = beforeProducts.find((p) => p.id === id) ?? null;

  const result = await updateFeedAdProduct(sb, id, {
    durationDays: body.durationDays,
    pointCost: body.pointCost,
    titleKo: body.titleKo,
    titleEn: body.titleEn,
    isActive: body.isActive,
    sortOrder: body.sortOrder,
    extendMaxDays: body.extendMaxDays,
  }, String(body.expectedUpdatedAt ?? ""));
  if (!result.ok) {
    const status =
      result.error === "not_found" ? 404 : result.error === "stale_updated_at" ? 409 : 400;
    return adminErrorResponse(result.error, status);
  }

  // Refetch from DB — never trust client-only state as persisted.
  const products = await listFeedAdProducts(sb, { activeOnly: false });
  const persisted = products.find((p) => p.id === id) ?? result.product;
  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "feed_ad_product",
    targetId: id,
    action: "feed_ad_product.update",
    before: (beforeProduct as unknown as Record<string, unknown> | null) ?? null,
    after: persisted ? { ...(persisted as unknown as Record<string, unknown>), reason } : null,
  });
  return NextResponse.json({ ok: true, product: persisted, products });
}
