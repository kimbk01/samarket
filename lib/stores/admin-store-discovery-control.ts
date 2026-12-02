/**
 * Admin Discovery Control v1 — READ-ONLY projections over closed discovery authorities.
 *
 * IN: campaign monitor read (+ 거름) · per-store snapshot read (매장 심사 상세)
 * 플랫폼 감사 v3 §3-5 (2026-12-02): 평점 정책·공개 API 진단 조회는 매장 심사 상세와 중복이라 삭제.
 * OUT: ranking writer · sort editor · diversity toggle · pin/boost/ads · first_listed_at override
 *
 * Does not invent ranking/explain engines — reuses existing helpers only.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  STORE_DISCOVERY_CAMPAIGN_TABLE,
  isStoreDiscoveryCampaignActive,
  isStoreDiscoveryCampaignType,
  selectActiveStoreDiscoveryCampaignsForHome,
  type StoreDiscoveryCampaignAuthorityRow,
  type StoreDiscoveryCampaignType,
} from "@/lib/stores/store-discovery-campaign-authority";
import { isNewStoreSignal, NEW_STORE_WINDOW_DAYS } from "@/lib/stores/store-new-store-signal";
import {
  parseCommerceExtrasFromHoursJson,
  type StoreDeliveryFeeMode,
} from "@/lib/stores/store-commerce-extras";

export const ADMIN_STORE_DISCOVERY_CONTROL_V1 = "read_mostly_only" as const;

export type AdminStoreDiscoveryCampaignMonitorState =
  | "active"
  | "upcoming"
  | "expired"
  | "inactive";

export type AdminStoreDiscoveryCampaignMonitorInput = {
  isActive: boolean;
  startAt: string | null | undefined;
  endAt: string | null | undefined;
  nowMs?: number;
};

/**
 * Monitor classification for Admin Campaign Monitor (read-only).
 * Reuses active authority; adds upcoming/expired/inactive for ops visibility.
 */
export function classifyAdminStoreDiscoveryCampaignMonitorState(
  input: AdminStoreDiscoveryCampaignMonitorInput
): AdminStoreDiscoveryCampaignMonitorState {
  if (input.isActive !== true) return "inactive";
  const startMs = parseInstant(input.startAt);
  const endMs = parseInstant(input.endAt);
  if (startMs == null || endMs == null || !(endMs > startMs)) return "inactive";
  const nowMs = input.nowMs ?? Date.now();
  if (
    isStoreDiscoveryCampaignActive({
      isActive: true,
      startAt: input.startAt,
      endAt: input.endAt,
      nowMs,
    })
  ) {
    return "active";
  }
  if (startMs > nowMs) return "upcoming";
  if (endMs <= nowMs) return "expired";
  return "inactive";
}

export type AdminStoreDiscoveryCampaignMonitorRow = {
  id: string;
  store_id: string;
  store_name: string | null;
  campaign_type: StoreDiscoveryCampaignType;
  title: string;
  /** 수정 폼 프리필 — 누락 시 저장이 기존 본문을 지운다 */
  body_copy: string | null;
  start_at: string;
  end_at: string;
  is_active: boolean;
  /** 수정·비활성화 PATCH expected_updated_at (CAS, 409 stale_updated_at) */
  updated_at: string | null;
  computed_state: AdminStoreDiscoveryCampaignMonitorState;
};

export type AdminStoreDiscoveryCampaignsLoadResult = {
  ok: boolean;
  error?: string;
  now: string;
  campaigns: AdminStoreDiscoveryCampaignMonitorRow[];
  /** 서버 페이지 요청 때만 — DB 전체 건수 (count exact). */
  total?: number;
};

type CampaignDbRow = {
  id?: unknown;
  store_id?: unknown;
  campaign_type?: unknown;
  title?: unknown;
  body_copy?: unknown;
  start_at?: unknown;
  end_at?: unknown;
  is_active?: unknown;
  updated_at?: unknown;
};

/**
 * `page` 가 있으면 서버 페이지(R7 목록 표준): `range(offset, offset+limit-1)` + `total`(count exact) — 고정 상한 없음.
 * 없으면 예전 동작(최근 `limit`(기본 200, 최대 500)건).
 */
/** 플랫폼 감사 v3 §3-5 목록 거름 — 상태(진행/예정/종료/숨김 + 3일 안에 끝남) */
export const ADMIN_STORE_DISCOVERY_STATE_FILTERS = [
  "active",
  "upcoming",
  "expired",
  "inactive",
  "ending_soon",
] as const;
export type AdminStoreDiscoveryStateFilter = (typeof ADMIN_STORE_DISCOVERY_STATE_FILTERS)[number];

export type AdminStoreDiscoveryCampaignFilter = {
  /** 제목·매장 이름 */
  q?: string | null;
  state?: string | null;
  type?: string | null;
};

/** 「3일 안에 끝나는」 기준 (플랫폼 운영 홈 숫자 칸과 같음) */
export const ADMIN_STORE_DISCOVERY_ENDING_SOON_MS = 3 * 24 * 60 * 60 * 1000;

/** PostgREST or/ilike 문법 문자를 지운 검색어 */
function sanitizeDiscoverySearch(raw: string | null | undefined): string {
  return String(raw ?? "")
    .replace(/[%_,()*\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export async function loadAdminStoreDiscoveryCampaignMonitor(
  sb: SupabaseClient,
  opts?: {
    nowMs?: number;
    limit?: number;
    page?: { limit: number; offset: number };
    filter?: AdminStoreDiscoveryCampaignFilter;
  }
): Promise<AdminStoreDiscoveryCampaignsLoadResult> {
  const nowMs = opts?.nowMs ?? Date.now();
  const limit = Math.min(Math.max(opts?.limit ?? 200, 1), 500);
  const page = opts?.page ?? null;
  const filter = opts?.filter ?? {};
  try {
    let base = sb
      .from(STORE_DISCOVERY_CAMPAIGN_TABLE)
      .select(
        "id, store_id, campaign_type, title, body_copy, start_at, end_at, is_active, updated_at",
        page ? { count: "exact" } : undefined
      );
    const nowIso = new Date(nowMs).toISOString();
    const state = String(filter.state ?? "").trim();
    if (state === "inactive") base = base.eq("is_active", false);
    else if (state === "active") base = base.eq("is_active", true).lte("start_at", nowIso).gt("end_at", nowIso);
    else if (state === "upcoming") base = base.eq("is_active", true).gt("start_at", nowIso);
    else if (state === "expired") base = base.eq("is_active", true).lte("end_at", nowIso);
    else if (state === "ending_soon") {
      base = base
        .eq("is_active", true)
        .lte("start_at", nowIso)
        .gt("end_at", nowIso)
        .lte("end_at", new Date(nowMs + ADMIN_STORE_DISCOVERY_ENDING_SOON_MS).toISOString());
    }
    const type = String(filter.type ?? "").trim();
    if (type && isStoreDiscoveryCampaignType(type)) base = base.eq("campaign_type", type);
    const q = sanitizeDiscoverySearch(filter.q);
    if (q) {
      const { data: matchedStores } = await sb
        .from("stores")
        .select("id")
        .ilike("store_name", `%${q}%`)
        .limit(200);
      const storeIdsByName = ((matchedStores ?? []) as Array<{ id?: unknown }>)
        .map((r) => String(r.id ?? "").trim())
        .filter(Boolean);
      base =
        storeIdsByName.length > 0
          ? base.or(`title.ilike.%${q}%,store_id.in.(${storeIdsByName.join(",")})`)
          : base.ilike("title", `%${q}%`);
    }
    base = base.order("end_at", { ascending: state === "ending_soon" });
    const { data, error, count } = page
      ? await base.order("id", { ascending: false }).range(page.offset, page.offset + page.limit - 1)
      : await base.limit(limit);
    if (error) {
      return {
        ok: false,
        error: "campaigns_load_error",
        now: new Date(nowMs).toISOString(),
        campaigns: [],
      };
    }
    const rows = (data ?? []) as CampaignDbRow[];
    const storeIds = [
      ...new Set(rows.map((r) => String(r.store_id ?? "").trim()).filter(Boolean)),
    ];
    const nameById = new Map<string, string | null>();
    if (storeIds.length > 0) {
      const { data: stores } = await sb.from("stores").select("id, store_name").in("id", storeIds);
      for (const s of (stores ?? []) as Array<{ id?: unknown; store_name?: unknown }>) {
        const sid = String(s.id ?? "").trim();
        if (!sid) continue;
        const name = String(s.store_name ?? "").trim();
        nameById.set(sid, name || null);
      }
    }

    const campaigns: AdminStoreDiscoveryCampaignMonitorRow[] = [];
    for (const raw of rows) {
      const id = String(raw.id ?? "").trim();
      const storeId = String(raw.store_id ?? "").trim();
      const title = String(raw.title ?? "").trim();
      const startAt = String(raw.start_at ?? "").trim();
      const endAt = String(raw.end_at ?? "").trim();
      if (!id || !storeId || !title || !startAt || !endAt) continue;
      if (!isStoreDiscoveryCampaignType(raw.campaign_type)) continue;
      const isActive = raw.is_active === true;
      campaigns.push({
        id,
        store_id: storeId,
        store_name: nameById.get(storeId) ?? null,
        campaign_type: raw.campaign_type,
        title,
        body_copy:
          raw.body_copy == null ? null : String(raw.body_copy).trim() ? String(raw.body_copy).trim() : null,
        start_at: startAt,
        end_at: endAt,
        is_active: isActive,
        updated_at:
          typeof raw.updated_at === "string" && raw.updated_at.trim() ? raw.updated_at : null,
        computed_state: classifyAdminStoreDiscoveryCampaignMonitorState({
          isActive,
          startAt,
          endAt,
          nowMs,
        }),
      });
    }

    return {
      ok: true,
      now: new Date(nowMs).toISOString(),
      campaigns,
      ...(page ? { total: count ?? campaigns.length } : {}),
    };
  } catch {
    return {
      ok: false,
      error: "campaigns_load_error",
      now: new Date(nowMs).toISOString(),
      campaigns: [],
    };
  }
}

export type AdminStoreDiscoveryActiveCampaignSummary = {
  id: string;
  campaign_type: StoreDiscoveryCampaignType;
  title: string;
  start_at: string;
  end_at: string;
} | null;

export type AdminStoreDiscoverySnapshot = {
  store_id: string;
  store_name: string | null;
  first_listed_at: string | null;
  new_store_qualifying_now: boolean;
  new_store_window_days: typeof NEW_STORE_WINDOW_DAYS;
  delivery_fee_mode: StoreDeliveryFeeMode | null;
  delivery_fee_strike_reference_php: number | null;
  active_discovery_campaign: AdminStoreDiscoveryActiveCampaignSummary;
};

export type AdminStoreDiscoverySnapshotLoadResult = {
  ok: boolean;
  error?: string;
  snapshot: AdminStoreDiscoverySnapshot | null;
};

export async function loadAdminStoreDiscoverySnapshot(
  sb: SupabaseClient,
  storeId: string,
  opts?: { nowMs?: number }
): Promise<AdminStoreDiscoverySnapshotLoadResult> {
  const id = String(storeId ?? "").trim();
  if (!id) return { ok: false, error: "missing_store_id", snapshot: null };
  const nowMs = opts?.nowMs ?? Date.now();

  try {
    const { data: store, error: storeErr } = await sb
      .from("stores")
      .select("id, store_name, first_listed_at, business_hours_json")
      .eq("id", id)
      .maybeSingle();
    if (storeErr) return { ok: false, error: "store_load_error", snapshot: null };
    if (!store) return { ok: false, error: "store_not_found", snapshot: null };

    const row = store as {
      id?: unknown;
      store_name?: unknown;
      first_listed_at?: unknown;
      business_hours_json?: unknown;
    };
    const firstListedAt =
      typeof row.first_listed_at === "string" && row.first_listed_at.trim()
        ? row.first_listed_at
        : null;
    const extras = parseCommerceExtrasFromHoursJson(row.business_hours_json);

    const campaignLoad = await loadStoreCampaignsForSnapshot(sb, id, nowMs);
    if (campaignLoad.error) {
      return { ok: false, error: campaignLoad.error, snapshot: null };
    }
    const picked = campaignLoad.byStoreId.get(id);
    const activeCampaign: AdminStoreDiscoveryActiveCampaignSummary = picked
      ? {
          id: picked.id,
          campaign_type: picked.campaignType,
          title: picked.title,
          start_at: picked.startAt,
          end_at: picked.endAt,
        }
      : null;

    return {
      ok: true,
      snapshot: {
        store_id: id,
        store_name: String(row.store_name ?? "").trim() || null,
        first_listed_at: firstListedAt,
        new_store_qualifying_now: isNewStoreSignal({ firstListedAt, nowMs }),
        new_store_window_days: NEW_STORE_WINDOW_DAYS,
        delivery_fee_mode: extras.deliveryFeeMode,
        delivery_fee_strike_reference_php: extras.deliveryFeeStrikeReferencePhp,
        active_discovery_campaign: activeCampaign,
      },
    };
  } catch {
    return { ok: false, error: "store_load_error", snapshot: null };
  }
}

async function loadStoreCampaignsForSnapshot(
  sb: SupabaseClient,
  storeId: string,
  nowMs: number
): Promise<{
  byStoreId: Map<string, StoreDiscoveryCampaignAuthorityRow>;
  error?: string;
}> {
  const nowIso = new Date(nowMs).toISOString();
  try {
    const { data, error } = await sb
      .from(STORE_DISCOVERY_CAMPAIGN_TABLE)
      .select("id, store_id, campaign_type, title, body_copy, start_at, end_at, is_active")
      .eq("store_id", storeId)
      .eq("is_active", true)
      .lte("start_at", nowIso)
      .gt("end_at", nowIso);
    if (error) return { byStoreId: new Map(), error: "campaigns_load_error" };
    const authorityRows: StoreDiscoveryCampaignAuthorityRow[] = [];
    for (const raw of (data ?? []) as CampaignDbRow[]) {
      const cid = String(raw.id ?? "").trim();
      const sid = String(raw.store_id ?? "").trim();
      const title = String(raw.title ?? "").trim();
      const startAt = String(raw.start_at ?? "").trim();
      const endAt = String(raw.end_at ?? "").trim();
      if (!cid || !sid || !title || !startAt || !endAt) continue;
      if (!isStoreDiscoveryCampaignType(raw.campaign_type)) continue;
      const bodyRaw = raw.body_copy;
      authorityRows.push({
        id: cid,
        storeId: sid,
        campaignType: raw.campaign_type,
        title,
        bodyCopy:
          bodyRaw == null ? null : String(bodyRaw).trim() ? String(bodyRaw).trim() : null,
        startAt,
        endAt,
        isActive: raw.is_active === true,
      });
    }
    return {
      byStoreId: selectActiveStoreDiscoveryCampaignsForHome(authorityRows, [storeId], nowMs),
    };
  } catch {
    return { byStoreId: new Map(), error: "campaigns_load_error" };
  }
}

/** Optional diagnostics — existing public API meta keys only (no explain engine). */
function parseInstant(value: string | null | undefined): number | null {
  if (value == null) return null;
  const t = String(value).trim();
  if (!t) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}
