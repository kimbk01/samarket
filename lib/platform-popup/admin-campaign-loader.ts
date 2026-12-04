/**
 * CUT 4 — Admin list/detail/event summary loader (service_role).
 */

import {
  normalizePlatformPopupAutoDismissSeconds,
  normalizePlatformPopupHexColor,
  normalizePlatformPopupQueueClass,
  normalizePlatformPopupTooltipAnchor,
  type PlatformPopupQueueClass,
  type PlatformPopupTooltipAnchor,
} from "@/lib/platform-popup/presentation-contract";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolvePlatformPopupCreativePublicUrl } from "@/lib/platform-popup/resolve-popup-creative-url";
import { isBenefitDialogEligibleForEventSections } from "@/lib/platform-popup/event-benefit-authority";
import { PTR_REVEAL_PRESENTATION, normalizePtrBandVariant, type PtrBandVariant } from "@/lib/platform-popup/ptr-reveal-contract";
import { PLATFORM_POPUP_CAMPAIGN_STATUSES } from "@/lib/platform-popup/types";
import {
  PLATFORM_POPUP_ADMIN_LIST_STATUS_FILTERS,
  PLATFORM_POPUP_LIVE_STATUS_FILTER,
} from "@/lib/platform-popup/admin-list-filter";
import { PLATFORM_POPUP_COMPOSITIONS } from "@/lib/platform-popup/resolve-presentation-composition";
import {
  normalizeAdminDomainScope,
  platformPopupSurfacesForDomainScope,
  type AdminDomainScope,
} from "@/lib/admin/list-query/admin-domain-scope";
import {
  escapeAdminIlike,
  quotePostgrestOrValue,
  sanitizeAdminListSearch,
} from "@/lib/admin/pagination/parse-admin-list-page";
import { applyPostgrestAndGroup } from "@/lib/posts/apply-postgrest-and-group";
import {
  loadPlatformPopupAppliedStatusIndex,
  platformPopupAppliedStatusFor,
  type PlatformPopupAppliedStatusIndex,
} from "@/lib/platform-popup/admin-applied-status";
import {
  PLATFORM_POPUP_APPLIED_NOT_SHOWN_FILTER,
  isPlatformPopupAppliedShowing,
  type PlatformPopupAppliedStatus,
} from "@/lib/platform-popup/admin-applied-status-contract";
import type {
  PlatformPopupApprovalStatus,
  PlatformPopupCampaignStatus,
  PlatformPopupCtaType,
  PlatformPopupEventType,
  PlatformPopupSuppressionMode,
  PlatformPopupTargetSurface,
} from "@/lib/platform-popup/types";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type PlatformPopupAdminListItem = {
  id: string;
  name: string;
  status: PlatformPopupCampaignStatus;
  approvalStatus: PlatformPopupApprovalStatus;
  priority: number;
  startAt: string | null;
  endAt: string | null;
  timezone: string;
  suppressionMode: PlatformPopupSuppressionMode;
  suppressionDurationSeconds: number | null;
  presentationType: string;
  /** Ready creative mode — required to distinguish Artwork vs Card (shared center_modal). */
  creativeMode: string | null;
  frequencyMode: string;
  ctaType: PlatformPopupCtaType;
  ctaTarget: string;
  externalUrl: string | null;
  ctaLabel: string | null;
  title: string | null;
  body: string | null;
  surfaces: PlatformPopupTargetSurface[];
  ownerStoreId: string | null;
  ownerRequestId: string | null;
  updatedAt: string;
  creativeThumbUrl: string | null;
  /** Event Dist reverse-link when this campaign was materialized from an Event. */
  linkedEventId: string | null;
  linkedEventTitle: string | null;
  linkedEventHasBenefit: boolean | null;
  /** 진입 감사 PO-2 — 목록 「진입 순서」·「자동 닫힘」 (마이그레이션 전 운영 DB 면 기본값) */
  queueClass: PlatformPopupQueueClass;
  autoDismissSeconds: number | null;
  /** v3 ④ — 서버 「앱에 나오나」 (`admin-applied-status.ts`) · 목록/상세 API 가 채운다 */
  appliedStatus?: PlatformPopupAppliedStatus;
  /** v3 ④ — 최근 30일 노출·누름 (목록 API) */
  recent30d?: { impressions: number; clicks: number } | null;
};

export type PlatformPopupAdminDetail = PlatformPopupAdminListItem & {
  createdAt: string;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  creative: {
    id: string;
    status: string;
    aspectW: number;
    aspectH: number;
    creativeMode: string;
    assetPath: string;
    assetUrl: string | null;
    imageUrl: string;
    altText: string | null;
  } | null;
  /** ptr_reveal 전용 — ready 띠 소재(변형별 1개). 팝업 캠페인은 빈 배열. */
  ptrBands: Array<{
    id: string;
    variant: PtrBandVariant;
    aspectW: number;
    aspectH: number;
    imageUrl: string;
    altText: string | null;
  }>;
  /** ptr_reveal 제한 노출 — 기본 all. 팝업은 항상 all(컬럼 기본값). */
  audienceMode: "all" | "allowlist";
  audienceUserIds: string[];
  /** 진입 감사 PO-3 (2026-11-17) — 마이그레이션 전 운영 DB 면 기본값 */
  ctaBgColor: string | null;
  ctaTextColor: string | null;
  listStoreIds: string[];
  tooltipAnchor: PlatformPopupTooltipAnchor;
  eventSummary: Record<PlatformPopupEventType, number>;
  /** Impression/click/… counts keyed by resolved surface (nullable → "UNKNOWN"). */
  eventSummaryBySurface: Record<string, Partial<Record<PlatformPopupEventType, number>>>;
  derived: {
    ctr: number | null;
    dismissRate: number | null;
    suppressRate: number | null;
    landingSuccessRate: number | null;
    spendRoas: "N/A";
  };
};

type CampaignRow = {
  id: string;
  name: string;
  status: string;
  approval_status: string;
  priority: number;
  start_at: string | null;
  end_at: string | null;
  timezone: string;
  suppression_mode: string;
  suppression_duration_seconds: number | null;
  presentation_type?: string | null;
  frequency_mode?: string | null;
  cta_type: string;
  cta_target: string;
  external_url: string | null;
  cta_label?: string | null;
  title?: string | null;
  body?: string | null;
  owner_store_id: string | null;
  owner_request_id: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  audience_mode?: string | null;
  audience_user_ids?: string[] | null;
  queue_class?: string | null;
  auto_dismiss_seconds?: number | null;
  cta_bg_color?: string | null;
  cta_text_color?: string | null;
  list_store_ids?: string[] | null;
  tooltip_anchor?: string | null;
};

function emptyEventSummary(): Record<PlatformPopupEventType, number> {
  return {
    eligible: 0,
    impression: 0,
    click: 0,
    dismiss: 0,
    suppress: 0,
    landing_success: 0,
    landing_failure: 0,
  };
}

function rate(num: number, den: number): number | null {
  if (!(den > 0)) return null;
  return num / den;
}

function mapListItem(
  row: CampaignRow,
  surfaces: PlatformPopupTargetSurface[],
  thumb: string | null,
  creativeMode: string | null,
  linked: {
    eventId: string | null;
    eventTitle: string | null;
    hasBenefit: boolean | null;
  }
): PlatformPopupAdminListItem {
  return {
    id: row.id,
    name: row.name,
    status: row.status as PlatformPopupCampaignStatus,
    approvalStatus: row.approval_status as PlatformPopupApprovalStatus,
    priority: row.priority,
    startAt: row.start_at,
    endAt: row.end_at,
    timezone: row.timezone,
    suppressionMode: row.suppression_mode as PlatformPopupSuppressionMode,
    suppressionDurationSeconds: row.suppression_duration_seconds,
    presentationType: row.presentation_type ?? "bottom_sheet",
    creativeMode,
    frequencyMode: row.frequency_mode ?? "close_only",
    ctaType: row.cta_type as PlatformPopupCtaType,
    ctaTarget: row.cta_target ?? "",
    externalUrl: row.external_url,
    ctaLabel: row.cta_label ? String(row.cta_label) : null,
    title: row.title ? String(row.title) : null,
    body: row.body ? String(row.body) : null,
    surfaces,
    ownerStoreId: row.owner_store_id,
    ownerRequestId: row.owner_request_id,
    updatedAt: row.updated_at,
    creativeThumbUrl: thumb,
    linkedEventId: linked.eventId,
    linkedEventTitle: linked.eventTitle,
    linkedEventHasBenefit: linked.hasBenefit,
    queueClass: normalizePlatformPopupQueueClass(row.queue_class),
    autoDismissSeconds: normalizePlatformPopupAutoDismissSeconds(row.auto_dismiss_seconds),
  };
}

/** 목록 범위 — `popup`(기본): 팝업만, `ptr`: 당겨서 새로고침 띠 광고만. 두 메뉴가 서로의 캠페인을 보이지 않게 분리. */
export type PlatformPopupAdminListScope = "popup" | "ptr";

/**
 * v3 ④: `*` — 진입 순서·자동 닫힘 열(20271117120000)이 운영에 적용되기 전에도 목록이 열리도록(없는 열 = 기본값).
 * 상세·후보 조회와 같은 방식.
 */
const PLATFORM_POPUP_ADMIN_LIST_COLUMNS = "*";

export async function listPlatformPopupAdminCampaigns(
  sb: SupabaseClient,
  input?: { status?: string | null; limit?: number; scope?: PlatformPopupAdminListScope }
): Promise<{ ok: true; items: PlatformPopupAdminListItem[] } | { ok: false; error: string }> {
  const limit = Math.min(Math.max(input?.limit ?? 100, 1), 200);
  let q = sb
    .from("platform_popup_campaigns")
    .select(PLATFORM_POPUP_ADMIN_LIST_COLUMNS)
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (input?.status) {
    q = q.eq("status", input.status);
  }
  if (input?.scope === "ptr") {
    q = q.eq("presentation_type", PTR_REVEAL_PRESENTATION);
  } else {
    q = q.or(`presentation_type.is.null,presentation_type.neq.${PTR_REVEAL_PRESENTATION}`);
  }

  const { data, error } = await q;
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-loader]", error) };
  const rows = (data ?? []) as CampaignRow[];
  if (!rows.length) return { ok: true, items: [] };
  return { ok: true, items: await buildPlatformPopupAdminListItems(sb, rows) };
}

/**
 * R7 — 관리자 광고 작업 화면 페이지 행 읽기 (id 목록 = 서버 페이지 행 — 후보 상한 아님). 입력 순서 유지.
 */
export async function listPlatformPopupAdminCampaignsByIds(
  sb: SupabaseClient,
  ids: readonly string[]
): Promise<{ ok: true; items: PlatformPopupAdminListItem[] } | { ok: false; error: string }> {
  const uniq = [...new Set(ids.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (uniq.length === 0) return { ok: true, items: [] };
  const { data, error } = await sb
    .from("platform_popup_campaigns")
    .select(PLATFORM_POPUP_ADMIN_LIST_COLUMNS)
    .in("id", uniq);
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-loader]", error) };
  const rows = (data ?? []) as CampaignRow[];
  if (!rows.length) return { ok: true, items: [] };
  const items = await buildPlatformPopupAdminListItems(sb, rows);
  const byId = new Map(items.map((i) => [i.id, i] as const));
  return {
    ok: true,
    items: uniq.map((id) => byId.get(id)).filter((i): i is PlatformPopupAdminListItem => i != null),
  };
}

// ── R7 서버 페이지 목록 · 건수 (팝업 / 당겨서 새로고침 목록 화면 · 대시보드 공용) ─────────────

export { PLATFORM_POPUP_LIVE_STATUS_FILTER, PLATFORM_POPUP_ADMIN_LIST_STATUS_FILTERS };

export type PlatformPopupAdminListFilter = {
  scope?: PlatformPopupAdminListScope;
  /** "" = 전체 · `live` = 지금 노출 중 · 그 외 DB 상태값 (허용 목록 밖이면 무시) */
  status?: string | null;
  /** 팝업 형태 (`PLATFORM_POPUP_COMPOSITIONS`) — scope=popup 에서만 */
  composition?: string | null;
  /** 이름·문구·이동 경로 검색 */
  q?: string | null;
  /**
   * G-06 도메인 범위 (`delivery`·`trade`·`community`, 그 외 = 전체) — 노출 위치가 그 도메인이거나 GLOBAL(전체 노출)인 캠페인.
   * 매핑: `platformPopupSurfacesForDomainScope`.
   */
  domain?: string | null;
  /** 「지금」 기준 시각 (테스트·대시보드 동일 시각용). 기본 현재. */
  nowIso?: string;
  /** v3 ④ — 미리 읽은 「앱에 나오나」 (없으면 필요할 때 서버가 읽는다) */
  appliedIndex?: PlatformPopupAppliedStatusIndex;
};

const POPUP_INTERRUPTIVE_CENTER_TYPES = ["center_modal", "inline_banner", "hero_banner"] as const;
/** 빈 id 집합용 (`in.()` 은 PostgREST 오류) */
const NO_CAMPAIGN_ID = "00000000-0000-0000-0000-000000000000";

type FilterableQuery = {
  eq(column: string, value: unknown): FilterableQuery;
  in(column: string, values: readonly unknown[]): FilterableQuery;
  url: URL;
};

/** 아트워크 팝업(준비된 기본 소재가 artwork) 캠페인 id — 형태 필터용 id 집합 (DB 조회). */
async function loadArtworkCampaignIds(sb: SupabaseClient): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const { data, error } = await sb
    .from("platform_popup_creatives")
    .select("*")
    .eq("status", "ready")
    .eq("creative_mode", "artwork");
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-loader]", error) };
  const ids = new Set<string>();
  for (const c of data ?? []) {
    const row = c as { campaign_id?: string | null; variant?: string | null };
    if (normalizePtrBandVariant(row.variant) !== "default") continue;
    const id = String(row.campaign_id ?? "").trim();
    if (id) ids.add(id);
  }
  return { ok: true, ids: [...ids] };
}

/**
 * 도메인 범위에 드는 캠페인 id — `platform_popup_campaign_surfaces` 에서 그 도메인 노출 위치(+GLOBAL) 행의 campaign_id.
 * 목록·건수가 같은 id 집합(`in("id", …)`)을 쓰므로 페이지·total 이 서버에서 맞는다.
 */
export async function loadPlatformPopupDomainCampaignIds(
  sb: SupabaseClient,
  scope: AdminDomainScope
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const { data, error } = await sb
    .from("platform_popup_campaign_surfaces")
    .select("campaign_id")
    .in("surface", [...platformPopupSurfacesForDomainScope(scope)]);
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-loader]", error) };
  const ids = new Set<string>();
  for (const r of (data ?? []) as { campaign_id?: string | null }[]) {
    const id = String(r.campaign_id ?? "").trim();
    if (id) ids.add(id);
  }
  return { ok: true, ids: [...ids] };
}

/**
 * 목록 필터를 쿼리에 적용 — 목록(range)과 건수(head count)가 같은 조건을 쓴다.
 * 여러 `or` 묶음은 `and=(…)` 한 파라미터로 합친다 (`applyPostgrestAndGroup`).
 */
async function applyPlatformPopupAdminListFilter<Q extends FilterableQuery>(
  sb: SupabaseClient,
  query: Q,
  filter: PlatformPopupAdminListFilter
): Promise<
  { ok: true; query: Q; appliedIndex: PlatformPopupAppliedStatusIndex | null } | { ok: false; error: string }
> {
  let q = query;
  let appliedIndex: PlatformPopupAppliedStatusIndex | null = filter.appliedIndex ?? null;
  const groups: string[] = [];
  const scope = filter.scope === "ptr" ? "ptr" : "popup";
  if (scope === "ptr") {
    q = q.eq("presentation_type", PTR_REVEAL_PRESENTATION) as Q;
  } else {
    groups.push(`or(presentation_type.is.null,presentation_type.neq.${PTR_REVEAL_PRESENTATION})`);
  }

  const status = String(filter.status ?? "").trim();
  if (
    scope === "popup" &&
    (status === PLATFORM_POPUP_LIVE_STATUS_FILTER || status === PLATFORM_POPUP_APPLIED_NOT_SHOWN_FILTER)
  ) {
    // v3 ④: 「앱에 나오는 중」·「안 나옴」 = 서버 「앱에 나오나」 결과 (앱 조회와 같은 자격 함수) — 상태·날짜만 보지 않는다
    appliedIndex =
      appliedIndex ??
      (await loadPlatformPopupAppliedStatusIndex(sb, filter.nowIso ? { now: new Date(filter.nowIso) } : undefined));
    if (status === PLATFORM_POPUP_LIVE_STATUS_FILTER) {
      const ids = [...appliedIndex.byId].filter(([, v]) => isPlatformPopupAppliedShowing(v.state)).map(([id]) => id);
      q = q.in("id", ids.length ? ids : [NO_CAMPAIGN_ID]) as Q;
    } else {
      const ids = [...appliedIndex.byId].filter(([, v]) => v.state !== "not_shown").map(([id]) => id);
      if (ids.length) groups.push(`id.not.in.(${ids.join(",")})`);
    }
  } else if (status === PLATFORM_POPUP_LIVE_STATUS_FILTER) {
    const now = quotePostgrestOrValue(filter.nowIso ?? new Date().toISOString());
    q = q.eq("status", "active") as Q;
    groups.push(`or(start_at.is.null,start_at.lte.${now})`);
    groups.push(`or(end_at.is.null,end_at.gte.${now})`);
  } else if (status && (PLATFORM_POPUP_CAMPAIGN_STATUSES as readonly string[]).includes(status)) {
    q = q.eq("status", status) as Q;
  }

  const composition = String(filter.composition ?? "").trim();
  if (scope === "popup" && (PLATFORM_POPUP_COMPOSITIONS as readonly string[]).includes(composition)) {
    if (composition === "benefit_dialog") {
      q = q.eq("presentation_type", "benefit_dialog") as Q;
    } else if (composition === "bottom_promotion_sheet") {
      groups.push("or(presentation_type.is.null,presentation_type.eq.bottom_sheet)");
    } else if (
      composition === "coupon_card" ||
      composition === "artwork_full" ||
      composition === "list_sheet" ||
      composition === "tooltip"
    ) {
      // v3 ④: 진입 감사 PO-3 새 형태 4종은 프레젠테이션 값이 곧 형태 (예전에는 중앙 모달로 묶였다)
      q = q.eq("presentation_type", composition) as Q;
    } else {
      q = q.in("presentation_type", POPUP_INTERRUPTIVE_CENTER_TYPES) as Q;
      const art = await loadArtworkCampaignIds(sb);
      if (!art.ok) return art;
      const ids = art.ids.length ? art.ids : [NO_CAMPAIGN_ID];
      if (composition === "artwork_modal") q = q.in("id", ids) as Q;
      else groups.push(`id.not.in.(${ids.join(",")})`);
    }
  }

  const domain = normalizeAdminDomainScope(filter.domain);
  if (domain) {
    const scoped = await loadPlatformPopupDomainCampaignIds(sb, domain);
    if (!scoped.ok) return scoped;
    q = q.in("id", scoped.ids.length ? scoped.ids : [NO_CAMPAIGN_ID]) as Q;
  }

  const term = sanitizeAdminListSearch(filter.q);
  if (term) {
    const like = quotePostgrestOrValue(`%${escapeAdminIlike(term)}%`);
    groups.push(
      `or(name.ilike.${like},title.ilike.${like},cta_target.ilike.${like},external_url.ilike.${like})`
    );
  }

  if (groups.length) applyPostgrestAndGroup(q, `(${groups.join(",")})`);
  return { ok: true, query: q, appliedIndex };
}

/**
 * 팝업 / 당겨서 새로고침 목록 — 서버 페이지 (`limit`/`offset` + `total` = count exact).
 * 화면: `/admin/platform-popup` · `/admin/ptr-reveal-ads` (API `limit` 파라미터가 있을 때).
 */
export async function listPlatformPopupAdminCampaignPage(
  sb: SupabaseClient,
  input: { filter: PlatformPopupAdminListFilter; limit: number; offset: number }
): Promise<
  { ok: true; items: PlatformPopupAdminListItem[]; total: number } | { ok: false; error: string }
> {
  const base = sb
    .from("platform_popup_campaigns")
    .select(PLATFORM_POPUP_ADMIN_LIST_COLUMNS, { count: "exact" })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
    .range(input.offset, input.offset + input.limit - 1);
  const applied = await applyPlatformPopupAdminListFilter(sb, base as unknown as FilterableQuery, input.filter);
  if (!applied.ok) return applied;
  const { data, error, count } = (await (applied.query as unknown as PromiseLike<{
    data: unknown;
    error: { message: string } | null;
    count: number | null;
  }>));
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-loader]", error) };
  const rows = (data ?? []) as CampaignRow[];
  const items = rows.length ? await buildPlatformPopupAdminListItems(sb, rows) : [];
  if (items.length && input.filter.scope !== "ptr") {
    // v3 ④: 행마다 「앱에 나오나」 + 최근 30일 노출·누름
    const index =
      applied.appliedIndex ??
      (await loadPlatformPopupAppliedStatusIndex(
        sb,
        input.filter.nowIso ? { now: new Date(input.filter.nowIso) } : undefined
      ));
    const recent = await loadPlatformPopupRecent30d(
      sb,
      items.map((i) => i.id),
      input.filter.nowIso ? new Date(input.filter.nowIso) : new Date()
    );
    for (const item of items) {
      item.appliedStatus = platformPopupAppliedStatusFor(index, item);
      item.recent30d = recent.get(item.id) ?? null;
    }
  }
  return { ok: true, items, total: count ?? rows.length };
}

/**
 * 팝업 / 당겨서 새로고침 캠페인 건수 — 목록 화면과 같은 필터 함수.
 * 대시보드 「집행 중 팝업」: `countPlatformPopupAdminCampaigns(sb, { status: PLATFORM_POPUP_LIVE_STATUS_FILTER })`
 * → 이동 화면 `/admin/platform-popup?status=live` 의 「총 N건」과 같다.
 */
export async function countPlatformPopupAdminCampaigns(
  sb: SupabaseClient,
  filter: PlatformPopupAdminListFilter
): Promise<{ ok: true; total: number } | { ok: false; error: string }> {
  const base = sb.from("platform_popup_campaigns").select("id", { count: "exact", head: true });
  const applied = await applyPlatformPopupAdminListFilter(sb, base as unknown as FilterableQuery, filter);
  if (!applied.ok) return applied;
  const { error, count } = (await (applied.query as unknown as PromiseLike<{
    error: { message: string } | null;
    count: number | null;
  }>));
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-loader]", error) };
  return { ok: true, total: count ?? 0 };
}

/**
 * v3 ④ — 최근 30일 노출·누름 수.
 * 빌드 전 감사 A4 (2026-11-17): 쪽 안 캠페인 전체를 **조회 1번**(`in` 캠페인 + 30일 + 노출·누름 두 종류)으로 받아 메모리에서 센다.
 * 예전에는 줄마다 개수 조회 2번(쪽당 줄 수 × 2)이었다. 행은 `campaign_id, event_type` 두 열만 받는다.
 * 상한 `PLATFORM_POPUP_RECENT_ROW_LIMIT` 행 — 넘으면 일부만 센다(지금 30일 기록 수백 행 · 상한에 닿으면 하한값).
 * 인덱스 `platform_popup_campaign_events_campaign_created_idx` (campaign_id, created_at). 읽기 실패 = 모두 없음(—).
 */
export const PLATFORM_POPUP_RECENT_DAYS = 30;
export const PLATFORM_POPUP_RECENT_ROW_LIMIT = 50_000;

export async function loadPlatformPopupRecent30d(
  sb: SupabaseClient,
  campaignIds: readonly string[],
  now: Date
): Promise<Map<string, { impressions: number; clicks: number }>> {
  const out = new Map<string, { impressions: number; clicks: number }>();
  const ids = [...new Set(campaignIds)];
  if (!ids.length) return out;
  const since = new Date(now.getTime() - PLATFORM_POPUP_RECENT_DAYS * 24 * 3600_000).toISOString();
  const { data, error } = await sb
    .from("platform_popup_campaign_events")
    .select("campaign_id, event_type")
    .in("campaign_id", ids)
    .in("event_type", ["impression", "click"])
    .gte("created_at", since)
    .limit(PLATFORM_POPUP_RECENT_ROW_LIMIT);
  if (error) return out;
  for (const id of ids) out.set(id, { impressions: 0, clicks: 0 });
  for (const row of (data ?? []) as { campaign_id?: unknown; event_type?: unknown }[]) {
    const bucket = out.get(String(row.campaign_id ?? ""));
    if (!bucket) continue;
    if (row.event_type === "impression") bucket.impressions += 1;
    else if (row.event_type === "click") bucket.clicks += 1;
  }
  return out;
}

/** 상세 — 「앱에 나오나」 (목록과 같은 계산 · A4: 표시 단계 확인은 이 캠페인만) */
export async function loadPlatformPopupAdminAppliedStatus(
  sb: SupabaseClient,
  row: { id: string; status: string; approvalStatus: string }
): Promise<PlatformPopupAppliedStatus> {
  return platformPopupAppliedStatusFor(await loadPlatformPopupAppliedStatusIndex(sb, { campaignIds: [row.id] }), row);
}

/** 캠페인 행 → 목록 항목 (노출 위치·썸네일·연결 이벤트 보강). */
async function buildPlatformPopupAdminListItems(
  sb: SupabaseClient,
  rows: CampaignRow[]
): Promise<PlatformPopupAdminListItem[]> {
  const ids = rows.map((r) => r.id);
  const [{ data: surfaceRows }, { data: creativeRows }, { data: distRows }] = await Promise.all([
    sb.from("platform_popup_campaign_surfaces").select("campaign_id, surface").in("campaign_id", ids),
    sb
      .from("platform_popup_creatives")
      .select("*")
      .in("campaign_id", ids)
      .eq("status", "ready"),
    sb
      .from("platform_promotion_distributions")
      .select("content_id, channel_ref_id")
      .eq("channel", "popup")
      .eq("content_type", "platform_event")
      .in("channel_ref_id", ids),
  ]);

  const surfacesBy = new Map<string, PlatformPopupTargetSurface[]>();
  for (const s of surfaceRows ?? []) {
    const cid = String((s as { campaign_id: string }).campaign_id);
    const list = surfacesBy.get(cid) ?? [];
    list.push((s as { surface: PlatformPopupTargetSurface }).surface);
    surfacesBy.set(cid, list);
  }

  const thumbBy = new Map<string, string>();
  const modeBy = new Map<string, string>();
  for (const c of creativeRows ?? []) {
    const row = c as {
      campaign_id: string;
      asset_path: string;
      asset_url: string | null;
      creative_mode?: string | null;
      variant?: string | null;
    };
    // PTR 캠페인: 썸네일은 휴대폰 띠(default)
    if (normalizePtrBandVariant(row.variant) !== "default") continue;
    const url = resolvePlatformPopupCreativePublicUrl({
      assetUrl: row.asset_url,
      assetPath: row.asset_path,
    });
    if (url) thumbBy.set(row.campaign_id, url);
    if (row.creative_mode) modeBy.set(row.campaign_id, String(row.creative_mode));
  }

  const eventIdByCampaign = new Map<string, string>();
  for (const d of distRows ?? []) {
    const ref = String((d as { channel_ref_id?: string | null }).channel_ref_id ?? "").trim();
    const eventId = String((d as { content_id?: string }).content_id ?? "").trim();
    if (ref && eventId) eventIdByCampaign.set(ref, eventId);
  }
  for (const r of rows) {
    if (eventIdByCampaign.has(r.id)) continue;
    if (r.cta_type === "event_detail" && r.cta_target) {
      const tid = String(r.cta_target).trim();
      if (tid) eventIdByCampaign.set(r.id, tid);
    }
  }

  const eventIds = [...new Set(eventIdByCampaign.values())];
  const eventMeta = new Map<string, { title: string; hasBenefit: boolean }>();
  if (eventIds.length > 0) {
    const { data: events } = await sb
      .from("platform_events")
      .select("id, title, sections")
      .in("id", eventIds);
    for (const ev of events ?? []) {
      const id = String((ev as { id: string }).id);
      eventMeta.set(id, {
        title: String((ev as { title?: string }).title ?? ""),
        hasBenefit: isBenefitDialogEligibleForEventSections(
          (ev as { sections?: unknown }).sections
        ),
      });
    }
  }

  return rows.map((r) => {
    const linkedEventId = eventIdByCampaign.get(r.id) ?? null;
    const meta = linkedEventId ? eventMeta.get(linkedEventId) : null;
    return mapListItem(
      r,
      surfacesBy.get(r.id) ?? [],
      thumbBy.get(r.id) ?? null,
      modeBy.get(r.id) ?? null,
      {
        eventId: linkedEventId,
        eventTitle: meta?.title ?? null,
        hasBenefit: meta ? meta.hasBenefit : linkedEventId ? null : null,
      }
    );
  });
}

export async function loadPlatformPopupAdminCampaignDetail(
  sb: SupabaseClient,
  campaignId: string
): Promise<{ ok: true; campaign: PlatformPopupAdminDetail } | { ok: false; error: string; httpStatus?: number }> {
  const id = campaignId.trim();
  if (!id) return { ok: false, error: "missing_id", httpStatus: 400 };

  const { data, error } = await sb
    .from("platform_popup_campaigns")
    // `*` — 진입 감사 4단계 칸(queue_class 등) 마이그레이션 적용 전에도 상세가 열리도록
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-loader]", error), httpStatus: 500 };
  if (!data) return { ok: false, error: "not_found", httpStatus: 404 };

  const row = data as CampaignRow;
  const [{ data: surfaceRows }, { data: creativeRows }, { data: eventRows }] = await Promise.all([
    sb.from("platform_popup_campaign_surfaces").select("surface").eq("campaign_id", id),
    // `*` — variant 컬럼(PTR 마이그레이션 이후) 유무와 무관. PTR 은 변형별 ready 가 여러 개.
    sb.from("platform_popup_creatives").select("*").eq("campaign_id", id).eq("status", "ready"),
    sb.from("platform_popup_campaign_events").select("event_type, surface").eq("campaign_id", id),
  ]);
  const readyCreatives = (creativeRows ?? []) as Array<{
    id: string;
    status: string;
    aspect_w: number;
    aspect_h: number;
    creative_mode?: string | null;
    variant?: string | null;
    asset_path: string;
    asset_url: string | null;
    alt_text: string | null;
  }>;
  const creativeRow =
    readyCreatives.find((c) => normalizePtrBandVariant(c.variant) === "default") ?? null;
  const ptrBands: PlatformPopupAdminDetail["ptrBands"] = readyCreatives
    .filter((c) => c.creative_mode === "ptr_band")
    .map((c) => ({
      id: c.id,
      variant: normalizePtrBandVariant(c.variant),
      aspectW: c.aspect_w,
      aspectH: c.aspect_h,
      imageUrl: resolvePlatformPopupCreativePublicUrl({ assetUrl: c.asset_url, assetPath: c.asset_path }),
      altText: c.alt_text,
    }));

  const surfaces = (surfaceRows ?? []).map(
    (s) => (s as { surface: PlatformPopupTargetSurface }).surface
  );
  const summary = emptyEventSummary();
  const bySurface: Record<string, Partial<Record<PlatformPopupEventType, number>>> = {};
  for (const e of eventRows ?? []) {
    const row = e as { event_type: string; surface: string | null };
    const t = String(row.event_type) as PlatformPopupEventType;
    if (t in summary) summary[t] += 1;
    const surf = (row.surface ?? "UNKNOWN").trim().toUpperCase() || "UNKNOWN";
    const bucket = bySurface[surf] ?? {};
    bucket[t] = (bucket[t] ?? 0) + 1;
    bySurface[surf] = bucket;
  }

  let creative: PlatformPopupAdminDetail["creative"] = null;
  let thumb: string | null = null;
  if (creativeRow) {
    const c = creativeRow;
    const imageUrl = resolvePlatformPopupCreativePublicUrl({
      assetUrl: c.asset_url,
      assetPath: c.asset_path,
    });
    thumb = imageUrl || null;
    creative = {
      id: c.id,
      status: c.status,
      aspectW: c.aspect_w,
      aspectH: c.aspect_h,
      creativeMode: c.creative_mode ?? "card",
      assetPath: c.asset_path,
      assetUrl: c.asset_url,
      imageUrl,
      altText: c.alt_text,
    };
  }

  const list = mapListItem(row, surfaces, thumb, creative?.creativeMode ?? null, {
    eventId: null,
    eventTitle: null,
    hasBenefit: null,
  });
  const audienceMode =
    String(row.audience_mode ?? "all").trim().toLowerCase() === "allowlist" ? "allowlist" : "all";
  const audienceUserIds = Array.isArray(row.audience_user_ids)
    ? row.audience_user_ids.map((x) => String(x).trim().toLowerCase()).filter(Boolean)
    : [];
  return {
    ok: true,
    campaign: {
      ...list,
      createdAt: row.created_at,
      createdBy: row.created_by,
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      creative,
      ptrBands,
      audienceMode,
      audienceUserIds,
      queueClass: normalizePlatformPopupQueueClass(row.queue_class),
      autoDismissSeconds: normalizePlatformPopupAutoDismissSeconds(row.auto_dismiss_seconds),
      ctaBgColor: normalizePlatformPopupHexColor(row.cta_bg_color),
      ctaTextColor: normalizePlatformPopupHexColor(row.cta_text_color),
      listStoreIds: Array.isArray(row.list_store_ids) ? row.list_store_ids.map(String) : [],
      tooltipAnchor: normalizePlatformPopupTooltipAnchor(row.tooltip_anchor),
      eventSummary: summary,
      eventSummaryBySurface: bySurface,
      derived: {
        ctr: rate(summary.click, summary.impression),
        dismissRate: rate(summary.dismiss, summary.impression),
        suppressRate: rate(summary.suppress, summary.impression),
        landingSuccessRate: rate(
          summary.landing_success,
          summary.landing_success + summary.landing_failure
        ),
        spendRoas: "N/A",
      },
    },
  };
}
