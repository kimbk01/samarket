import { NextRequest, NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { validateActiveSession } from "@/lib/auth/server-guards";
import { submitPlatformPopupOwnerRequest } from "@/lib/platform-popup/owner-request-writer";
import { assertOwnerPlatformPopupNewSalesAllowed } from "@/lib/platform-popup/owner-popup-new-sales-gate";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { blockIosAppDigitalPurchase } from "@/lib/apple-iap/ios-digital-purchase-gate.server";
import { blockIfAdRestricted } from "@/lib/ads/sanctions/purchase-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/me/platform-popup-requests/[requestId]/submit { idempotencyKey } */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ requestId: string }> }
): Promise<NextResponse> {
  const userId = await getRouteUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const session = await validateActiveSession(userId);
  if (!session.ok) return session.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const salesGate = assertOwnerPlatformPopupNewSalesAllowed();
  if (!salesGate.ok) {
    return NextResponse.json(
      { ok: false, error: salesGate.error },
      { status: 403 }
    );
  }
  const iosBlocked = blockIosAppDigitalPurchase(req);
  if (iosBlocked) return iosBlocked;

  const { requestId } = await ctx.params;
  // 광고 제재 (설계 plan.html v3 §7 · 2026-12-01): 사장님 회원 또는 신청 매장이 광고 제한 중이면 제출 불가
  const { data: popupReq } = await sb
    .from("platform_popup_owner_requests")
    .select("store_id")
    .eq("id", String(requestId ?? "").trim())
    .maybeSingle();
  const adRestricted = await blockIfAdRestricted(sb, [
    { type: "member", id: userId },
    { type: "store", id: (popupReq as { store_id?: string | null } | null)?.store_id ?? null },
  ]);
  if (adRestricted) return adRestricted;

  const body = (await req.json().catch(() => ({}))) as { idempotencyKey?: string };
  const idempotencyKey = String(body.idempotencyKey ?? "").trim();

  const result = await submitPlatformPopupOwnerRequest(sb, {
    requestId,
    ownerUserId: userId,
    idempotencyKey,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: result.error,
        detail: result.detail,
        insufficient: result.insufficient,
      },
      { status: result.httpStatus ?? 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    item: result.row,
    idempotent: result.idempotent === true,
  });
}
