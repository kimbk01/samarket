/**
 * 광고 통합 콘솔 읽기 (impl-spec §3 list · item) — 원장 행 DB 함수 `admin_ads_ledger_rows`(service_role) + 홈 배너(home_layout).
 * 새 계산 없음: 상태·광고주·결제·성과 칸은 원장 함수 값 그대로, 홈 배너만 TS 에서 같은 모양으로 붙인다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import { DELIVERY_BANNER_CREATIVE_READINESS } from "@/lib/stores/advertising/delivery-ad-banner-creative-readiness";
import {
  adsConsoleRowFromLedger,
  adsConsoleRowsFromHomeBanners,
  type AdsConsoleRowWithSource,
} from "@/lib/admin/ads-console/list-model";
import { adsConsoleKindsOfGroup } from "@/lib/admin/ads-console/kinds";
import type { AdsConsoleKind, AdsConsoleListFilter } from "@/lib/admin/ads-console/types";

export const ADS_CONSOLE_LEDGER_ROWS_RPC = "admin_ads_ledger_rows";
/** 한 번에 읽는 원장 행 상한 (PostgREST 최대 행 수 이하) — 넘으면 `truncated` */
export const ADS_CONSOLE_ROW_CAP = 1000;

const LEDGER_SELECT = [
  "family",
  "source_id",
  "kind",
  "ledger_domain",
  "ops",
  "status_tab",
  "at",
  "store_id",
  "location_key",
  "location_target",
  "location_target_name",
  "advertiser_type",
  "advertiser_id",
  "advertiser_name",
  "pay_currency",
  "pay_amount",
  "pay_status",
  "refund_amount",
  "impressions",
  "clicks",
  "start_at",
  "end_at",
  "paused_by",
  "title",
  "image_url",
  "destination",
  "priority",
  "delete_kind",
  "deleted",
  "linked_request_id",
  "linked_campaign_id",
  "ended_reason",
].join(", ");

/** 화면 도메인 → 원장 도메인 */
function ledgerDomainsOf(domain: AdsConsoleListFilter["domain"]): string[] | null {
  if (!domain) return null;
  if (domain === "common") return ["platform", "mypage"];
  return [domain];
}

/** 화면 상태 → 원장 상태 탭 */
function ledgerTabsOf(status: AdsConsoleListFilter["status"]): string[] | null {
  switch (status) {
    case "draft":
      return ["incomplete"];
    case "live":
      return ["live", "waiting"];
    case null:
    case undefined:
      return null;
    default:
      return [status];
  }
}

function ledgerArgs() {
  return {
    p_popup_winner_ids: [] as string[],
    p_pending_asset: DELIVERY_BANNER_CREATIVE_READINESS.pendingAssetPath,
    p_now: new Date().toISOString(),
    p_include_deleted: true,
  };
}

export type AdsConsoleLoadResult = {
  rows: AdsConsoleRowWithSource[];
  truncated: boolean;
  homeBannersFailed: boolean;
};

/**
 * 원장 + 홈 배너 읽기. DB 쪽에서 좁힐 수 있는 거름(종류·도메인·광고주·결제·상태)은 원장 함수 결과에 걸고,
 * 검색어·3일 안에 끝남은 화면 모델(`filterAdsConsoleRows`)이 건다.
 * `activeOrSinceIso` 를 주면 진행 중 상태 + 그 시각 이후 시작한 행만 (광고 현황).
 */
export async function loadAdsConsoleRows(
  sb: SupabaseClient,
  filter: AdsConsoleListFilter,
  opts?: { activeOrSinceIso?: string; language?: "ko" | "en" }
): Promise<AdsConsoleLoadResult> {
  const kinds: AdsConsoleKind[] | null = filter.kind
    ? [filter.kind]
    : filter.group
      ? adsConsoleKindsOfGroup(filter.group)
      : null;
  const ledgerKinds = kinds ? kinds.filter((k) => k !== "home_banner") : null;
  const wantHome = !kinds || kinds.includes("home_banner");
  const wantLedger = !ledgerKinds || ledgerKinds.length > 0;

  let rows: AdsConsoleRowWithSource[] = [];
  let truncated = false;
  if (wantLedger) {
    let q = sb.rpc(ADS_CONSOLE_LEDGER_ROWS_RPC, ledgerArgs()).select(LEDGER_SELECT);
    if (ledgerKinds) q = q.in("kind", ledgerKinds);
    const domains = ledgerDomainsOf(filter.domain);
    if (domains) q = q.in("ledger_domain", domains);
    if (filter.advertiserClass === "member") q = q.in("advertiser_type", ["member", "unknown"]);
    else if (filter.advertiserClass === "store") q = q.eq("advertiser_type", "store");
    else if (filter.advertiserClass === "operator") q = q.in("advertiser_type", ["operator", "event"]);
    if (filter.currency === "point") q = q.eq("pay_currency", "POINT");
    else if (filter.currency === "cash") q = q.eq("pay_currency", "BUSINESS_CASH");
    else if (filter.currency === "free") q = q.eq("pay_currency", "NONE");
    const tabs = ledgerTabsOf(filter.status);
    if (tabs) q = q.in("status_tab", tabs);
    if (opts?.activeOrSinceIso) {
      q = q.or(
        `status_tab.in.(pending,scheduled,live,waiting,paused,incomplete),start_at.gte.${opts.activeOrSinceIso}`
      );
    }
    const { data, error } = await q.order("at", { ascending: false }).range(0, ADS_CONSOLE_ROW_CAP - 1);
    if (error) throw new Error(error.message);
    const raw = (Array.isArray(data) ? data : []) as unknown as Record<string, unknown>[];
    truncated = raw.length >= ADS_CONSOLE_ROW_CAP;
    const now = Date.now();
    rows = raw.map((r) => adsConsoleRowFromLedger(r, now)).filter((r): r is AdsConsoleRowWithSource => r != null);
  }

  let homeBannersFailed = false;
  const homeAllowed =
    wantHome &&
    (!filter.domain || filter.domain === "common") &&
    (!filter.advertiserClass || filter.advertiserClass === "operator") &&
    (!filter.currency || filter.currency === "free");
  if (homeAllowed) {
    try {
      const layout = await loadHomeLayoutFromStore();
      // 저장값이 없으면(기본 구성) 운영 배너가 아니라 앱 기본값 — 목록에 넣지 않는다
      if (layout.source === "db") {
        rows = rows.concat(adsConsoleRowsFromHomeBanners(layout.config.banners, Date.now(), opts?.language ?? "ko"));
      }
    } catch (e) {
      homeBannersFailed = true;
      console.error("[ads-console] home banners read failed", e instanceof Error ? e.message : e);
    }
  }
  return { rows, truncated, homeBannersFailed };
}

/** 상세 한 건 (원장 행 또는 홈 배너) */
export async function loadAdsConsoleRow(
  sb: SupabaseClient,
  kind: AdsConsoleKind,
  id: string,
  language: "ko" | "en" = "ko"
): Promise<AdsConsoleRowWithSource | null> {
  if (kind === "home_banner") {
    const layout = await loadHomeLayoutFromStore();
    if (layout.source !== "db") return null;
    return adsConsoleRowsFromHomeBanners(layout.config.banners, Date.now(), language).find((r) => r.id === id) ?? null;
  }
  const { data, error } = await sb
    .rpc(ADS_CONSOLE_LEDGER_ROWS_RPC, ledgerArgs())
    .select(LEDGER_SELECT)
    .eq("kind", kind)
    .eq("source_id", id)
    .limit(1);
  if (error) throw new Error(error.message);
  const raw = (Array.isArray(data) ? data : []) as unknown as Record<string, unknown>[];
  return raw.length ? adsConsoleRowFromLedger(raw[0]) : null;
}

export type AdsConsoleHistoryEntry = {
  at: string;
  action: string;
  actorId: string | null;
  reason: string | null;
};

export type AdsConsoleMoneyEntry = {
  at: string;
  entryType: string;
  amount: number;
  currency: "point" | "cash";
};

/** 이력 (감사 기록 — 이 광고 id · 연결 신청/캠페인 id) */
export async function loadAdsConsoleHistory(sb: SupabaseClient, ids: string[]): Promise<AdsConsoleHistoryEntry[]> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return [];
  const { data, error } = await sb
    .from("audit_logs")
    .select("created_at, action, actor_id, after_json")
    .in("target_id", uniq)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) {
    console.error("[ads-console] history read failed", error.message);
    return [];
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => {
    const after = (r.after_json ?? null) as Record<string, unknown> | null;
    const reason = after && typeof after.reason === "string" ? after.reason : null;
    return {
      at: String(r.created_at ?? ""),
      action: String(r.action ?? ""),
      actorId: r.actor_id ? String(r.actor_id) : null,
      reason,
    };
  });
}

/** 신고 수 (피드 배너 신고 = reports target_type feed_ad · 캠페인 id) */
export async function loadAdsConsoleReportCount(sb: SupabaseClient, campaignId: string | null): Promise<number | null> {
  if (!campaignId) return null;
  const { count, error } = await sb
    .from("reports")
    .select("id", { count: "exact", head: true })
    .eq("target_type", "feed_ad")
    .eq("target_id", campaignId);
  if (error) {
    console.error("[ads-console] report count failed", error.message);
    return null;
  }
  return count ?? 0;
}

/** 결제·환불 기록 (포인트 원장 · 이 광고에 연결된 행) */
export async function loadAdsConsolePointMoney(sb: SupabaseClient, ids: string[]): Promise<AdsConsoleMoneyEntry[]> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return [];
  const ors = uniq.flatMap((id) => [`related_id.eq.${id}`, `related_id.like.*${id}*`]).join(",");
  const { data, error } = await sb
    .from("point_ledger")
    .select("created_at, entry_type, amount")
    .or(ors)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) {
    console.error("[ads-console] point money read failed", error.message);
    return [];
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    at: String(r.created_at ?? ""),
    entryType: String(r.entry_type ?? ""),
    amount: Number(r.amount ?? 0) || 0,
    currency: "point" as const,
  }));
}
