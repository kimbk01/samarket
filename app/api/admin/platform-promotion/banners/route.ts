import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  isEventBannerPlacement,
  normalizeEventBannerPresentation,
} from "@/lib/platform-promotion-distribution/banner-presentation";
import { mapPromotionDistributionDbRow } from "@/lib/platform-promotion-distribution/map-row";
import { buildPlatformEventDetailPath } from "@/lib/platform-events/types";
import {
  parsePlatformAdminListPage,
  platformAdminListRange,
} from "@/lib/admin/platform-list/admin-platform-list-page";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — read-only banner distribution inventory for Admin Promotion IA (no writer).
 * R7 서버 페이지: `limit`(20/50/100, 기본 20)·`offset` → `total`(count exact). 호출자는 배너 목록 화면 하나.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const page = parsePlatformAdminListPage(req.nextUrl.searchParams) ?? { limit: 20, offset: 0 };
  const [from, to] = platformAdminListRange(page);
  const { data: distRows, error: distErr, count } = await sb
    .from("platform_promotion_distributions")
    .select(
      "id, content_type, content_id, channel, enabled, status, channel_ref_type, channel_ref_id, config, created_at, updated_at",
      { count: "exact" }
    )
    .eq("channel", "banner")
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (distErr) {
    return internalErrorResponse("load_failed", "[/api/admin/platform-promotion/banners GET]", distErr);
  }

  const mapped = (distRows ?? []).map((row) =>
    mapPromotionDistributionDbRow(row as Parameters<typeof mapPromotionDistributionDbRow>[0])
  );
  const eventIds = [...new Set(mapped.map((r) => r.contentId).filter(Boolean))];

  const titleById = new Map<string, { title: string; startsAt: string | null; endsAt: string | null }>();
  if (eventIds.length > 0) {
    const { data: events, error: evErr } = await sb
      .from("platform_events")
      .select("id, title, starts_at, ends_at")
      .in("id", eventIds);
    if (evErr) {
      return internalErrorResponse("load_failed", "[/api/admin/platform-promotion/banners GET]", evErr);
    }
    for (const ev of events ?? []) {
      titleById.set(String((ev as { id: string }).id), {
        title: String((ev as { title?: string }).title ?? ""),
        startsAt: (ev as { starts_at?: string | null }).starts_at ?? null,
        endsAt: (ev as { ends_at?: string | null }).ends_at ?? null,
      });
    }
  }

  const items = mapped.map((row) => {
    const presentation = normalizeEventBannerPresentation(
      String(row.config.presentation ?? "")
    );
    const placementRaw = String(row.config.placement ?? "").trim().toUpperCase();
    const placement = isEventBannerPlacement(placementRaw) ? placementRaw : "TRADE_HOME";
    const ev = titleById.get(row.contentId);
    return {
      distributionId: row.id,
      eventId: row.contentId,
      eventTitle: ev?.title || row.contentId,
      placement,
      presentation,
      status: row.status,
      enabled: row.enabled,
      startsAt: ev?.startsAt ?? null,
      endsAt: ev?.endsAt ?? null,
      href: buildPlatformEventDetailPath(row.contentId),
      thumbUrl:
        typeof row.config.imageUrl === "string" && row.config.imageUrl.trim()
          ? row.config.imageUrl.trim()
          : null,
      destinationSummary: "event_detail",
    };
  });

  return NextResponse.json({
    ok: true,
    items,
    total: count ?? items.length,
    limit: page.limit,
    offset: page.offset,
  });
}
