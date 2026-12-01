import { NextRequest, NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { validateActiveSession } from "@/lib/auth/server-guards";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { getStoreIfOwner, ownerStoreOperationalWriteBlock } from "@/lib/stores/owner-product-gate";
import { formatDeliveryAdPhpMinor } from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import { DELIVERY_AD_PARTNER_PAYMENT } from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import {
  loadDeliveryAdPartnerConfig,
  loadLatestPartnerMembershipForStore,
  loadOpenPartnerMembershipForStore,
  ownerApplyPartnerMembership,
  isPartnerMembershipPeriodExpired,
  ownerRequestPartnerMembershipCancel,
  partnerMembershipEffectiveStatusLabel,
} from "@/lib/stores/advertising/delivery-ad-partner-membership-writer";
import { blockIosAppDigitalPurchase } from "@/lib/apple-iap/ios-digital-purchase-gate.server";
import { blockIfAdRestricted } from "@/lib/ads/sanctions/purchase-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * R4 — Owner Partner membership status.
 * GET ?storeId=
 */
export async function GET(req: NextRequest) {
  const userId = await getRouteUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const session = await validateActiveSession(userId);
  if (!session.ok) return session.response;

  const storeId = String(req.nextUrl.searchParams.get("storeId") ?? "").trim();
  if (!storeId) {
    return NextResponse.json({ ok: false, error: "invalid_params" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const gate = await getStoreIfOwner(sb, userId, storeId);
  if (!gate.ok) {
    return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });
  }

  const [config, open, latest] = await Promise.all([
    loadDeliveryAdPartnerConfig(sb),
    loadOpenPartnerMembershipForStore(sb, storeId),
    loadLatestPartnerMembershipForStore(sb, storeId),
  ]);

  const membership = open ?? latest;
  const lang = "ko" as const;
  // ADS-05 — read-time derivation: an ACTIVE row past period_end is shown as expired and does not block re-apply.
  const periodExpired = membership ? isPartnerMembershipPeriodExpired(membership) : false;

  return NextResponse.json({
    ok: true,
    payment: DELIVERY_AD_PARTNER_PAYMENT,
    config: config
      ? {
          enabled: config.enabled,
          acceptingNewMembers: config.acceptingNewMembers,
          monthlyFeeMinor: config.monthlyFeeMinor,
          monthlyFeeLabel:
            config.monthlyFeeMinor == null
              ? null
              : formatDeliveryAdPhpMinor(config.monthlyFeeMinor),
          advertisingDiscountPercent: config.advertisingDiscountPercent,
          currency: config.currency,
          version: config.version,
        }
      : null,
    membership: membership
      ? {
          id: membership.id,
          status: membership.status,
          statusLabel: partnerMembershipEffectiveStatusLabel(membership, lang),
          periodExpired,
          periodStart: membership.periodStart,
          periodEnd: membership.periodEnd,
          feeSnapshotMinor: membership.feeSnapshotMinor,
          feeSnapshotLabel:
            membership.feeSnapshotMinor == null
              ? null
              : formatDeliveryAdPhpMinor(membership.feeSnapshotMinor),
          advertisingDiscountPercentSnapshot:
            membership.advertisingDiscountPercentSnapshot,
          cancelRequestedAt: membership.cancelRequestedAt,
        }
      : null,
    canApply:
      Boolean(config?.enabled) &&
      Boolean(config?.acceptingNewMembers) &&
      config?.monthlyFeeMinor != null &&
      /** R-58: 가입 DB 함수와 같은 조건(회비 0 이하 = fee_not_configured) */
      config.monthlyFeeMinor > 0 &&
      !open,
    canRequestCancel: membership?.status === "ACTIVE" && !periodExpired,
  });
}

/**
 * POST — apply | cancel_request
 * Body: { op, storeId, membershipId? }
 */
export async function POST(req: NextRequest) {
  const userId = await getRouteUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const session = await validateActiveSession(userId);
  if (!session.ok) return session.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  let body: { op?: string; storeId?: string; membershipId?: string; requestId?: string; expectedFeeMinor?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const storeId = String(body.storeId ?? "").trim();
  const op = String(body.op ?? "").trim();
  if (!storeId || !op) {
    return NextResponse.json({ ok: false, error: "invalid_params" }, { status: 400 });
  }

  const gate = await getStoreIfOwner(sb, userId, storeId);
  if (!gate.ok) {
    return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });
  }

  if (op === "apply") {
    const block = ownerStoreOperationalWriteBlock(gate.store.approval_status);
    if (block) return NextResponse.json({ ok: false, error: block.error }, { status: block.status });
    const iosBlocked = blockIosAppDigitalPurchase(req);
    if (iosBlocked) return iosBlocked;
    // 광고 제재 (설계 plan.html v3 §7 · 2026-12-01): 매장 또는 사장님 회원이 광고 제한 중이면 Partner 월정액 가입(Cash 차감) 불가
    const adRestricted = await blockIfAdRestricted(sb, [
      { type: "store", id: storeId },
      { type: "member", id: userId },
    ]);
    if (adRestricted) return adRestricted;
    const result = await ownerApplyPartnerMembership(sb, {
      storeId,
      actorUserId: userId,
      requestId: typeof body.requestId === "string" ? body.requestId : null,
      /** C-DB SA-09: 화면에 보인 회비 — 바뀌었으면 차감 없이 409 */
      expectedFeeMinor: typeof body.expectedFeeMinor === "number" ? body.expectedFeeMinor : null,
    });
    if (!result.ok) {
      if (result.error === "INSUFFICIENT_BUSINESS_CASH") {
        return NextResponse.json(
          {
            ok: false,
            error: result.error,
            insufficient: result.insufficient ?? null,
          },
          { status: 402 }
        );
      }
      return NextResponse.json(
        { ok: false, error: result.error },
        { status: result.error === "price_changed" ? 409 : 400 }
      );
    }
    return NextResponse.json({
      ok: true,
      membership: result.membership,
      payment: result.payment,
      amountMinor: result.amountMinor,
    });
  }

  if (op === "cancel_request") {
    const membershipId = String(body.membershipId ?? "").trim();
    if (!membershipId) {
      return NextResponse.json({ ok: false, error: "missing_membership_id" }, { status: 400 });
    }
    const result = await ownerRequestPartnerMembershipCancel(sb, {
      storeId,
      membershipId,
      actorUserId: userId,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, membership: result.membership });
  }

  return NextResponse.json({ ok: false, error: "unknown_op" }, { status: 400 });
}
