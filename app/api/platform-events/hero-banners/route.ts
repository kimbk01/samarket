import { NextRequest, NextResponse } from "next/server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { eventHeroBannersValidUntil } from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";
import { loadActiveEventHeroBannersShared } from "@/lib/platform-promotion-distribution/event-hero-banners-shared-cache.server";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/platform-events/hero-banners?placement=TRADE_HOME */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: true, items: [] as const, reason: "service_unavailable" });
  }
  const placementRaw = new URL(req.url).searchParams.get("placement") ?? "TRADE_HOME";
  const placement =
    placementRaw.toUpperCase() === "COMMUNITY_HOME" ? "COMMUNITY_HOME" : "TRADE_HOME";
  try {
    // 서버 공유 기억(저장 시 지움·이벤트 시작/종료 시각 반영 · 2026-12-05 재감사 D8)
    const items = (await loadActiveEventHeroBannersShared()).byPlacement[placement];
    return NextResponse.json({
      ok: true,
      items,
      // 광고 감사 2026-12-01: 열린 화면이 이 시각에 다시 받아 끝난 이벤트 배너를 걷는다
      validUntil: eventHeroBannersValidUntil(items),
      presentation: "HERO_BANNER",
      paidSideEffect: 0,
    });
  } catch (e) {
    return internalErrorResponse("load_failed", "[platform-events/hero-banners]", e);
  }
}
