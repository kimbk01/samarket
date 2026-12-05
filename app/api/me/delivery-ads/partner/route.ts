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
  loadPartnerMembershipWithdrawRefund,
  ownerApplyPartnerMembership,
  isPartnerMembershipPeriodExpired,
  ownerRequestPartnerMembershipCancel,
  ownerWithdrawPartnerMembership,
  resolvePartnerApplyBlockedReason,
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
  // P7 — 가입 버튼 숨김 이유 (POST 와 같은 순서). P8 — 상태 문구는 화면 카탈로그(서버 한국어 고정 문구 없음)
  const applyBlockedReason = resolvePartnerApplyBlockedReason({
    approvalStatus: gate.store.approval_status,
    config,
    open: Boolean(open),
  });
  // ADS-05 — read-time derivation: an ACTIVE row past period_end is shown as expired and does not block re-apply.
  const periodExpired = membership ? isPartnerMembershipPeriodExpired(membership) : false;
  const canWithdraw = membership?.status === "PENDING_REVIEW";
  // D6 — 신청 취소 확인창: 결제(Cash 펀딩) 확보 여부·금액. 가입 대기일 때만 1회 읽는다.
  const withdrawRefund = canWithdraw && membership ? await loadPartnerMembershipWithdrawRefund(sb, membership.id) : null;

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
    /** R-58·P7: 가입 DB 함수와 같은 조건 + 매장 승인 상태 */
    canApply: applyBlockedReason === null,
    applyBlockedReason,
    canRequestCancel: membership?.status === "ACTIVE" && !periodExpired,
    /** P5 — 가입 대기 중 신청 취소(이용료 Cash 환불) */
    canWithdraw,
    /** D6 — 신청 취소 시 돌려줄 이용료 (null = 가입 대기 아님·읽기 실패). fundingSecured false = 돌려줄 이용료 없음 */
    withdrawRefund,
  });
}

/**
 * POST — apply | cancel_request | withdraw
 * Body: { op, storeId, membershipId? }
 * withdraw = 가입 대기 취소 + 환불 (P5) — 구매가 아니라 iOS 구매 차단·광고 제재 차단을 적용하지 않는다.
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

  if (op === "withdraw") {
    const membershipId = String(body.membershipId ?? "").trim();
    if (!membershipId) {
      return NextResponse.json({ ok: false, error: "missing_membership_id" }, { status: 400 });
    }
    const result = await ownerWithdrawPartnerMembership(sb, { storeId, membershipId, actorUserId: userId });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      membership: result.membership,
      refunded: result.refunded,
      amountMinor: result.amountMinor,
    });
  }

  return NextResponse.json({ ok: false, error: "unknown_op" }, { status: 400 });
}
