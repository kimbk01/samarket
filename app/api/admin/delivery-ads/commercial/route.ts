import { NextRequest, NextResponse } from "next/server";
import {
  evaluateDeliveryHomeNotRecruiting,
  evaluateStoresHomeFeedSellable,
} from "@/lib/stores/advertising/delivery-ad-home-feed-sell-gate";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { loadDeliveryAdCommercialCatalog } from "@/lib/stores/advertising/delivery-ad-commercial-catalog";
import {
  adminCreateDeliveryAdPackage,
  adminSetPlacementSellable,
  adminUpdateDeliveryAdExtensionPolicy,
  adminUpdateDeliveryAdPackagePrice,
  adminUpdateDeliveryAdPartnerConfig,
  adminUpdateDeliveryAdProductCommercial,
} from "@/lib/stores/advertising/delivery-ad-commercial-admin-writer";
import { isDeliveryAdProductKey } from "@/lib/stores/advertising/delivery-ad-product-registry";
import {
  DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS,
  isDeliveryAdCommercialPlacementKey,
} from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { catalogPair } from "@/lib/i18n/catalog-pair";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — full commercial catalog for Admin settings. */
export async function GET() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  const catalog = await loadDeliveryAdCommercialCatalog(sb);
  /** SA-01④: 배달 홈 매장 홍보 노출 자리(「더 많은 매장」 광고 연동) — 꺼져 있으면 가격 화면 그 줄에 「팔리지 않음」. 확인 실패 = null(표시 안 함) */
  // D8 (2026-11-30): 모집 모드면 홈 자리(상단 배너·매장 홍보)를 팔지 않는다 — 가격 화면에 이유 표시. 확인 실패 = null
  // 모집 판정은 한 번만 읽어 홈 홍보 판정에 넘긴다
  const homeNotRecruiting = await evaluateDeliveryHomeNotRecruiting(sb).catch(() => null);
  const homeFeedSellable =
    homeNotRecruiting === null
      ? null
      : await evaluateStoresHomeFeedSellable(sb, { notRecruiting: homeNotRecruiting }).catch(() => null);
  return NextResponse.json({
    ok: true,
    catalog,
    homeFeedSellable,
    deliveryRecruiting: homeNotRecruiting === null ? null : !homeNotRecruiting,
    placementLabels: DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS,
    priceChangeWarning: catalogPair("api_price_changes_do_not_apply_retroactively"),
  });
}

type PatchBody = {
  op?: string;
  reason?: string;
  productKey?: string;
  displayName?: string;
  description?: string | null;
  enabled?: boolean;
  acceptingApplications?: boolean;
  packageId?: string;
  priceAmountMinor?: number | null;
  durationDays?: number;
  displayOrder?: number;
  /** SA-12: 화면이 읽은 패키지 `updated_at` */
  expectedUpdatedAt?: string;
  inventoryKey?: string;
  sellable?: boolean;
  code?: string;
  extensionEnabled?: boolean;
  additionalDayPriceMinor?: number | null;
  minimumExtensionDays?: number;
  maximumExtensionDays?: number;
  monthlyFeeMinor?: number | null;
  advertisingDiscountPercent?: number;
  acceptingNewMembers?: boolean;
  /** Partner 동시 저장 확인 — 화면이 읽은 version (광고 설계 v4 7-7) */
  expectedVersion?: number;
};

/** PATCH — canonical Admin commercial writes (server authority). */
export async function PATCH(req: NextRequest) {
  // v4 W1 API-02 — 관리자 쓰기 = `business` 권한 키 (같은 도메인 actions·extend 와 동일).
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const op = String(body.op ?? "").trim();
  const reason = String(body.reason ?? "").trim() || "admin_commercial_update";
  const actorUserId = admin.userId;

  let result: { ok: true } | { ok: false; error: string } | { ok: true; package: unknown };

  switch (op) {
    case "update_product": {
      if (!isDeliveryAdProductKey(body.productKey)) {
        return NextResponse.json({ ok: false, error: "invalid_product" }, { status: 400 });
      }
      result = await adminUpdateDeliveryAdProductCommercial(sb, {
        productKey: body.productKey,
        displayName: body.displayName,
        description: body.description,
        enabled: body.enabled,
        acceptingApplications: body.acceptingApplications,
        actorUserId,
        reason,
      });
      break;
    }
    case "update_package": {
      const packageId = String(body.packageId ?? "").trim();
      if (!packageId) {
        return NextResponse.json({ ok: false, error: "missing_package_id" }, { status: 400 });
      }
      result = await adminUpdateDeliveryAdPackagePrice(sb, {
        packageId,
        priceAmountMinor: body.priceAmountMinor,
        enabled: body.enabled,
        durationDays: body.durationDays,
        displayName: body.displayName,
        displayOrder: body.displayOrder,
        expectedUpdatedAt: typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined,
        actorUserId,
        reason,
      });
      break;
    }
    case "create_package": {
      if (!isDeliveryAdProductKey(body.productKey)) {
        return NextResponse.json({ ok: false, error: "invalid_product" }, { status: 400 });
      }
      const inventoryKey = String(body.inventoryKey ?? "").trim();
      if (!isDeliveryAdCommercialPlacementKey(inventoryKey)) {
        return NextResponse.json({ ok: false, error: "invalid_placement" }, { status: 400 });
      }
      result = await adminCreateDeliveryAdPackage(sb, {
        productKind: body.productKey,
        inventoryKey,
        code: String(body.code ?? ""),
        displayName: String(body.displayName ?? ""),
        durationDays: Number(body.durationDays),
        priceAmountMinor: body.priceAmountMinor ?? null,
        enabled: body.enabled === true,
        displayOrder: Number.isInteger(body.displayOrder) ? Number(body.displayOrder) : 100,
        actorUserId,
        reason,
      });
      break;
    }
    case "update_placement": {
      if (!isDeliveryAdProductKey(body.productKey)) {
        return NextResponse.json({ ok: false, error: "invalid_product" }, { status: 400 });
      }
      const inventoryKey = String(body.inventoryKey ?? "").trim();
      if (!isDeliveryAdCommercialPlacementKey(inventoryKey)) {
        return NextResponse.json({ ok: false, error: "invalid_placement" }, { status: 400 });
      }
      result = await adminSetPlacementSellable(sb, {
        productKind: body.productKey,
        inventoryKey,
        sellable: body.sellable === true,
        actorUserId,
        reason,
      });
      break;
    }
    case "update_extension": {
      result = await adminUpdateDeliveryAdExtensionPolicy(sb, {
        extensionEnabled: body.extensionEnabled === true,
        additionalDayPriceMinor: body.additionalDayPriceMinor ?? null,
        minimumExtensionDays: body.minimumExtensionDays,
        maximumExtensionDays: body.maximumExtensionDays,
        expectedUpdatedAt: typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined,
        actorUserId,
        reason,
      });
      break;
    }
    case "update_partner": {
      result = await adminUpdateDeliveryAdPartnerConfig(sb, {
        monthlyFeeMinor: body.monthlyFeeMinor ?? null,
        advertisingDiscountPercent: Number(body.advertisingDiscountPercent ?? 0),
        enabled: body.enabled,
        acceptingNewMembers: body.acceptingNewMembers,
        expectedVersion: Number.isInteger(body.expectedVersion) ? Number(body.expectedVersion) : undefined,
        actorUserId,
        reason,
      });
      break;
    }
    default:
      return NextResponse.json({ ok: false, error: "unknown_op" }, { status: 400 });
  }

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.error === "stale_updated_at" ? 409 : 400 }
    );
  }

  const { op: _op, reason: _reason, ...input } = body as PatchBody & Record<string, unknown>;
  await appendAdminRouteAudit(sb, req, {
    actorId: actorUserId,
    targetType: "delivery_ad_commercial",
    targetId: String(body.packageId ?? body.productKey ?? op),
    action: `delivery_ad_commercial.${op}`,
    before: null,
    after: { input, reason },
  });
  const catalog = await loadDeliveryAdCommercialCatalog(sb);
  return NextResponse.json({ ok: true, catalog });
}
