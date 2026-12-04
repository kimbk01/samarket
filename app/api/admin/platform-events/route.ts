import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import { readAdsScopeFromRequest } from "@/lib/admin/ads-console/server/ads-scope-guard";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { mapPlatformEventDbRow, type PlatformEventDbRow } from "@/lib/platform-events/map-row";
import { serializePlatformEventSections } from "@/lib/platform-events/sections";
import {
  isPlatformEventStatus,
  PLATFORM_EVENT_DEFAULT_TIMEZONE,
  PLATFORM_EVENTS_SELECT_WITH_BOARD,
} from "@/lib/platform-events/types";
import { normalizeAdminListSearch } from "@/lib/admin/list-query/admin-list-query";
import { escapeAdminIlike } from "@/lib/admin/pagination/parse-admin-list-page";
import {
  parsePlatformEventBoardFields,
  validatePlatformEventCtaDestination,
  validatePlatformEventSchedule,
  validatePlatformEventSectionCtas,
} from "@/lib/platform-events/admin-validation";
import {
  selectPlatformEventsWithBoardFallback,
  writePlatformEventWithBoardFallback,
} from "@/lib/platform-events/board-columns-fallback";
import {
  channelSummaryFromDistributionRowsPreferringPresentation,
  listDistributionsForEvents,
} from "@/lib/platform-promotion-distribution/repository";
import {
  parsePlatformAdminListPage,
  platformAdminListRange,
} from "@/lib/admin/platform-list/admin-platform-list-page";
import {
  ADMIN_DOMAIN_SCOPE_QUERY_KEY,
  normalizeAdminDomainScope,
} from "@/lib/admin/list-query/admin-domain-scope";
import { loadPlatformEventIdsForDomainScope } from "@/lib/platform-events/admin-event-domain-scope";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

/**
 * 목록 상태 거름 (플랫폼 감사 v3 §3-1) — 저장 상태(draft|published|unpublished) + 기간 + 보관(archived_at) 으로 판정.
 * - draft = 초안 · live = 노출 중(게시 + 기간 안) · scheduled = 예약(게시 + 시작 전) · ended = 종료(게시 + 기간 끝)
 * - paused = 일시중지(노출 중지 `unpublished`, 보관 아님) — 재감사 보완 (2026-12-02): 「종료」와 나눈다
 * - archived = 보관 · 「전체」(빈 값) = 보관 제외 (보관된 글이 목록에 섞여 쌓이지 않게)
 */
const EVENT_LIST_STATUSES = ["draft", "live", "scheduled", "paused", "ended", "archived"] as const;
type EventListStatus = (typeof EVENT_LIST_STATUSES)[number] | "";

function normalizeEventListStatus(raw: string | null): EventListStatus {
  const v = String(raw ?? "").trim().toLowerCase();
  return (EVENT_LIST_STATUSES as readonly string[]).includes(v) ? (v as EventListStatus) : "";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST 필터 체인 (select 문자열에 따라 타입이 바뀜)
function applyEventListStatusFilter<Q extends { eq: any; is: any; not: any; or: any; gt: any; lt: any }>(
  base: Q,
  status: EventListStatus,
  nowIso: string,
  withBoard: boolean
): Q {
  // 보관 열이 없는 옛 스키마(board 열 이전)에서는 보관 거름을 건너뛴다
  const notArchived = (b: Q): Q => (withBoard ? (b.is("archived_at", null) as Q) : b);
  switch (status) {
    case "archived":
      return withBoard ? (base.not("archived_at", "is", null) as Q) : (base.eq("id", NO_EVENT_ID) as Q);
    case "draft":
      return notArchived(base.eq("status", "draft") as Q);
    case "scheduled":
      return notArchived(base.eq("status", "published").gt("starts_at", nowIso) as Q);
    case "live":
      return notArchived(
        base
          .eq("status", "published")
          .or(`starts_at.is.null,starts_at.lte.${nowIso}`)
          .or(`ends_at.is.null,ends_at.gt.${nowIso}`) as Q
      );
    case "paused":
      return notArchived(base.eq("status", "unpublished") as Q);
    case "ended":
      return notArchived(base.eq("status", "published").lt("ends_at", nowIso) as Q);
    default:
      return notArchived(base);
  }
}

/** 도메인에 해당 이벤트가 없을 때 빈 결과를 내는 자리값 (`in` 빈 배열 금지). */
const NO_EVENT_ID = "00000000-0000-0000-0000-000000000000";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/platform-events — list
 * - `limit`(20/50/100)·`offset` 이 있으면 서버 페이지 + `total`(count exact) — 이벤트 목록 화면.
 *   이때 `q`(제목 검색)·`status`(draft|live|scheduled|paused|ended|archived)·`domain`(서비스) 를 서버에서 거른다.
 * - 없으면 기존 응답(최근 수정 200건) — 알림 캠페인 화면의 이벤트 제목 맵 호출자 호환.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  const page = parsePlatformAdminListPage(req.nextUrl.searchParams);
  const domain = normalizeAdminDomainScope(req.nextUrl.searchParams.get(ADMIN_DOMAIN_SCOPE_QUERY_KEY));
  let domainIds: string[] | null = null;
  if (page && domain) {
    const scoped = await loadPlatformEventIdsForDomainScope(sb, domain);
    if (!scoped.ok) {
      return adminErrorResponse(scoped.error, 500);
    }
    domainIds = scoped.ids.length ? scoped.ids : [NO_EVENT_ID];
  }
  const q = page ? normalizeAdminListSearch(req.nextUrl.searchParams.get("q")) : "";
  const listStatus = page ? normalizeEventListStatus(req.nextUrl.searchParams.get("status")) : "";
  const nowIso = new Date().toISOString();
  const result = await selectPlatformEventsWithBoardFallback((select) => {
    if (page) {
      const [from, to] = platformAdminListRange(page);
      const withBoard = select === PLATFORM_EVENTS_SELECT_WITH_BOARD;
      let base = sb.from("platform_events").select(select, { count: "exact" });
      if (domainIds) base = base.in("id", domainIds);
      if (q) base = base.ilike("title", `%${escapeAdminIlike(q)}%`);
      base = applyEventListStatusFilter(base, listStatus, nowIso, withBoard);
      return base
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
    }
    return sb.from("platform_events").select(select).order("updated_at", { ascending: false }).limit(200);
  });
  const { data, error } = result;
  if (error) {
    return internalErrorResponse("load_failed", "[/api/admin/platform-events GET]", error);
  }
  const events = ((data ?? []) as PlatformEventDbRow[]).map(mapPlatformEventDbRow);
  let channelByEventId: Record<string, string> = {};
  /** 목록 「노출 채널」 배지 — 켜진 채널 키만 (popup·banner·push·bell) */
  let enabledChannelsByEventId: Record<string, string[]> = {};
  try {
    const distRows = await listDistributionsForEvents(
      sb,
      events.map((e) => e.id)
    );
    const byId = new Map<string, typeof distRows>();
    for (const row of distRows) {
      const list = byId.get(row.contentId) ?? [];
      list.push(row);
      byId.set(row.contentId, list);
    }
    channelByEventId = Object.fromEntries(
      [...byId.entries()].map(([id, rows]) => [
        id,
        channelSummaryFromDistributionRowsPreferringPresentation(rows, "ko"),
      ])
    );
    enabledChannelsByEventId = Object.fromEntries(
      [...byId.entries()].map(([id, rows]) => [id, rows.filter((r) => r.enabled).map((r) => r.channel)])
    );
  } catch {
    channelByEventId = {};
    enabledChannelsByEventId = {};
  }
  const noChannel = await adminServerText("admin_api_platform_events_no_channel");
  return NextResponse.json({
    ok: true,
    events: events.map((e) => ({
      ...e,
      channelSummary: channelByEventId[e.id] ?? noChannel,
      enabledChannels: enabledChannelsByEventId[e.id] ?? [],
    })),
    ...(page
      ? {
          total: (result as unknown as { count?: number | null }).count ?? events.length,
          limit: page.limit,
          offset: page.offset,
        }
      : {}),
  });
}

/** POST /api/admin/platform-events — create */
export async function POST(req: NextRequest) {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const adminBase = await requireAdminFirst();
  if (!adminBase.ok) return adminBase.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const scopeRead = readAdsScopeFromRequest(req, body);
  if (!scopeRead.ok) return scopeRead.response;
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  // 정보 공유 5단계 D7: 범위판(scope=community)이면 `community` 키도 인정 — 그 키로 만든 이벤트는 초안으로만 만든다.
  //   새 이벤트는 아직 노출 신호가 없어(= 전체 노출) 바로 게시되면 모든 화면에 뜨므로, 게시는 범위 노출 설정 저장 뒤
  //   범위 검사가 있는 PATCH(`scope_distribution_required`)로만 한다.
  const gate = await gateAdminActorPermissionInScope(adminBase, "ads", scopeRead.scope);
  if (!gate.ok) return gate.response;
  const draftOnly = gate.via === "community_scope";
  const admin = { userId: gate.actor.userId };
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const title = String(body.title ?? "").trim().slice(0, 200);
  if (!title) {
    return NextResponse.json({ ok: false, error: "title_required" }, { status: 400 });
  }

  const statusRaw = String(body.status ?? "draft").trim().toLowerCase();
  const status = !draftOnly && isPlatformEventStatus(statusRaw) ? statusRaw : "draft";
  // R2 — 새 이벤트를 바로 게시(노출 시작, L2)할 때는 처리 사유 필수. 감사 after.reason 에 남긴다.
  const adminReason = parseAdminReason(body.reason);
  if (body.action === "publish" && !adminReason && !draftOnly) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }
  const sections = serializePlatformEventSections(body.sections as never);
  const ctaType = String(body.ctaType ?? body.cta_type ?? "").trim() || null;
  const ctaTarget = String(body.ctaTarget ?? body.cta_target ?? "").trim();
  const ctaExternalUrl = String(body.ctaExternalUrl ?? body.cta_external_url ?? "").trim() || null;
  const ctaLabel = String(body.ctaLabel ?? body.cta_label ?? "").trim() || null;

  if (ctaType) {
    const v = validatePlatformEventCtaDestination({
      ctaType,
      ctaTarget,
      externalUrl: ctaExternalUrl,
    });
    if (!v.ok) {
      return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
    }
  }
  const sectionCheck = validatePlatformEventSectionCtas(body.sections);
  if (!sectionCheck.ok) {
    return NextResponse.json({ ok: false, error: sectionCheck.error }, { status: 400 });
  }
  const startsAt = body.startsAt ?? body.starts_at ?? null;
  const endsAt = body.endsAt ?? body.ends_at ?? null;
  const schedule = validatePlatformEventSchedule(startsAt, endsAt);
  if (!schedule.ok) {
    return NextResponse.json({ ok: false, error: schedule.error }, { status: 400 });
  }
  const board = parsePlatformEventBoardFields(body);
  if (!board.ok) {
    return NextResponse.json({ ok: false, error: board.error }, { status: 400 });
  }

  const now = new Date().toISOString();
  const insert = {
    title,
    subtitle: String(body.subtitle ?? "").trim() || null,
    hero_image_url: String(body.heroImageUrl ?? body.hero_image_url ?? "").trim() || null,
    hero_image_path: String(body.heroImagePath ?? body.hero_image_path ?? "").trim() || null,
    sections,
    terms: String(body.terms ?? "").trim() || null,
    status,
    starts_at: startsAt,
    ends_at: endsAt,
    timezone: String(body.timezone ?? PLATFORM_EVENT_DEFAULT_TIMEZONE).trim() || PLATFORM_EVENT_DEFAULT_TIMEZONE,
    cta_label: ctaLabel,
    cta_type: ctaType,
    cta_target: ctaTarget,
    cta_external_url: ctaExternalUrl,
    published_at: status === "published" ? now : null,
    created_by: admin.userId,
    updated_by: admin.userId,
    ...board.patch,
  };

  const { data, error, boardColumns } = await writePlatformEventWithBoardFallback(
    insert,
    (payload, select) => sb.from("platform_events").insert(payload).select(select).single()
  );
  if (error || !data) {
    return internalErrorResponse("insert_failed", "[/api/admin/platform-events POST]", error);
  }
  const created = mapPlatformEventDbRow(data as PlatformEventDbRow);
  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "platform_event",
    targetId: created.id,
    action: "platform_event.create",
    // 정보 공유 5단계 D7 재감사 2: 범위판에서 만든 이벤트 표시 — 신호 없는 미게시 초안을 범위판이 다룰 수 있는 조건(이 표시가 있는 초안만)
    after: { title, status, startsAt, endsAt, reason: adminReason, ...(scopeRead.scope ? { created_scope: scopeRead.scope } : {}) },
  });
  return NextResponse.json({
    ok: true,
    event: created,
    boardColumnsApplied: boardColumns,
  });
}
