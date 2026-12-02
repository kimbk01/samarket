import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminApiActor } from "@/lib/admin/require-admin-permission";
import { permissionKeyAllowed } from "@/lib/admin/admin-user-server";
import { OWNER_EVENT_PROMO_PENDING_STATUSES } from "@/lib/platform-event-owner-requests/admin-review";
import { PLATFORM_EVENT_OWNER_REQUEST_TABLE } from "@/lib/platform-event-owner-requests/map-row";
import { ADMIN_STORE_DISCOVERY_ENDING_SOON_MS } from "@/lib/stores/admin-store-discovery-control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/platform-promotion/todo-counts — 플랫폼 운영 홈 「처리할 일」 숫자 5칸 (플랫폼 감사 v3 §3-0).
 *
 * 모든 숫자는 head-count(`count: "exact", head: true`) — 행을 읽지 않는다. 각 숫자는 그 칸이 여는 목록의 거름과 같은 조건:
 * - ownerRequestsPending : `platform_event_owner_requests.request_status IN (submitted, under_review)`
 *                          → `/admin/platform-event-owner-requests?status=pending`
 * - couponsPending       : `store_coupon_campaigns.lifecycle_state in ('requested','draft')` — 쿠폰 목록 「대기」 거름과 같은 조건 (재감사 2026-12-02)
 *                          → `/admin/store-coupon-control?tab=list&status=pending`
 * - giftApplicationsPending : `gift_certificate_applications.status IN (submitted, under_review)`
 *                          → `/admin/gift-certificates?tab=applications&status=pending`
 * - eventsLive           : `platform_events` 게시 + 기간 안 + 보관 아님 → `/admin/platform-events?status=live`
 * - discoveryEndingSoon  : `store_discovery_campaigns` 노출 중(is_active · 시작함 · 안 끝남) + 3일 안에 끝남
 *                          → `/admin/store-discovery?status=ending_soon`
 *
 * 권한 = 각 목록 조회 API 와 같은 판정: 활성 관리자 전원(이벤트·사장님 신청·쿠폰·기획 프로모션) ·
 * 상품권 = `business` 키(상품권 조회 API `requireAdminPermission("business")`). 볼 수 없는 칸·조회 실패한 칸은 null.
 */
export type PlatformPromotionTodoCounts = {
  ownerRequestsPending: number | null;
  couponsPending: number | null;
  giftApplicationsPending: number | null;
  eventsLive: number | null;
  discoveryEndingSoon: number | null;
};

type HeadCountResult = PromiseLike<{ count: number | null; error: unknown }>;

async function headCount(run: () => HeadCountResult): Promise<number | null> {
  try {
    const { count, error } = await run();
    if (error) return null;
    return typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

function countEventsLive(sb: SupabaseClient, nowIso: string): Promise<number | null> {
  return headCount(() =>
    sb
      .from("platform_events")
      .select("id", { count: "exact", head: true })
      .eq("status", "published")
      .is("archived_at", null)
      .or(`starts_at.is.null,starts_at.lte.${nowIso}`)
      .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
  );
}

export async function GET(): Promise<NextResponse> {
  const base = await requireAdminApiActor();
  if (!base.ok) return base.response;
  const { sb, actor } = base;
  const canGift = actor.isSuperAdmin || permissionKeyAllowed(actor.permissions, "business");
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const soonIso = new Date(nowMs + ADMIN_STORE_DISCOVERY_ENDING_SOON_MS).toISOString();

  const [ownerRequestsPending, couponsPending, giftApplicationsPending, eventsLive, discoveryEndingSoon] =
    await Promise.all([
      headCount(() =>
        sb
          .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
          .select("id", { count: "exact", head: true })
          .in("request_status", [...OWNER_EVENT_PROMO_PENDING_STATUSES])
      ),
      headCount(() =>
        sb
          .from("store_coupon_campaigns")
          .select("id", { count: "exact", head: true })
          .in("lifecycle_state", ["requested", "draft"])
      ),
      canGift
        ? headCount(() =>
            sb
              .from("gift_certificate_applications")
              .select("id", { count: "exact", head: true })
              .in("status", ["submitted", "under_review"])
          )
        : Promise.resolve(null),
      countEventsLive(sb, nowIso),
      headCount(() =>
        sb
          .from("store_discovery_campaigns")
          .select("id", { count: "exact", head: true })
          .eq("is_active", true)
          .lte("start_at", nowIso)
          .gt("end_at", nowIso)
          .lte("end_at", soonIso)
      ),
    ]);

  const counts: PlatformPromotionTodoCounts = {
    ownerRequestsPending,
    couponsPending,
    giftApplicationsPending,
    eventsLive,
    discoveryEndingSoon,
  };
  return NextResponse.json({ ok: true, counts, at: nowIso });
}
