/**
 * 광고 통합 콘솔 읽기 (impl-spec §3 list · item) — 원장 행 DB 함수 `admin_ads_ledger_rows`(service_role) + 홈 배너(home_layout).
 * 새 계산 없음: 상태·광고주·결제·성과 칸은 원장 함수 값 그대로, 홈 배너만 TS 에서 같은 모양으로 붙인다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import { DELIVERY_BANNER_CREATIVE_READINESS } from "@/lib/stores/advertising/delivery-ad-banner-creative-readiness";
import {
  ADS_CONSOLE_EVENT_INLINE_NOT_SERVED,
  adsConsoleRowFromLedger,
  adsConsoleRowsFromHomeBanners,
  type AdsConsoleRowWithSource,
} from "@/lib/admin/ads-console/list-model";
import {
  ADS_LEDGER_SINGLE_SURFACE_DOMAIN,
  ADS_LEDGER_SURFACE_SCOPED_KINDS,
  adsConsoleKindsOfGroup,
} from "@/lib/admin/ads-console/kinds";
import { ADS_CONSOLE_KIND_CAPS } from "@/lib/admin/ads-console/action-matrix";
import { ADMIN_AD_DELETE_KINDS } from "@/lib/admin/access/admin-ads-authority";
import { ADS_LEDGER_KINDS } from "@/lib/admin/ads-ledger/ad-ledger-presentation";
import { ADMIN_DELIVERY_AD_PRODUCTS } from "@/lib/stores/advertising/admin-delivery-ad-contract";
import {
  CASH_AD_ENTRY_KINDS,
  POINT_AD_ENTRY_TYPES,
  POINT_AD_RELATED_TYPES,
  cashAdRef,
} from "@/lib/admin/ads-console/c2/payments-model";
import type { AdsConsoleKind, AdsConsoleListFilter } from "@/lib/admin/ads-console/types";

export const ADS_CONSOLE_LEDGER_ROWS_RPC = "admin_ads_ledger_rows";
/** 한 건 원장 행 (20271201130000) — 원천 표마다 id 로 먼저 좁힌다. DB 적용 전이면 위 전체 함수로 되돌아간다. */
export const ADS_CONSOLE_LEDGER_ROW_RPC = "admin_ads_ledger_row";
/** 한 번에 읽는 원장 행 상한 (PostgREST 최대 행 수 이하) — 넘으면 `truncated` */
export const ADS_CONSOLE_ROW_CAP = 1000;

const LEDGER_SELECT = [
  "family",
  "source_id",
  "kind",
  "ledger_domain",
  // 어드민 감사 6단계: 노출 위치 하나로 서비스가 정해지는 운영 팝업·당겨서 새로고침 (`adsConsoleDomainOfLedgerRow`)
  "popup_surfaces",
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

/**
 * 화면 도메인 → 원장 거름 (PostgREST `or` 조건 한 덩이 · 어드민 감사 6단계).
 * 원장 도메인 그대로 + 운영 팝업·당겨서 새로고침 중 원장이 platform 으로 준 행의 노출 위치가 TRADE·DELIVERY 하나면 그 서비스
 * (`adsConsoleDomainOfLedgerRow` 와 같은 규칙 — 목록 행 도메인과 거름이 같은 행을 고른다). 공통 = 그 행을 뺀 platform·mypage.
 * 원장 함수가 나중에 그 행을 trade·delivery 로 주게 바뀌어도 첫 칸(ledger_domain.eq.<도메인>)으로 같은 결과.
 */
export function ledgerDomainOrFilter(domain: AdsConsoleListFilter["domain"]): string | null {
  if (!domain) return null;
  const kinds = `kind.in.(${ADS_LEDGER_SURFACE_SCOPED_KINDS.join(",")})`;
  const single = Object.entries(ADS_LEDGER_SINGLE_SURFACE_DOMAIN);
  if (domain === "common") {
    return `ledger_domain.eq.mypage,and(ledger_domain.eq.platform,or(kind.not.in.(${ADS_LEDGER_SURFACE_SCOPED_KINDS.join(",")}),popup_surfaces.not.in.(${single
      .map(([surface]) => surface)
      .join(",")})))`;
  }
  const surface = single.find(([, d]) => d === domain)?.[0];
  if (!surface) return `ledger_domain.eq.${domain}`;
  return `ledger_domain.eq.${domain},and(ledger_domain.eq.platform,${kinds},popup_surfaces.eq.${surface})`;
}

/**
 * 이벤트 INLINE 피드 배너(feed_event) — 전체 원장 함수(`admin_ads_ledger_rows`, 옛 함수 · 바꾸지 않음)는 status_tab 을
 * 노출 중 등으로 주지만, 한 건 함수(20271201130000)와 화면 행(`adsConsoleRowFromLedger`)은 「종료 · 노출 안 함」이다.
 * 상태 거름은 화면 상태로 맞춘다: 종료 = 종료 탭 + 삭제 안 된 feed_event 전부 · 그 밖 상태 = 삭제 안 된 feed_event 제외.
 */
export const ADS_CONSOLE_EVENT_INLINE_KIND = "feed_event" as const;

/** 상태 거름 → PostgREST `or` 조건 (탭 목록이 없으면 null = 거름 없음) */
export function ledgerStatusOrFilter(status: AdsConsoleListFilter["status"]): string | null {
  const tabs = ledgerTabsOf(status);
  if (!tabs) return null;
  const inTabs = `status_tab.in.(${tabs.join(",")})`;
  if (status === "ended") return `${inTabs},and(kind.eq.${ADS_CONSOLE_EVENT_INLINE_KIND},deleted.eq.false)`;
  return inTabs;
}

/**
 * 상태 묶음 거름(설계 v4 §6-2) → PostgREST `or` 조건. 진행 중 = 승인 대기·예약·노출 중·일시중지
 * (+ 검토 요청된 운영 팝업·당겨서 새로고침 초안 — `applyPopupReviewPending` 이 승인 대기로 바꾼 뒤 화면 모델이 다시 거른다) ·
 * 종료·반려 = 종료·반려 탭 + 삭제 안 된 이벤트 INLINE 피드 배너 · 삭제됨 = 삭제 탭.
 */
export function ledgerStatusGroupOrFilter(group: AdsConsoleListFilter["statusGroup"]): string | null {
  if (group === "active") return "status_tab.in.(pending,scheduled,live,waiting,paused),and(kind.in.(popup_admin,ptr),status_tab.eq.incomplete)";
  if (group === "closed") return `status_tab.in.(ended,rejected),and(kind.eq.${ADS_CONSOLE_EVENT_INLINE_KIND},deleted.eq.false)`;
  if (group === "deleted") return "status_tab.eq.deleted";
  return null;
}

/** 승인을 받는 종류 (판정 표 5-2 「승인」 칸) — 승인 대기 화면은 이 종류의 승인 대기 행만 읽는다 */
export const ADS_CONSOLE_APPROVAL_KINDS: readonly AdsConsoleKind[] = (
  Object.keys(ADS_CONSOLE_KIND_CAPS) as AdsConsoleKind[]
).filter((k) => ADS_CONSOLE_KIND_CAPS[k].approval);
/**
 * 승인 대기 후보 행 조건 — 원장 승인 대기 탭 + 운영 팝업·당겨서 새로고침 초안(검토 요청은 원장이 초안으로 내보냄 ·
 * `applyPopupReviewPending` 이 검토 요청 id 만 승인 대기로 바꾼다). 진행 중 전체를 읽고 자르는 대신 이 행만 읽는다.
 */
export const ADS_CONSOLE_APPROVAL_QUEUE_OR = "status_tab.eq.pending,and(kind.in.(popup_admin,ptr),status_tab.eq.incomplete)";

/** `or` 조건 여러 개 → 하나 (`or` 매개변수를 한 번만 보낸다 · 여러 개면 and(or(..),or(..))) */
export function combineLedgerOrFilters(ors: readonly string[]): string | null {
  if (!ors.length) return null;
  if (ors.length === 1) return ors[0];
  return `and(${ors.map((o) => `or(${o})`).join(",")})`;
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
  opts?: { activeOrSinceIso?: string; language?: "ko" | "en"; approvalQueue?: boolean }
): Promise<AdsConsoleLoadResult> {
  const baseKinds: AdsConsoleKind[] | null = filter.kind
    ? [filter.kind]
    : filter.group
      ? adsConsoleKindsOfGroup(filter.group)
      : null;
  const kinds: AdsConsoleKind[] | null = opts?.approvalQueue
    ? (baseKinds ?? [...ADS_CONSOLE_APPROVAL_KINDS]).filter((k) => ADS_CONSOLE_APPROVAL_KINDS.includes(k))
    : baseKinds;
  const ledgerKinds = kinds ? kinds.filter((k) => k !== "home_banner") : null;
  const wantHome = !kinds || kinds.includes("home_banner");
  const wantLedger = !ledgerKinds || ledgerKinds.length > 0;

  let rows: AdsConsoleRowWithSource[] = [];
  let truncated = false;
  if (wantLedger) {
    let q = sb.rpc(ADS_CONSOLE_LEDGER_ROWS_RPC, ledgerArgs()).select(LEDGER_SELECT);
    if (ledgerKinds) q = q.in("kind", ledgerKinds);
    if (filter.advertiserClass === "member") q = q.in("advertiser_type", ["member", "unknown"]);
    else if (filter.advertiserClass === "store") q = q.eq("advertiser_type", "store");
    else if (filter.advertiserClass === "operator") q = q.in("advertiser_type", ["operator", "event"]);
    if (filter.currency === "point") q = q.eq("pay_currency", "POINT");
    else if (filter.currency === "cash") q = q.eq("pay_currency", "BUSINESS_CASH");
    else if (filter.currency === "free") q = q.eq("pay_currency", "NONE");
    const ors: string[] = [];
    const domainOr = ledgerDomainOrFilter(filter.domain);
    if (domainOr) ors.push(domainOr);
    const statusOr = ledgerStatusOrFilter(filter.status);
    if (statusOr) ors.push(statusOr);
    else {
      const groupOr = ledgerStatusGroupOrFilter(filter.statusGroup);
      if (groupOr) ors.push(groupOr);
    }
    if (opts?.approvalQueue) ors.push(ADS_CONSOLE_APPROVAL_QUEUE_OR);
    if (opts?.activeOrSinceIso) {
      ors.push(`status_tab.in.(pending,scheduled,live,waiting,paused,incomplete),start_at.gte.${opts.activeOrSinceIso}`);
    }
    const orFilter = combineLedgerOrFilters(ors);
    if (orFilter) q = q.or(orFilter);
    const { data, error } = await q.order("at", { ascending: false }).range(0, ADS_CONSOLE_ROW_CAP - 1);
    if (error) throw new Error(error.message);
    const raw = (Array.isArray(data) ? data : []) as unknown as Record<string, unknown>[];
    truncated = raw.length >= ADS_CONSOLE_ROW_CAP;
    const now = Date.now();
    rows = raw.map((r) => adsConsoleRowFromLedger(r, now)).filter((r): r is AdsConsoleRowWithSource => r != null);
    // 이벤트 INLINE 피드 배너는 화면에서 「종료 · 노출 안 함」 — 상태 거름이 종료가 아니면 빼서 거름 결과와 맞춘다
    // (종료 거름은 위 `ledgerStatusOrFilter` 가 원장 탭과 상관없이 넣는다)
    if ((filter.status && filter.status !== "ended") || (!filter.status && filter.statusGroup && filter.statusGroup !== "closed")) {
      rows = rows.filter((r) => r.endedReason !== ADS_CONSOLE_EVENT_INLINE_NOT_SERVED);
    }
  }

  let homeBannersFailed = false;
  const homeAllowed =
    wantHome &&
    !opts?.approvalQueue &&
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
  if (!UUID_RE.test(id)) return null;
  const single = await sb
    .rpc(ADS_CONSOLE_LEDGER_ROW_RPC, {
      p_kind: kind,
      p_id: id,
      p_popup_winner_ids: [] as string[],
      p_pending_asset: DELIVERY_BANNER_CREATIVE_READINESS.pendingAssetPath,
      p_now: new Date().toISOString(),
    })
    .select(LEDGER_SELECT)
    .limit(1);
  if (!single.error) {
    const raw = (Array.isArray(single.data) ? single.data : []) as unknown as Record<string, unknown>[];
    return raw.length ? adsConsoleRowFromLedger(raw[0]) : null;
  }
  if (!isMissingRpcError(single.error)) throw new Error(single.error.message);
  // 한 건 함수가 아직 운영 DB 에 없음 (배포가 DB 적용보다 먼저) — 예전 경로(전체 원장 → 거름)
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

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** PostgREST 함수 없음(PGRST202) · Postgres 함수 없음(42883) */
export function isMissingRpcError(e: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!e) return false;
  return e.code === "PGRST202" || e.code === "42883";
}

export type AdsConsoleHistoryEntry = {
  at: string;
  action: string;
  actorId: string | null;
  /** 처리자 닉네임 (profiles) — 없으면 null → 화면 「처리자 확인 못 함」 */
  actorName: string | null;
  reason: string | null;
};

export type AdsConsoleMoneyEntry = {
  at: string;
  entryType: string;
  amount: number;
  currency: "point" | "cash";
};

/**
 * 광고 감사 기록의 target_type 전부 — `audit_logs_target_idx (target_type, target_id, created_at)` 를 타도록
 * target_id 만이 아니라 target_type 도 함께 건다. 쓰는 곳(코드·마이그레이션 원문):
 * - `ad:<kind>` — admin_ad_delete/undelete(20271107210001 · 삭제 종류) · admin_ad_sanction_record(20271201120000 · 원장 종류) ·
 *   admin_promotion_extend_free/set_end(`ad:trade_promotion`·`ad:community_promotion`) · admin_ad_delete_extra(`ad:popup_owner_request`) ·
 *   admin_platform_popup_owner_end_with_refund(`ad:popup_owner`) · 인트로(`ad:intro`)
 * - `feed_ad_request` · `feed_ad_campaign` — 피드 배너 수명 함수(20271105100000 · 20271107200002 · 20271127110000) ·
 *   feed-ad-admin-actions · admin-reject-feed-ad-request · dispatch-ads-console-action
 * - `community_promotion_order`(20271105100200 · 20271105100300) · `trade_promotion_order`(20270522120400)
 * - `platform_popup_campaign` · `platform_popup_owner_request` — lib/platform-popup/*
 * - `advertising:<family>` — persistAdvertisingAdminMemo(workspace-memo-gate) · `delivery_ad_<product>` — 배달 광고 조치 메모
 * - `admin_banner` — 내정보 배너 노출 시작·일시중지·재개·종료(app/api/admin/banners/[id] · 조치 API 가 PATCH 로 보냄)
 * - `launch_intro_creative` — 인트로 소재 일시중지·재개·삭제(app/api/admin/launch-intro/pool/[creativeId]) ·
 *   `launch_intro` — 인트로 게시(app/api/admin/launch-intro/publish)
 * 조치 API(`dispatch-ads-console-action.ts`)가 부르는 처리기의 기록 이름이 빠지면 이력이 비어 보인다 —
 * 시험(ads-console-audit-target-types.test.ts)이 처리기 원문의 기록 이름을 모두 이 목록과 대조한다.
 */
const AD_FAMILY_MEMO_TYPES = [
  "boost_community",
  "boost_trade",
  "feed_banner",
  "delivery_banner",
  "delivery_sponsored",
  "platform_popup_request",
  "platform_popup_campaign",
] as const;
export const ADS_CONSOLE_AUDIT_TARGET_TYPES: readonly string[] = [
  ...new Set([
    ...ADMIN_AD_DELETE_KINDS.map((k) => `ad:${k}`),
    ...ADS_LEDGER_KINDS.map((k) => `ad:${k}`),
    "feed_ad_request",
    "feed_ad_campaign",
    "community_promotion_order",
    "trade_promotion_order",
    "platform_popup_campaign",
    "platform_popup_owner_request",
    // 매장 팝업 신청(캠페인 전) 삭제·되살리기 (`admin_ad_delete_extra` · 20271201140000)
    "ad:popup_owner_request",
    ...AD_FAMILY_MEMO_TYPES.map((f) => `advertising:${f}`),
    ...ADMIN_DELIVERY_AD_PRODUCTS.map((p) => `delivery_ad_${p}`),
    "admin_banner",
    "launch_intro_creative",
    "launch_intro",
  ]),
];

/** 이력 (감사 기록 — 이 광고 id · 연결 신청/캠페인 id) */
export async function loadAdsConsoleHistory(sb: SupabaseClient, ids: string[]): Promise<AdsConsoleHistoryEntry[]> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return [];
  const { data, error } = await sb
    .from("audit_logs")
    .select("created_at, action, actor_id, after_json")
    .in("target_type", [...ADS_CONSOLE_AUDIT_TARGET_TYPES])
    .in("target_id", uniq)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) {
    console.error("[ads-console] history read failed", error.message);
    return [];
  }
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  // 처리자 이름 — 이력 30줄의 처리자를 한 번에 (N+1 없음)
  const actorIds = [...new Set(rows.map((r) => (r.actor_id ? String(r.actor_id) : "")).filter(Boolean))];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: profs, error: pErr } = await sb.from("profiles").select("id, nickname").in("id", actorIds);
    if (pErr) console.error("[ads-console] history actor names failed", pErr.message);
    for (const p of (profs ?? []) as Array<{ id?: string; nickname?: string | null }>) {
      if (p.id && p.nickname) names.set(String(p.id), String(p.nickname));
    }
  }
  return rows.map((r) => {
    const after = (r.after_json ?? null) as Record<string, unknown> | null;
    const reason = after && typeof after.reason === "string" ? after.reason : null;
    const actorId = r.actor_id ? String(r.actor_id) : null;
    return {
      at: String(r.created_at ?? ""),
      action: String(r.action ?? ""),
      actorId,
      actorName: actorId ? (names.get(actorId) ?? null) : null,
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

/** 포인트 원장에서 광고 id 가 들어가는 related_id 꼴 (마이그레이션 원문 · payments-model 머리말) */
function pointRelatedIdForms(id: string): { exact: string[]; prefixes: string[] } {
  return {
    exact: [id, `hold:${id}`, `capture:${id}`, `hold_insert_fail_release:${id}`, `feed-ad-end-refund:${id}`],
    prefixes: [`renew:${id}:`, `renew-refund:${id}:`],
  };
}

const POINT_LEDGER_MONEY_SELECT = "created_at, entry_type, amount, related_type, related_id";

/**
 * 결제·환불 기록 (포인트 원장 · 이 광고에 연결된 행).
 * 광고주 회원(`user_id`)으로 먼저 좁혀 `idx_point_ledger_user_created_at` 를 타고, related_id 는 실제로 쓰는 꼴만 맞춘다
 * (예전: 앞 와일드카드 LIKE OR → 표 전체 훑기). 보류 해제·보상(`release:`·`compensate:<보류 id>`)은 보류 표 id 로 찾는다.
 * 광고주 회원을 모르면(신청 기록 없는 회원 캠페인) 읽지 않는다.
 */
export async function loadAdsConsolePointMoney(
  sb: SupabaseClient,
  ids: string[],
  advertiserUserId: string | null
): Promise<AdsConsoleMoneyEntry[]> {
  const uniq = [...new Set(ids.filter((x) => UUID_RE.test(x)))];
  if (!uniq.length || !advertiserUserId || !UUID_RE.test(advertiserUserId)) return [];
  const [feedHolds, promoHolds] = await Promise.all([
    sb.from("feed_ad_point_holds").select("id").in("request_id", uniq).limit(20),
    sb.from("promotion_point_holds").select("id").in("promotion_order_id", uniq).limit(20),
  ]);
  const holdIds = [
    ...((feedHolds.data ?? []) as Array<{ id: string }>).map((h) => String(h.id)),
    ...((promoHolds.data ?? []) as Array<{ id: string }>).map((h) => String(h.id)),
  ].filter((x) => UUID_RE.test(x));
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const id of uniq) {
    const f = pointRelatedIdForms(id);
    f.exact.forEach((x) => exact.add(x));
    prefixes.push(...f.prefixes);
  }
  for (const h of holdIds) {
    exact.add(`release:${h}`);
    exact.add(`compensate:${h}`);
  }
  const quote = (v: string) => `"${v}"`;
  const ors = [
    `related_id.in.(${[...exact].map(quote).join(",")})`,
    ...prefixes.map((p) => `related_id.like.${quote(`${p}*`)}`),
  ].join(",");
  const { data, error } = await sb
    .from("point_ledger")
    .select(POINT_LEDGER_MONEY_SELECT)
    .eq("user_id", advertiserUserId)
    .or(ors)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) {
    console.error("[ads-console] point money read failed", error.message);
    return [];
  }
  return ((data ?? []) as Array<Record<string, unknown>>)
    .filter((r) => isPointAdLedgerRow(r))
    .map((r) => ({
      at: String(r.created_at ?? ""),
      entryType: String(r.entry_type ?? ""),
      amount: Number(r.amount ?? 0) || 0,
      currency: "point" as const,
    }));
}

function isPointAdLedgerRow(r: Record<string, unknown>): boolean {
  const et = String(r.entry_type ?? "");
  if ((POINT_AD_ENTRY_TYPES as readonly string[]).includes(et)) return true;
  return (et === "spend" || et === "refund") && (POINT_AD_RELATED_TYPES as readonly string[]).includes(String(r.related_type ?? ""));
}

/**
 * 결제·환불 기록 (비즈니스 캐시 원장 · 매장 광고: 배달 배너·매장 홍보·사장님 팝업).
 * 매장(`store_id`)으로 먼저 좁혀 `business_cash_ledger_store_created_idx` 를 타고, 광고 연결은 결제 화면과 같은 규칙(`cashAdRef`):
 * 차감 = related_id(신청·캠페인 id) · 환급 = meta.campaign_id 또는 idempotency_key `bc_refund:<종류>:<id>` 또는 펀딩 id.
 */
export async function loadAdsConsoleCashMoney(
  sb: SupabaseClient,
  ids: string[],
  storeId: string | null
): Promise<AdsConsoleMoneyEntry[]> {
  const uniq = [...new Set(ids.filter((x) => UUID_RE.test(x)))];
  if (!uniq.length || !storeId || !UUID_RE.test(storeId)) return [];
  const [ledger, fundings] = await Promise.all([
    sb
      .from("business_cash_ledger")
      .select("created_at, entry_kind, direction, amount_minor, related_type, related_id, idempotency_key, meta")
      .eq("store_id", storeId)
      .in("entry_kind", [...CASH_AD_ENTRY_KINDS])
      .order("created_at", { ascending: false })
      .limit(300),
    sb.from("delivery_ad_canonical_bc_fundings").select("id").eq("store_id", storeId).in("application_id", uniq).limit(50),
  ]);
  if (ledger.error) {
    console.error("[ads-console] cash money read failed", ledger.error.message);
    return [];
  }
  const want = new Set(uniq);
  const fundingIds = new Set(((fundings.data ?? []) as Array<{ id: string }>).map((f) => String(f.id)));
  const rows = ((ledger.data ?? []) as Array<Record<string, unknown>>).filter((r) => {
    const ref = cashAdRef({
      entry_kind: String(r.entry_kind ?? ""),
      related_type: String(r.related_type ?? ""),
      related_id: String(r.related_id ?? ""),
      idempotency_key: r.idempotency_key == null ? null : String(r.idempotency_key),
      meta: r.meta,
    });
    if (!ref) return false;
    if ("fundingId" in ref) return fundingIds.has(ref.fundingId);
    return want.has(ref.applicationId);
  });
  return rows.slice(0, 30).map((r) => {
    const amt = Math.abs(Number(r.amount_minor ?? 0) || 0);
    return {
      at: String(r.created_at ?? ""),
      // 화면 문구 키가 포인트 원장 이름(ad_purchase·ad_refund)으로 되어 있어 같은 이름으로 맞춘다
      entryType: /_SPEND$/.test(String(r.entry_kind ?? "")) ? "ad_purchase" : "ad_refund",
      amount: r.direction === "debit" ? -amt : amt,
      currency: "cash" as const,
    };
  });
}
