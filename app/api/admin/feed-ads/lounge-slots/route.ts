import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadLoungeSlots } from "@/lib/ads/feed-ad-lounge-slots";
import { loadFeedAdPoolCapacitySettings } from "@/lib/ads/feed-ad-pool-capacity-server";
import { isFeedAdCommunityTopicTargetAllowed, normalizeFeedAdTopicSlug } from "@/lib/ads/feed-ad-placement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/feed-ads/lounge-slots — 어드민 「라운지 배너 자리」 (설계 slot-contract-design.html §4)
 * PATCH { placement: "COMMUNITY_HOME" | "COMMUNITY_TOPIC", target?: string, capacity: number | null }
 *   — 상한 저장 (target 있는 주제 상한을 null 로 보내면 주제 기본값으로 되돌림). 순서는 저장하지 않는다(무작위).
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  // 재감사 5: 상한만 필요한 화면(광고 등록·광고 원장 지도)은 설정 표 1번만 읽는다
  if (req.nextUrl.searchParams.get("capacityOnly") === "1") {
    const settings = await loadFeedAdPoolCapacitySettings(sb);
    return NextResponse.json({ ok: true, settings });
  }
  try {
    const model = await loadLoungeSlots(sb);
    return NextResponse.json({ ok: true, ...model });
  } catch (e) {
    console.warn("[admin/feed-ads/lounge-slots GET] failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as {
    placement?: string;
    target?: string;
    capacity?: number | null;
  };
  const placement = String(body.placement ?? "").toUpperCase();
  if (placement !== "COMMUNITY_HOME" && placement !== "COMMUNITY_TOPIC") {
    return NextResponse.json({ ok: false, error: "invalid_placement" }, { status: 400 });
  }
  const target = placement === "COMMUNITY_TOPIC" ? normalizeFeedAdTopicSlug(String(body.target ?? "")) : "";
  if (target && !isFeedAdCommunityTopicTargetAllowed(target)) {
    return NextResponse.json({ ok: false, error: "topic_not_targetable" }, { status: 400 });
  }
  const { data: before } = await sb
    .from("feed_ad_pool_capacity_settings")
    .select("capacity")
    .eq("placement", placement)
    .eq("target", target)
    .maybeSingle();

  if (body.capacity == null) {
    // 주제별 상한 지우기 = 주제 기본값으로 (위치 기본값 행은 지우지 않는다)
    if (!target) return NextResponse.json({ ok: false, error: "invalid_capacity" }, { status: 400 });
    const { error } = await sb.from("feed_ad_pool_capacity_settings").delete().eq("placement", placement).eq("target", target);
    if (error) return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
  } else {
    const capacity = Math.floor(Number(body.capacity));
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > 30) {
      return NextResponse.json({ ok: false, error: "invalid_capacity" }, { status: 400 });
    }
    const { error } = await sb.from("feed_ad_pool_capacity_settings").upsert(
      { placement, target, capacity, updated_at: new Date().toISOString(), updated_by: gate.actor.userId },
      { onConflict: "placement,target" }
    );
    if (error) {
      console.warn("[admin/feed-ads/lounge-slots PATCH] save failed", error.message);
      return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
    }
  }
  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "feed_ad_pool_capacity",
    targetId: `${placement}:${target}`,
    action: "feed_ad_pool_capacity.update",
    before: before ? { capacity: (before as { capacity?: number }).capacity ?? null } : null,
    after: { capacity: body.capacity == null ? null : Math.floor(Number(body.capacity)) },
  });
  const model = await loadLoungeSlots(sb);
  return NextResponse.json({ ok: true, ...model });
}
