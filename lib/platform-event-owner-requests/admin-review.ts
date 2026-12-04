/**
 * Admin review + approve adapter.
 * APPROVE → Platform Event (draft) link. Never Push send. Never auto Distribution ON.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  canAdminTransitionEventPromoRequest,
  nextStatusForEventPromoAdminAction,
} from "@/lib/platform-event-owner-requests/lifecycle";
import {
  mapPlatformEventOwnerRequestDbRow,
  PLATFORM_EVENT_OWNER_REQUEST_TABLE,
  type PlatformEventOwnerRequestDbRow,
} from "@/lib/platform-event-owner-requests/map-row";
import type {
  PlatformEventOwnerAdminAction,
  PlatformEventOwnerRequestRow,
} from "@/lib/platform-event-owner-requests/types";
import {
  OWNER_EVENT_PROMO_PENDING_STATUSES,
  normalizeOwnerEventPromoStatusFilter,
} from "@/lib/platform-event-owner-requests/types";
import type { PlatformEventSection } from "@/lib/platform-events/types";
import { normalizePlatformEventSections } from "@/lib/platform-events/sections";
import { escapeAdminIlike } from "@/lib/admin/pagination/parse-admin-list-page";
import { dbErrorCode } from "@/lib/security/internal-error-code";

function buildSectionsFromRequest(row: PlatformEventOwnerRequestRow): PlatformEventSection[] {
  const sections: PlatformEventSection[] = [];
  if (row.body?.trim()) sections.push({ type: "text", body: row.body.trim() });
  if (row.benefitTitle?.trim()) {
    sections.push({
      type: "benefit",
      title: row.benefitTitle.trim(),
      body: row.benefitBody?.trim() || undefined,
    });
  }
  return normalizePlatformEventSections(sections);
}

function ctaFromRequest(row: PlatformEventOwnerRequestRow): {
  ctaType: string;
  ctaTarget: string;
  ctaExternalUrl: string | null;
} {
  if (row.destinationType === "external_url") {
    return {
      ctaType: "external_url",
      ctaTarget: "",
      ctaExternalUrl: row.destinationTarget || null,
    };
  }
  if (row.destinationType === "product") {
    return { ctaType: "internal_page", ctaTarget: row.destinationTarget || "/", ctaExternalUrl: null };
  }
  if (row.destinationType === "internal_page") {
    return {
      ctaType: "internal_page",
      ctaTarget: row.destinationTarget.startsWith("/") ? row.destinationTarget : "/",
      ctaExternalUrl: null,
    };
  }
  // store
  return {
    ctaType: "store",
    ctaTarget: row.destinationTarget || row.storeId,
    ctaExternalUrl: null,
  };
}

export type ApproveEventPromoResult = {
  ok: true;
  request: PlatformEventOwnerRequestRow;
  platformEventId: string;
  replay: boolean;
  /** Admin must still configure Distribution + explicit Push send. */
  pushDispatchCount: 0;
  distributionConfigured: false;
  eventStatus: "draft";
};

export async function adminApproveOwnerEventPromoRequest(
  sb: SupabaseClient,
  input: { adminUserId: string; requestId: string; reason?: string | null }
): Promise<ApproveEventPromoResult | { ok: false; error: string; httpStatus: number }> {
  const { data, error } = await sb
    .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
    .select("*")
    .eq("id", input.requestId)
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-review]", error), httpStatus: 500 };
  if (!data) return { ok: false, error: "not_found", httpStatus: 404 };
  const raw = data as PlatformEventOwnerRequestDbRow;
  const request = mapPlatformEventOwnerRequestDbRow(raw);

  // Idempotent approve: already linked Event.
  if (request.requestStatus === "approved" && request.platformEventId) {
    return {
      ok: true,
      request,
      platformEventId: request.platformEventId,
      replay: true,
      pushDispatchCount: 0,
      distributionConfigured: false,
      eventStatus: "draft",
    };
  }

  if (!canAdminTransitionEventPromoRequest(request.requestStatus, "approved")) {
    return { ok: false, error: "transition_denied", httpStatus: 409 };
  }

  const idemKey = `approve:${request.id}`;
  let platformEventId = request.platformEventId;

  if (!platformEventId) {
    const sections = buildSectionsFromRequest(request);
    const cta = ctaFromRequest(request);
    const { data: eventRow, error: eventErr } = await sb
      .from("platform_events")
      .insert({
        title: request.title.trim() || "Promotion",
        subtitle: request.subtitle,
        hero_image_url: request.heroImageUrl,
        hero_image_path: request.heroImagePath,
        sections,
        status: "draft",
        starts_at: request.requestedStartsAt,
        ends_at: request.requestedEndsAt,
        timezone: request.timezone,
        /** 언어 재감사 2026-11-27 — 문장·코드 대신 빈 값. 고객 화면이 현재 언어 기본 이름으로 그린다(`resolvePlatformEventCtaLabel`) */
        cta_label: null,
        cta_type: cta.ctaType,
        cta_target: cta.ctaTarget,
        cta_external_url: cta.ctaExternalUrl,
        source_owner_request_id: request.id,
        source_store_id: request.storeId,
        created_by: input.adminUserId,
        updated_by: input.adminUserId,
      })
      .select("id")
      .single();

    if (eventErr) {
      // Unique conflict / race: try reload request
      if (eventErr.code === "23505") {
        const reloaded = await sb
          .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
          .select("*")
          .eq("id", request.id)
          .maybeSingle();
        const again = reloaded.data
          ? mapPlatformEventOwnerRequestDbRow(reloaded.data as PlatformEventOwnerRequestDbRow)
          : null;
        if (again?.platformEventId) {
          return {
            ok: true,
            request: again,
            platformEventId: again.platformEventId,
            replay: true,
            pushDispatchCount: 0,
            distributionConfigured: false,
            eventStatus: "draft",
          };
        }
      }
      return { ok: false, error: dbErrorCode("save_failed", "[admin-review]", eventErr), httpStatus: 500 };
    }
    platformEventId = String(eventRow.id);
  }

  /**
   * 어드민 감사 5단계 PR4 — 읽은 상태일 때만 바꾼다(`request_status = 이전값`). 그 사이 다른 관리자가 반려·보완 요청을 했으면
   * 0행 → 409. 이 호출에서 새로 만든 초안 이벤트는 지운다(주인 없는 초안을 남기지 않음).
   */
  const createdHere = !request.platformEventId;
  const { data: updated, error: upErr } = await sb
    .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
    .update({
      request_status: "approved",
      platform_event_id: platformEventId,
      approve_idempotency_key: idemKey,
      reviewed_at: new Date().toISOString(),
      reviewed_by: input.adminUserId,
      updated_at: new Date().toISOString(),
      rejection_reason: null,
    })
    .eq("id", request.id)
    .eq("request_status", request.requestStatus)
    .select("*")
    .maybeSingle();

  if (upErr) {
    return {
      ok: false,
      error: dbErrorCode("load_failed", "[admin-review]", upErr),
      httpStatus: 500,
    };
  }
  if (!updated) {
    if (createdHere && platformEventId) {
      await sb.from("platform_events").delete().eq("id", platformEventId).eq("status", "draft");
    }
    return { ok: false, error: "stale_updated_at", httpStatus: 409 };
  }

  const next = mapPlatformEventOwnerRequestDbRow(updated as PlatformEventOwnerRequestDbRow);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_event_owner_request",
    target_id: next.id,
    action: "platform_event_owner_request.approve",
    after_json: {
      platformEventId,
      eventStatus: "draft",
      pushDispatchCount: 0,
      requestedChannels: next.requestedChannels,
      reason: input.reason ?? null,
    },
  });

  return {
    ok: true,
    request: next,
    platformEventId,
    replay: false,
    pushDispatchCount: 0,
    distributionConfigured: false,
    eventStatus: "draft",
  };
}

export async function adminActOnOwnerEventPromoRequest(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    requestId: string;
    action: PlatformEventOwnerAdminAction;
    reason?: string | null;
  }
): Promise<
  | { ok: true; request: PlatformEventOwnerRequestRow }
  | ApproveEventPromoResult
  | { ok: false; error: string; httpStatus: number }
> {
  if (input.action === "approve") {
    return adminApproveOwnerEventPromoRequest(sb, {
      adminUserId: input.adminUserId,
      requestId: input.requestId,
      reason: input.reason ?? null,
    });
  }

  const { data, error } = await sb
    .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
    .select("*")
    .eq("id", input.requestId)
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-review]", error), httpStatus: 500 };
  if (!data) return { ok: false, error: "not_found", httpStatus: 404 };
  const request = mapPlatformEventOwnerRequestDbRow(data as PlatformEventOwnerRequestDbRow);
  const nextStatus = nextStatusForEventPromoAdminAction(input.action);
  if (!canAdminTransitionEventPromoRequest(request.requestStatus, nextStatus)) {
    return { ok: false, error: "transition_denied", httpStatus: 409 };
  }

  if (input.action === "reject") {
    const reason = String(input.reason ?? "").trim();
    if (!reason) return { ok: false, error: "rejection_reason_required", httpStatus: 400 };
  }

  const patch: Record<string, unknown> = {
    request_status: nextStatus,
    reviewed_at: new Date().toISOString(),
    reviewed_by: input.adminUserId,
    updated_at: new Date().toISOString(),
  };
  if (input.action === "reject") {
    patch.rejection_reason = String(input.reason).trim();
    patch.revision_reason = null;
  }
  if (input.action === "revision_required") {
    patch.revision_reason = String(input.reason ?? "").trim() || "revision_required";
    patch.rejection_reason = null;
  }

  // PR4 — 읽은 상태일 때만 바꾼다. 그 사이 다른 관리자가 처리했으면 0행 → 409 (덮어쓰지 않음)
  const { data: updated, error: upErr } = await sb
    .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
    .update(patch)
    .eq("id", input.requestId)
    .eq("request_status", request.requestStatus)
    .select("*")
    .maybeSingle();
  if (upErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-review]", upErr), httpStatus: 500 };
  if (!updated) return { ok: false, error: "stale_updated_at", httpStatus: 409 };

  const next = mapPlatformEventOwnerRequestDbRow(updated as PlatformEventOwnerRequestDbRow);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_event_owner_request",
    target_id: next.id,
    action: `platform_event_owner_request.${input.action}`,
    after_json: { status: next.requestStatus, reason: input.reason ?? null },
  });
  return { ok: true, request: next };
}

/**
 * 관리자 오너 이벤트 요청 목록 — 서버 페이지 (R7: `limit`/`offset` + `total` = count exact).
 * 호출자: `GET /api/admin/platform-event-owner-requests` 하나.
 */
/**
 * 「처리 대기」 = 관리자가 손대야 하는 신청 (제출 · 심사 중). 목록 거름 `status=pending`·플랫폼 운영 홈 숫자 칸이 같은 값을 쓴다.
 */
export { OWNER_EVENT_PROMO_PENDING_STATUSES } from "./types";

/** 매장 id → 이름 (`stores.store_name`) — 한 번에 묶어 읽는다 */
async function loadStoreNames(sb: SupabaseClient, storeIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(storeIds.filter(Boolean))];
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const { data } = await sb.from("stores").select("id, store_name").in("id", ids);
  for (const r of (data ?? []) as Array<{ id: string; store_name: string | null }>) {
    if (r.store_name) out.set(String(r.id), String(r.store_name));
  }
  return out;
}

function withStoreNames(
  rows: PlatformEventOwnerRequestDbRow[],
  names: Map<string, string>
): PlatformEventOwnerRequestRow[] {
  return rows.map((r) => mapPlatformEventOwnerRequestDbRow({ ...r, store_name: names.get(String(r.store_id)) ?? null }));
}

export async function listAdminOwnerEventPromoRequests(
  sb: SupabaseClient,
  input: {
    status?: string | null;
    limit: number;
    offset: number;
    /** 매장 이름 검색 */
    storeQuery?: string | null;
    /** 신청일(submitted_at) 범위 [fromIso, toIso) */
    submittedFromIso?: string | null;
    submittedToIso?: string | null;
  }
): Promise<{ items: PlatformEventOwnerRequestRow[]; total: number }> {
  let storeIds: string[] | null = null;
  const storeQuery = String(input.storeQuery ?? "").trim();
  if (storeQuery) {
    const { data: stores, error: storeErr } = await sb
      .from("stores")
      .select("id")
      .ilike("store_name", `%${escapeAdminIlike(storeQuery)}%`)
      .limit(200);
    if (storeErr) throw new Error(storeErr.message);
    storeIds = ((stores ?? []) as Array<{ id: string }>).map((r) => String(r.id));
    if (storeIds.length === 0) return { items: [], total: 0 };
  }
  let q = sb
    .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
    .select("*", { count: "exact" })
    .order("submitted_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .range(input.offset, input.offset + input.limit - 1);
  const status = normalizeOwnerEventPromoStatusFilter(input.status);
  if (status === "pending") q = q.in("request_status", [...OWNER_EVENT_PROMO_PENDING_STATUSES]);
  else if (status) q = q.eq("request_status", status);
  if (storeIds) q = q.in("store_id", storeIds);
  if (input.submittedFromIso) q = q.gte("submitted_at", input.submittedFromIso);
  if (input.submittedToIso) q = q.lt("submitted_at", input.submittedToIso);
  const { data, error, count } = await q;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as PlatformEventOwnerRequestDbRow[];
  const names = await loadStoreNames(sb, rows.map((r) => String(r.store_id)));
  const items = withStoreNames(rows, names);
  return { items, total: count ?? items.length };
}

export async function getAdminOwnerEventPromoRequest(
  sb: SupabaseClient,
  requestId: string
): Promise<PlatformEventOwnerRequestRow | null> {
  const { data, error } = await sb
    .from(PLATFORM_EVENT_OWNER_REQUEST_TABLE)
    .select("*")
    .eq("id", requestId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as PlatformEventOwnerRequestDbRow;
  const names = await loadStoreNames(sb, [String(row.store_id)]);
  return withStoreNames([row], names)[0] ?? null;
}
