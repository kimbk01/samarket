import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import {
  adsOutOfScopeResponse,
  eventBannerDomainOf,
  guardPlatformEventScope,
  PLATFORM_EVENT_SCOPE_DISTRIBUTION_REQUIRED,
  platformEventStrictScopeSignal,
  readAdsScopeFromRequest,
} from "@/lib/admin/ads-console/server/ads-scope-guard";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  distributionsToToggles,
  listDistributionsForEvent,
} from "@/lib/platform-promotion-distribution/repository";
import { saveEventDistribution } from "@/lib/platform-promotion-distribution/save-event-distribution";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { internalErrorResponse, serviceErrorResponse } from "@/lib/security/internal-error-response";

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
    return serviceErrorResponse(e instanceof Error ? e.message : "failed", 500, "failed", "[/api/admin/platform-events/[eventId]/distribution GET]");
  }
}

/**
 * PUT — save distribution configuration.
 * Never dispatches Push. Never creates Bell inbox rows by itself
 * beyond draft admin_notification_campaign config.
 */
export async function PUT(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const adminBase = await requireAdminFirst();
  if (!adminBase.ok) return adminBase.response;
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
    /** 범위판(정보 공유) — 이벤트·배너 도메인이 범위가 아니면 403 out_of_scope (5단계 D1) */
    scope?: unknown;
  };
  // 범위판(정보 공유) — 이벤트·배너 도메인이 범위가 아니면 403 out_of_scope (5단계 D1)
  const scopeRead = readAdsScopeFromRequest(req, body as Record<string, unknown>);
  if (!scopeRead.ok) return scopeRead.response;
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 같은 scope 로 아래에서 이벤트·배너 범위를 검사한다
  const gate = await gateAdminActorPermissionInScope(adminBase, "ads", scopeRead.scope);
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const { eventId } = await ctx.params;
  const id = String(eventId ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }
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
    return internalErrorResponse("save_failed", "[/api/admin/platform-events/[eventId]/distribution PUT]", eventErr);
  }
  if (!eventRow?.id) {
    return NextResponse.json({ ok: false, error: "event_not_found" }, { status: 404 });
  }
  const scopeDenied = await guardPlatformEventScope(sb, id, scopeRead.scope);
  if (scopeDenied) return scopeDenied;
  // 배너를 켜서 저장하면 배너 도메인(어댑터와 같은 규칙)도 범위여야 한다
  if (
    scopeRead.scope &&
    onlyChannels.includes("banner") &&
    body.toggles?.banner &&
    eventBannerDomainOf(body.banner) !== scopeRead.scope
  ) {
    return adsOutOfScopeResponse();
  }
  // D7 재감사 2: 게시 중인 이벤트는 범위판 저장 뒤에도 켜진 정보 공유 노출 신호(배너 community · 정보 공유 팝업)가 남아야 한다.
  //   배너를 끄거나 거래 배너로 바꿔 신호가 사라지면 「신호 없는 게시 이벤트 = 모든 화면」이 되므로 저장 전에 막는다.
  if (scopeRead.scope && eventRow.status === "published") {
    const bannerAfter = onlyChannels.includes("banner")
      ? Boolean(body.toggles?.banner) && eventBannerDomainOf(body.banner) === scopeRead.scope
      : undefined;
    const signal = await platformEventStrictScopeSignal(
      sb,
      id,
      scopeRead.scope,
      bannerAfter === undefined ? {} : { bannerAfter }
    );
    if (signal !== true) {
      return NextResponse.json({ ok: false, error: PLATFORM_EVENT_SCOPE_DISTRIBUTION_REQUIRED }, { status: 403 });
    }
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
