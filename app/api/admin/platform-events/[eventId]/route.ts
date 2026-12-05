import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import {
  guardPlatformEventScope,
  PLATFORM_EVENT_SCOPE_DISTRIBUTION_REQUIRED,
  platformEventHasScopeSignal,
  readAdsScopeFromRequest,
} from "@/lib/admin/ads-console/server/ads-scope-guard";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { mapPlatformEventDbRow, type PlatformEventDbRow } from "@/lib/platform-events/map-row";
import { ADMIN_STALE_UPDATED_AT, readExpectedUpdatedAt } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { serializePlatformEventSections } from "@/lib/platform-events/sections";
import { listDistributionsForEvent } from "@/lib/platform-promotion-distribution/repository";
import { invalidateEventHeroBannersSharedCache } from "@/lib/platform-promotion-distribution/event-hero-banners-shared-cache.server";
import {
  isPlatformEventStatus,
  PLATFORM_EVENT_DEFAULT_TIMEZONE,
} from "@/lib/platform-events/types";
import {
  isPlatformEventLifecycleAction,
  parsePlatformEventBoardFields,
  platformEventLifecyclePatch,
  validatePlatformEventCtaDestination,
  validatePlatformEventSchedule,
  validatePlatformEventSectionCtas,
} from "@/lib/platform-events/admin-validation";
import {
  selectPlatformEventsWithBoardFallback,
  writePlatformEventWithBoardFallback,
} from "@/lib/platform-events/board-columns-fallback";
import { internalErrorResponse, serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ eventId: string }> };

/** GET /api/admin/platform-events/[eventId] */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const { eventId } = await ctx.params;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  const { data, error, boardColumns } = await selectPlatformEventsWithBoardFallback((select) =>
    sb.from("platform_events").select(select).eq("id", eventId).maybeSingle()
  );
  if (error) {
    return internalErrorResponse("load_failed", "[/api/admin/platform-events/[eventId] GET]", error);
  }
  if (!data) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({
    ok: true,
    event: mapPlatformEventDbRow(data as PlatformEventDbRow),
    boardColumnsApplied: boardColumns,
  });
}

/**
 * PATCH /api/admin/platform-events/[eventId]
 * Field edits + optional `action: "publish" | "unpublish" | "archive"` (editor confirms first).
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const adminBase = await requireAdminFirst();
  if (!adminBase.ok) return adminBase.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // 범위판(정보 공유 › 이벤트) — 목록 범위판과 같은 판정으로 범위 밖·판정 실패면 403 (5단계 D1)
  const scopeRead = readAdsScopeFromRequest(req, body);
  if (!scopeRead.ok) return scopeRead.response;
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 같은 scope 로 바로 아래 이벤트 범위를 검사한다
  const gate = await gateAdminActorPermissionInScope(adminBase, "ads", scopeRead.scope);
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const { eventId } = await ctx.params;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  const scopeDenied = await guardPlatformEventScope(sb, String(eventId ?? "").trim(), scopeRead.scope);
  if (scopeDenied) return scopeDenied;
  const patch: Record<string, unknown> = {
    updated_by: admin.userId,
    updated_at: new Date().toISOString(),
  };

  if (body.title != null) {
    const title = String(body.title).trim().slice(0, 200);
    if (!title) {
      return NextResponse.json({ ok: false, error: "title_required" }, { status: 400 });
    }
    patch.title = title;
  }
  if (body.subtitle !== undefined) {
    patch.subtitle = String(body.subtitle ?? "").trim() || null;
  }
  if (body.heroImageUrl !== undefined || body.hero_image_url !== undefined) {
    patch.hero_image_url =
      String(body.heroImageUrl ?? body.hero_image_url ?? "").trim() || null;
  }
  if (body.heroImagePath !== undefined || body.hero_image_path !== undefined) {
    patch.hero_image_path =
      String(body.heroImagePath ?? body.hero_image_path ?? "").trim() || null;
  }
  if (body.sections !== undefined) {
    patch.sections = serializePlatformEventSections(body.sections as never);
  }
  if (body.terms !== undefined) {
    patch.terms = String(body.terms ?? "").trim() || null;
  }
  if (body.sections !== undefined) {
    const sectionCheck = validatePlatformEventSectionCtas(body.sections);
    if (!sectionCheck.ok) {
      return NextResponse.json({ ok: false, error: sectionCheck.error }, { status: 400 });
    }
  }
  if (body.startsAt !== undefined || body.starts_at !== undefined) {
    patch.starts_at = body.startsAt ?? body.starts_at ?? null;
  }
  if (body.endsAt !== undefined || body.ends_at !== undefined) {
    patch.ends_at = body.endsAt ?? body.ends_at ?? null;
  }
  if (body.timezone !== undefined) {
    patch.timezone =
      String(body.timezone ?? "").trim() || PLATFORM_EVENT_DEFAULT_TIMEZONE;
  }

  const ctaType =
    body.ctaType !== undefined || body.cta_type !== undefined
      ? String(body.ctaType ?? body.cta_type ?? "").trim() || null
      : undefined;
  const ctaTarget =
    body.ctaTarget !== undefined || body.cta_target !== undefined
      ? String(body.ctaTarget ?? body.cta_target ?? "").trim()
      : undefined;
  const ctaExternalUrl =
    body.ctaExternalUrl !== undefined || body.cta_external_url !== undefined
      ? String(body.ctaExternalUrl ?? body.cta_external_url ?? "").trim() || null
      : undefined;
  const ctaLabel =
    body.ctaLabel !== undefined || body.cta_label !== undefined
      ? String(body.ctaLabel ?? body.cta_label ?? "").trim() || null
      : undefined;

  if (ctaType !== undefined) {
    if (ctaType) {
      const v = validatePlatformEventCtaDestination({
        ctaType,
        ctaTarget: ctaTarget ?? "",
        externalUrl: ctaExternalUrl ?? null,
      });
      if (!v.ok) {
        return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
      }
    }
    patch.cta_type = ctaType;
  }
  if (ctaTarget !== undefined) patch.cta_target = ctaTarget;
  if (ctaExternalUrl !== undefined) patch.cta_external_url = ctaExternalUrl;
  if (ctaLabel !== undefined) patch.cta_label = ctaLabel;

  /**
   * 어드민 감사 5단계 PR2 (2026-12-03) — 상태 변경은 lifecycle action(publish·unpublish·archive)으로만.
   * `status` 는 「지금 상태가 이 값일 때만 저장」 조건으로만 쓴다(같으면 published_at·archived_at 그대로).
   * 다르면 400 — 일반 저장이 남이 보관·중지한 이벤트를 사유 없이 다시 게시하던 결함(published_at=now·archived_at=null).
   */
  let requireStatus: string | null = null;
  if (body.status !== undefined && body.action === undefined) {
    const statusRaw = String(body.status).trim().toLowerCase();
    if (!isPlatformEventStatus(statusRaw)) {
      return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
    }
    requireStatus = statusRaw;
  }
  /** PR2 — 화면이 불러온 시점의 updated_at. 보내면 그 값일 때만 저장(다르면 409 stale_updated_at). */
  const expectedUpdatedAt = readExpectedUpdatedAt(body.expectedUpdatedAt);

  if (body.action !== undefined) {
    if (!isPlatformEventLifecycleAction(body.action)) {
      return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
    }
    Object.assign(patch, platformEventLifecyclePatch(body.action, new Date().toISOString()));
  }
  // R2 — 게시(노출 시작, L2)는 처리 사유 필수. 게시 중지·보관(L1)은 선택. 감사 after.reason 에 남긴다.
  const adminReason = parseAdminReason(body.reason);
  if (body.action === "publish" && !adminReason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }
  // 정보 공유 5단계 D7: `community` 키로 게시(노출 시작)하려면 그 범위 노출 설정(배너 도메인·범위 팝업)이 먼저 저장돼 있어야 한다.
  // 신호 없는 이벤트는 「전체 노출」이라 범위판 목록에는 보이지만, 게시하면 모든 화면에 뜨기 때문이다.
  if (
    gate.via === "community_scope" &&
    scopeRead.scope &&
    body.action === "publish" &&
    !(await platformEventHasScopeSignal(sb, String(eventId ?? "").trim(), scopeRead.scope))
  ) {
    return NextResponse.json({ ok: false, error: PLATFORM_EVENT_SCOPE_DISTRIBUTION_REQUIRED }, { status: 403 });
  }

  const board = parsePlatformEventBoardFields(body);
  if (!board.ok) {
    return NextResponse.json({ ok: false, error: board.error }, { status: 400 });
  }
  Object.assign(patch, board.patch);

  if (patch.starts_at !== undefined || patch.ends_at !== undefined) {
    // Validate the resulting window (DB CHECK starts_at < ends_at).
    const { data: cur } = await sb
      .from("platform_events")
      .select("starts_at, ends_at")
      .eq("id", eventId)
      .maybeSingle();
    const schedule = validatePlatformEventSchedule(
      patch.starts_at !== undefined ? patch.starts_at : cur?.starts_at,
      patch.ends_at !== undefined ? patch.ends_at : cur?.ends_at
    );
    if (!schedule.ok) {
      return NextResponse.json({ ok: false, error: schedule.error }, { status: 400 });
    }
  }

  const { data, error, boardColumns } = await writePlatformEventWithBoardFallback(patch, (payload, select) => {
    let q = sb.from("platform_events").update(payload).eq("id", eventId);
    if (requireStatus) q = q.eq("status", requireStatus);
    if (expectedUpdatedAt) q = q.eq("updated_at", expectedUpdatedAt);
    return q.select(select).maybeSingle();
  });
  if (error) {
    return internalErrorResponse("save_failed", "[/api/admin/platform-events/[eventId] PATCH]", error);
  }
  // 이벤트 상태·기간·제목은 히어로 배너에 그대로 쓰인다 — 저장되면 배너 공유 기억을 지운다(0행이어도 해 없음)
  if (data) invalidateEventHeroBannersSharedCache();
  if (!data) {
    // 0행 — 없음(404) / 상태가 다름(400, action 으로) / 다른 관리자가 먼저 저장(409). 실패 때만 1회 다시 읽는다.
    const { data: cur } = await sb
      .from("platform_events")
      .select("id, status, updated_at")
      .eq("id", eventId)
      .maybeSingle();
    const row = cur as { status?: string | null; updated_at?: string | null } | null;
    if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    if (requireStatus && row.status !== requireStatus) {
      return NextResponse.json({ ok: false, error: "event_status_change_requires_action" }, { status: 400 });
    }
    return NextResponse.json({ ok: false, error: ADMIN_STALE_UPDATED_AT }, { status: 409 });
  }
  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "platform_event",
    targetId: eventId,
    action: "platform_event.update",
    after: {
      fields: Object.keys(patch).filter((k) => k !== "updated_by" && k !== "updated_at"),
      status: patch.status ?? null,
      lifecycleAction: typeof body.action === "string" ? body.action : null,
      reason: adminReason,
    },
  });
  return NextResponse.json({
    ok: true,
    event: mapPlatformEventDbRow(data as PlatformEventDbRow),
    boardColumnsApplied: boardColumns,
  });
}

/**
 * DELETE /api/admin/platform-events/[eventId] — 초안만 삭제 (플랫폼 감사 v3 §3-1 · Owner 「권장안대로 진행」 2026-12-02).
 * - 쓰기 키 = ads (PATCH 와 같음) · 처리 사유 필수(확인창 사유) · 감사 기록.
 * - 초안 아닌 글·한 번이라도 게시된 글(`published_at`)은 409 — 보관으로 처리한다.
 * - 사장님 신청에서 만든 초안(`source_owner_request_id`)은 409 — 신청 기록과 연결돼 있어 보관만 한다.
 * - 노출 채널 캠페인이 연결된 초안은 409 — 연결 캠페인이 주인 없이 남지 않게 먼저 끈다.
 *   (노출 설정 행·방문 기록은 이벤트 삭제와 함께 DB 가 지운다 — ON DELETE CASCADE)
 */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const adminBase = await requireAdminFirst();
  if (!adminBase.ok) return adminBase.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const scopeRead = readAdsScopeFromRequest(req, body);
  if (!scopeRead.ok) return scopeRead.response;
  // 정보 공유 5단계 D7: 범위판이면 `community` 키도 인정 — 같은 scope 로 아래 이벤트 범위를 검사한다
  const gate = await gateAdminActorPermissionInScope(adminBase, "ads", scopeRead.scope);
  if (!gate.ok) return gate.response;
  const { eventId } = await ctx.params;
  const id = String(eventId ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  const scopeDenied = await guardPlatformEventScope(sb, id, scopeRead.scope);
  if (scopeDenied) return scopeDenied;
  const adminReason = parseAdminReason(body.reason);
  if (!adminReason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }
  const { data: row, error: readErr } = await sb
    .from("platform_events")
    .select("id, title, status, published_at, source_owner_request_id")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return internalErrorResponse("save_failed", "[/api/admin/platform-events/[eventId] DELETE]", readErr);
  if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const ev = row as {
    id: string;
    title: string | null;
    status: string | null;
    published_at: string | null;
    source_owner_request_id: string | null;
  };
  if (ev.status !== "draft" || ev.published_at) {
    return NextResponse.json({ ok: false, error: "event_delete_draft_only" }, { status: 409 });
  }
  // 재감사 보완 (2026-12-02): 사장님 신청에서 만든 초안은 신청 기록과 연결돼 있어 지우지 않는다 (보관만)
  if (ev.source_owner_request_id) {
    return NextResponse.json({ ok: false, error: "event_delete_owner_request_draft" }, { status: 409 });
  }
  let distRows: Awaited<ReturnType<typeof listDistributionsForEvent>>;
  try {
    distRows = await listDistributionsForEvent(sb, id);
  } catch (e) {
    return serviceErrorResponse(e instanceof Error ? e.message : "distribution_read_failed", 500, "distribution_read_failed", "[/api/admin/platform-events/[eventId] DELETE]");
  }
  if (distRows.some((r) => Boolean(r.channelRefId))) {
    return NextResponse.json({ ok: false, error: "event_delete_has_linked_channels" }, { status: 409 });
  }
  const { error: delErr } = await sb.from("platform_events").delete().eq("id", id).eq("status", "draft");
  if (delErr) return internalErrorResponse("save_failed", "[/api/admin/platform-events/[eventId] DELETE]", delErr);
  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "platform_event",
    targetId: id,
    action: "platform_event.delete",
    before: { title: ev.title, status: ev.status },
    after: { reason: adminReason },
  });
  return NextResponse.json({ ok: true, deletedId: id });
}
