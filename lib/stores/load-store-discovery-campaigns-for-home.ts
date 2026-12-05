import type { SupabaseClient } from "@supabase/supabase-js";
import {
  STORE_DISCOVERY_CAMPAIGN_TABLE,
  isStoreDiscoveryCampaignType,
  selectActiveStoreDiscoveryCampaignsForHome,
  type StoreDiscoveryCampaignAuthorityRow,
} from "@/lib/stores/store-discovery-campaign-authority";

export type StoreDiscoveryCampaignHomeLoadStatus = "ok" | "error";

export type StoreDiscoveryCampaignHomeLoadResult = {
  status: StoreDiscoveryCampaignHomeLoadStatus;
  /** One active campaign per candidate store (deterministic). Empty when ok+none or error. */
  byStoreId: Map<string, StoreDiscoveryCampaignAuthorityRow>;
};

export type StoreDiscoveryCampaignHomePayload = {
  id: string;
  campaignType: StoreDiscoveryCampaignAuthorityRow["campaignType"];
  title: string;
  bodyCopy: string | null;
  startAt: string;
  endAt: string;
};

export function mapDiscoveryCampaignHomePayload(
  row: StoreDiscoveryCampaignAuthorityRow
): StoreDiscoveryCampaignHomePayload {
  return {
    id: row.id,
    campaignType: row.campaignType,
    title: row.title,
    bodyCopy: row.bodyCopy,
    startAt: row.startAt,
    endAt: row.endAt,
  };
}

/** W — refresh campaign attachment on cached home-feed rows (writer freshness; ranking unchanged). */
export async function attachDiscoveryCampaignsToHomeFeedStores<
  T extends { id: string; discoveryCampaign?: StoreDiscoveryCampaignHomePayload | null },
>(sb: SupabaseClient, stores: readonly T[]): Promise<{ stores: T[]; status: StoreDiscoveryCampaignHomeLoadStatus }> {
  const ids = stores.map((s) => s.id);
  const load = await loadActiveStoreDiscoveryCampaignsForHome(sb, ids);
  const out = stores.map((s) => {
    const row = load.byStoreId.get(s.id);
    return {
      ...s,
      discoveryCampaign: row ? mapDiscoveryCampaignHomePayload(row) : null,
    };
  });
  return { stores: out, status: load.status };
}

type DbRow = {
  id?: unknown;
  store_id?: unknown;
  campaign_type?: unknown;
  title?: unknown;
  body_copy?: unknown;
  start_at?: unknown;
  end_at?: unknown;
  is_active?: unknown;
};

function parseDbRow(raw: DbRow): StoreDiscoveryCampaignAuthorityRow | null {
  const id = String(raw.id ?? "").trim();
  const storeId = String(raw.store_id ?? "").trim();
  const campaignType = raw.campaign_type;
  const title = String(raw.title ?? "").trim();
  const startAt = String(raw.start_at ?? "").trim();
  const endAt = String(raw.end_at ?? "").trim();
  if (!id || !storeId || !title || !startAt || !endAt) return null;
  if (!isStoreDiscoveryCampaignType(campaignType)) return null;
  const bodyRaw = raw.body_copy;
  const bodyCopy =
    bodyRaw == null ? null : String(bodyRaw).trim() ? String(bodyRaw).trim() : null;
  return {
    id,
    storeId,
    campaignType,
    title,
    bodyCopy,
    startAt,
    endAt,
    isActive: raw.is_active === true,
  };
}

/**
 * P1-D B2 — HOME batch load.
 * Scope: candidate storeIds only (no unbounded table scan).
 * Query failure => status=error + empty map (HOME must survive).
 */
export async function loadActiveStoreDiscoveryCampaignsForHome(
  sb: SupabaseClient,
  candidateStoreIds: readonly string[],
  opts?: { nowMs?: number }
): Promise<StoreDiscoveryCampaignHomeLoadResult> {
  const ids = [
    ...new Set(candidateStoreIds.map((id) => String(id).trim()).filter(Boolean)),
  ];
  if (ids.length === 0) {
    return { status: "ok", byStoreId: new Map() };
  }

  const nowMs = opts?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  try {
    const { data, error } = await sb
      .from(STORE_DISCOVERY_CAMPAIGN_TABLE)
      .select("id, store_id, campaign_type, title, body_copy, start_at, end_at, is_active")
      .in("store_id", ids)
      .eq("is_active", true)
      .lte("start_at", nowIso)
      .gt("end_at", nowIso);

    if (error) {
      console.error("[loadActiveStoreDiscoveryCampaignsForHome]", error.message);
      return { status: "error", byStoreId: new Map() };
    }

    const parsed: StoreDiscoveryCampaignAuthorityRow[] = [];
    for (const raw of data ?? []) {
      const row = parseDbRow(raw as DbRow);
      if (row) parsed.push(row);
    }

    return {
      status: "ok",
      byStoreId: selectActiveStoreDiscoveryCampaignsForHome(parsed, ids, nowMs),
    };
  } catch (e) {
    console.error("[loadActiveStoreDiscoveryCampaignsForHome]", e);
    return { status: "error", byStoreId: new Map() };
  }
}


/**
 * 매장 홈 부가 정보 공유 캐시(공개 콘텐츠 공유 캐시 3단계)용 — **아직 끝나지 않은** 켜진 캠페인 전부(모든 매장).
 * 시작 전 캠페인도 담는다: 시작·끝 판정은 요청마다 `selectActiveStoreDiscoveryCampaignsForHome(rows, ids, now)` 가 한다.
 * 오류는 던진다(공유 캐시가 실패를 저장하지 않게).
 */
export async function loadNotEndedStoreDiscoveryCampaignRows(
  sb: SupabaseClient,
  nowMs: number = Date.now()
): Promise<StoreDiscoveryCampaignAuthorityRow[]> {
  /** 한 응답 상한(1000행)을 넘을 수 있어 나눠 읽는다 — 다 못 읽으면 던져 일부만 캐시하지 않는다(재감사 2026-12-06) */
  const PAGE = 1000;
  const out: StoreDiscoveryCampaignAuthorityRow[] = [];
  for (let page = 0; page < 100; page += 1) {
    const from = page * PAGE;
    const { data, error } = await sb
      .from(STORE_DISCOVERY_CAMPAIGN_TABLE)
      .select("id, store_id, campaign_type, title, body_copy, start_at, end_at, is_active")
      .eq("is_active", true)
      .gt("end_at", new Date(nowMs).toISOString())
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message || "store_discovery_campaign_rows_failed");
    const rows = (data ?? []) as DbRow[];
    for (const raw of rows) {
      const row = parseDbRow(raw);
      if (row) out.push(row);
    }
    if (rows.length < PAGE) return out;
  }
  throw new Error("store_discovery_campaign_rows_too_many");
}
