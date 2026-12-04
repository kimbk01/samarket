import { NextRequest, NextResponse } from "next/server";
import {
  adsOutOfScopeResponse,
  adsScopeAllowsProduct,
  loadAdProductDomain,
  readAdsScopeFromRequest,
} from "@/lib/admin/ads-console/server/ads-scope-guard";
import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { createFeedAdProduct, deleteFeedAdProduct } from "@/lib/ads/feed-ad-products";
import { feedAdProductTitle } from "@/lib/ads/feed-ad-product-title";
import {
  createPopupAdPackage,
  deleteDeliveryAdPackage,
  deletePopupAdPackage,
} from "@/lib/admin/ads-console/c2/product-periods-server";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 광고 상품·가격 카드 — 기간 추가(POST)·빼기(DELETE) (설계 v4 · 6-6 · 7-7).
 * 권한 = 그 상품의 기존 가격 수정과 같은 키: 피드 배너·매장 팝업 = ads · DIPICK 기간 빼기 = business
 *   (DIPICK 기간 추가는 기존 `PATCH /api/admin/delivery-ads/commercial` op create_package 를 그대로 쓴다).
 * 사유 필수 · 감사 1행 · 빼기는 처음 읽은 updated_at 이 다르면 409(덮어쓰지 않음) · 산 기록이 있으면 409 in_use.
 */
type Body = {
  source?: string;
  id?: string;
  expectedUpdatedAt?: string;
  domain?: string;
  communityScope?: string | null;
  durationDays?: number;
  pointCost?: number;
  priceMinor?: number;
  isActive?: boolean;
  extendMaxDays?: number | null;
  reason?: string;
  /** 범위판(정보 공유) — 상품 domain 이 범위가 아니면 403 out_of_scope (5단계 D1) */
  scope?: unknown;
};

const statusOf = (code: string) =>
  code === "stale_updated_at" || code === "in_use" || code === "duplicate_days"
    ? 409
    : code === "not_found"
      ? 404
      : code === "forbidden"
        ? 403
        : 400;

async function readBody(req: NextRequest): Promise<Body | null> {
  try {
    return (await req.json()) as Body;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const base = await requireAdminFirst();
  if (!base.ok) return base.response;
  const body = await readBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const scopeRead = readAdsScopeFromRequest(req, body as unknown as Record<string, unknown>);
  if (!scopeRead.ok) return scopeRead.response;
  // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 같은 scope 로 아래에서 상품 도메인을 대조한다
  const gate = await gateAdminActorPermissionInScope(base, "ads", scopeRead.scope);
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  const source = String(body.source ?? "");
  // 범위판 기간 추가 = 그 범위 상품만 — 정보 공유·마켓 = 그 도메인 피드 배너 상품 · 배달 = 매장 팝업 상품 (어드민 감사 6단계)
  if (scopeRead.scope && !adsScopeAllowsProduct(scopeRead.scope, source, body.domain ?? null)) return adsOutOfScopeResponse();

  if (source === "feed") {
    const domain = body.domain === "trade" ? "trade" : body.domain === "community" ? "community" : null;
    if (!domain) return NextResponse.json({ ok: false, error: "invalid_domain" }, { status: 400 });
    const days = Math.floor(Number(body.durationDays));
    const result = await createFeedAdProduct(sb, {
      domain,
      communityScope: body.communityScope === "all" ? "all" : body.communityScope === "topic" ? "topic" : null,
      durationDays: days,
      pointCost: Number(body.pointCost),
      isActive: body.isActive === true,
      extendMaxDays: body.extendMaxDays ?? null,
      titleKo: feedAdProductTitle("ko", { domain, durationDays: days }),
      titleEn: feedAdProductTitle("en", { domain, durationDays: days }),
    });
    if (!result.ok) return adminErrorResponse(result.error, statusOf(result.error));
    await appendAdminRouteAudit(sb, req, {
      actorId: gate.actor.userId,
      targetType: "feed_ad_product",
      targetId: result.product.id,
      action: "feed_ad_product.create",
      before: null,
      after: { ...(result.product as unknown as Record<string, unknown>), reason },
    });
    return NextResponse.json({ ok: true, product: result.product });
  }

  if (source === "popup_package") {
    const result = await createPopupAdPackage(sb, {
      durationDays: Number(body.durationDays),
      priceMinor: Number(body.priceMinor),
      isActive: body.isActive === true,
    });
    if (!result.ok) return adminErrorResponse(result.error, statusOf(result.error));
    await appendAdminRouteAudit(sb, req, {
      actorId: gate.actor.userId,
      targetType: "platform_popup_ad_package",
      targetId: String(result.row.id ?? ""),
      action: "ads_console.popup_package.create",
      before: null,
      after: { ...result.row, reason },
    });
    return NextResponse.json({ ok: true, row: result.row });
  }

  return NextResponse.json({ ok: false, error: "invalid_source" }, { status: 400 });
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const base = await requireAdminFirst();
  if (!base.ok) return base.response;
  const body = await readBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const source = String(body.source ?? "");
  if (source !== "feed" && source !== "popup_package" && source !== "delivery_package") {
    return NextResponse.json({ ok: false, error: "invalid_source" }, { status: 400 });
  }
  // 권한 = 그 상품 가격 수정 API 와 같은 키 (피드·팝업 = ads · 배달 상품 = business)
  // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 같은 scope 로 아래에서 상품 도메인을 대조한다(범위판은 피드만)
  const deleteScope = readAdsScopeFromRequest(req, body as unknown as Record<string, unknown>);
  if (!deleteScope.ok) return deleteScope.response;
  const gate = await gateAdminActorPermissionInScope(base, source === "delivery_package" ? "business" : "ads", deleteScope.scope);
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  const id = String(body.id ?? "").trim();
  const expected = String(body.expectedUpdatedAt ?? "");
  // 범위판 기간 빼기 = 그 범위 상품만 (피드 배너 = 상품 domain 칸으로 판정 · 배달 = 매장 팝업·DIPICK 상품 — 어드민 감사 6단계)
  const scopeRead = deleteScope;
  if (
    scopeRead.scope &&
    !adsScopeAllowsProduct(
      scopeRead.scope,
      source,
      source === "feed" ? await loadAdProductDomain(sb, "feed_ad_products", id) : null
    )
  ) {
    return adsOutOfScopeResponse();
  }

  const result =
    source === "feed"
      ? await deleteFeedAdProduct(sb, id, expected)
      : source === "popup_package"
        ? await deletePopupAdPackage(sb, id, expected)
        : await deleteDeliveryAdPackage(sb, id, expected);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: statusOf(result.error) });
  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: source === "feed" ? "feed_ad_product" : source === "popup_package" ? "platform_popup_ad_package" : "delivery_ad_package",
    targetId: id,
    action: `ads_console.product_period.delete.${source}`,
    before: result.before as unknown as Record<string, unknown>,
    after: { deleted: true, reason },
  });
  return NextResponse.json({ ok: true });
}
