import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUserIdStrict } from "@/lib/auth/api-session";
import { renewFeedAdCampaign } from "@/lib/ads/renew-feed-ad-campaign";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { blockIfAdRestricted } from "@/lib/ads/sanctions/purchase-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/me/feed-ad-campaigns/[id]/renew
 * Unchanged creative/destination renewal — Point spend + end_at extension.
 * D-01: DB 함수 `member_feed_ad_renew_v2` 한 트랜잭션 · body.expectedCost = 화면이 보여 준 가격 (다르면 409 price_changed).
 * 연장 최대 일수(상품 `extend_max_days`) = 같은 DB 함수가 결제와 같은 트랜잭션에서 검사 → 409 renew_max_exceeded (차감 없음 ·
 * 광고 설계 v4 G3 · 20271201180000). 예전 이 라우트의 먼저 읽기 검사는 서로 다른 키 두 요청이 함께 통과해 상한을 넘었다.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthenticatedUserIdStrict();
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  let body: {
    productId?: string;
    idempotencyKey?: string;
    expectedCost?: number;
    expectedDurationDays?: number;
    creativeOrDestinationChanged?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const idem =
    (req.headers.get("idempotency-key") ?? body.idempotencyKey ?? "").trim().slice(0, 128);
  if (!idem) {
    return NextResponse.json({ ok: false, error: "idempotency_required" }, { status: 400 });
  }

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  // 광고 제재 (설계 plan.html v3 §7 · 2026-12-01): 광고 제한 중인 회원은 피드 배너 연장(포인트 차감) 불가 → 403 ad_restricted.
  // 같은 키 재전송(이미 끝난 연장의 결과 돌려주기)보다 뒤 — DB 함수와 같은 기준(`renew:<캠페인>:<키>` 원장 행)으로 먼저 본다.
  const renewRelatedId = `renew:${String(id ?? "").trim().toLowerCase()}:${idem}`.slice(0, 200);
  const { data: replayRow } = await sb
    .from("point_ledger")
    .select("id")
    .eq("user_id", auth.userId)
    .eq("related_type", "feed_ad_request")
    .eq("related_id", renewRelatedId)
    .limit(1)
    .maybeSingle();
  if (!replayRow) {
    const adRestricted = await blockIfAdRestricted(sb, [{ type: "member", id: auth.userId }]);
    if (adRestricted) return adRestricted;
  }

  const result = await renewFeedAdCampaign(sb, {
    userId: auth.userId,
    campaignId: id,
    productId: String(body.productId ?? ""),
    idempotencyKey: idem,
    expectedCost: typeof body.expectedCost === "number" ? body.expectedCost : null,
    expectedDurationDays: typeof body.expectedDurationDays === "number" ? body.expectedDurationDays : null,
    creativeOrDestinationChanged: Boolean(body.creativeOrDestinationChanged),
  });

  if (!result.ok) {
    if (result.error === "price_changed") {
      return NextResponse.json(
        {
          ok: false,
          error: result.error,
          pointCost: result.pointCost ?? null,
          durationDays: result.durationDays ?? null,
        },
        { status: result.httpStatus }
      );
    }
    if (result.error === "renew_max_exceeded") {
      return NextResponse.json(
        { ok: false, error: result.error, maxDays: result.maxDays ?? null, renewedDays: result.renewedDays ?? null },
        { status: result.httpStatus }
      );
    }
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.httpStatus }
    );
  }

  return NextResponse.json({
    ok: true,
    campaignId: result.campaignId,
    endAt: result.endAt,
    pointCost: result.pointCost,
    idempotentReplay: result.idempotentReplay ?? false,
  });
}
