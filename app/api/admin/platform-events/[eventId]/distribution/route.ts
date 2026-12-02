import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  distributionsToToggles,
  listDistributionsForEvent,
} from "@/lib/platform-promotion-distribution/repository";
import { saveEventDistribution } from "@/lib/platform-promotion-distribution/save-event-distribution";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ eventId: string }> };

/** GET — orchestration state only (Admin). Runtime apps do not read this. */
export async function GET(_req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const { eventId } = await ctx.params;
  const id = String(eventId ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  try {
    const rows = await listDistributionsForEvent(sb, id);
    return NextResponse.json({
      ok: true,
      toggles: distributionsToToggles(rows),
      rows,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "failed" },
      { status: 500 }
    );
  }
}

/**
 * PUT — save distribution configuration.
 * Never dispatches Push. Never creates Bell inbox rows by itself
 * beyond draft admin_notification_campaign config.
 */
export async function PUT(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const { eventId } = await ctx.params;
  const id = String(eventId ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    eventTitle?: string;
    toggles?: {
      popup?: boolean;
      banner?: boolean;
      push?: boolean;
      bell?: boolean;
    };
    popup?: Record<string, unknown>;
    banner?: Record<string, unknown>;
    push?: Record<string, unknown>;
    bell?: Record<string, unknown>;
    /** 감사 AD-09: 이 채널만 저장 (배너 목록 「중지」) */
    onlyChannels?: unknown;
  };
  const CHANNELS = ["popup", "banner", "push", "bell"] as const;
  // 플랫폼 감사 v3 §3-1 (Owner 「권장안대로 진행」 2026-12-02): 팝업(`platform_popup_campaigns`)은 광고·배너 › 팝업 한 곳에서만 쓴다.
  // 이 API 는 팝업 채널을 더 이상 만들거나 바꾸지 않는다 — 요청에 popup 이 있어도 건너뛴다.
  const requested = Array.isArray(body.onlyChannels)
    ? CHANNELS.filter((c) => (body.onlyChannels as unknown[]).includes(c))
    : CHANNELS;
  const onlyChannels = requested.filter((c) => c !== "popup");
  if (onlyChannels.length === 0) {
    return NextResponse.json({ ok: false, error: "popup_managed_in_ads_console" }, { status: 400 });
  }

  const { data: eventRow, error: eventErr } = await sb
    .from("platform_events")
    .select("id, title, status, starts_at, ends_at")
    .eq("id", id)
    .maybeSingle();
  if (eventErr) {
    return NextResponse.json({ ok: false, error: eventErr.message }, { status: 500 });
  }
  if (!eventRow?.id) {
    return NextResponse.json({ ok: false, error: "event_not_found" }, { status: 404 });
  }

  const result = await saveEventDistribution(sb, {
    eventId: id,
    eventTitle: String(body.eventTitle ?? eventRow.title ?? "Event"),
    adminUserId: admin.userId,
    toggles: {
      popup: Boolean(body.toggles?.popup),
      banner: Boolean(body.toggles?.banner),
      push: Boolean(body.toggles?.push),
      bell: Boolean(body.toggles?.bell),
    },
    popup: body.popup as never,
    banner: body.banner as never,
    push: body.push as never,
    bell: body.bell as never,
    onlyChannels,
    eventPublication: {
      status: String((eventRow as { status?: string }).status ?? ""),
      startsAt: (eventRow as { starts_at?: string | null }).starts_at ?? null,
      endsAt: (eventRow as { ends_at?: string | null }).ends_at ?? null,
    },
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: result.error ?? "partial_channel_failure",
        channels: result.channels,
        rows: result.rows,
        pushDispatchCount: result.pushDispatchCount,
        bellRecordCount: result.bellRecordCount,
      },
      { status: 400 }
    );
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "platform_event_distribution",
    targetId: id,
    action: "platform_event_distribution.update",
    after: {
      channels: onlyChannels,
      toggles: {
        banner: Boolean(body.toggles?.banner),
        push: Boolean(body.toggles?.push),
        bell: Boolean(body.toggles?.bell),
      },
    },
  });

  return NextResponse.json({
    ok: true,
    toggles: distributionsToToggles(result.rows),
    rows: result.rows,
    channels: result.channels,
    pushDispatchCount: result.pushDispatchCount,
    bellRecordCount: result.bellRecordCount,
  });
}
