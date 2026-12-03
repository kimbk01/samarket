/**
 * 범위판 쓰기 범위 검사 (정보 공유 어드민 5단계 D1 · 조치 API 밖 쓰기 경로) — 서버 공용.
 * 범위판(`/admin/community/**` · 어드민 감사 6단계부터 `/admin/trade/ads|events/**` · `/admin/delivery/ads/**`) 화면이 쓰기 요청에 `scope`(몸통 또는 주소 `?scope=`)를 보내면,
 * 각 route 가 대상의 도메인을 서버에서 다시 읽어 범위 밖이면 403 `out_of_scope` 로 거부한다.
 * - 광고 수정 = 원장 한 건 행 도메인 · 광고 등록 = 자리(spot) 도메인
 * - 상품 = 상품 행의 domain 칸 (상위노출 `member_promotion_products` · 피드 배너 `feed_ad_products`)
 * - 자리 순서 = 자리 도메인
 * - 이벤트 = 실제 범위 노출 신호가 있는 이벤트 + 신호 없는 미게시 초안만 (`platformEventScopeVerdict` · D7 재감사 2 —
 *   신호 없는 게시 이벤트 = 모든 화면에 보이는 이벤트는 범위 밖)
 */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADS_CONSOLE_OUT_OF_SCOPE_ERROR,
  ADS_SCOPE_POPUP_SURFACES,
  parseAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";
import type { AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import { loadPlatformEventIdsForDomainScope } from "@/lib/platform-events/admin-event-domain-scope";

export type AdsScopeRead = { ok: true; scope: AdsConsoleLockedDomain | null } | { ok: false; response: NextResponse };

/** 몸통 `scope` 우선, 없으면 주소 `?scope=` — 없음 = 검사 없음 · 모르는 값 = 400 */
export function readAdsScopeFromRequest(req: NextRequest, body?: Record<string, unknown> | null): AdsScopeRead {
  const raw = body && body.scope !== undefined ? body.scope : req.nextUrl.searchParams.get("scope");
  const parsed = parseAdsConsoleActionScope(raw);
  if (!parsed.ok) return { ok: false, response: NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 }) };
  return { ok: true, scope: parsed.scope };
}

export function adsOutOfScopeResponse(): NextResponse {
  return NextResponse.json({ ok: false, error: ADS_CONSOLE_OUT_OF_SCOPE_ERROR }, { status: 403 });
}

/**
 * 범위판 상품 쓰기 허용 (어드민 감사 6단계) — 정보 공유·마켓 = 그 도메인 피드 배너 상품(`feedDomain` = 상품 domain 칸) ·
 * 배달 = 매장 팝업 상품(popup_package)·DIPICK 상품(delivery_package) — 둘 다 배달 광고에만 쓰는 상품.
 */
export function adsScopeAllowsProduct(scope: AdsConsoleLockedDomain, source: string, feedDomain: string | null): boolean {
  if (scope === "delivery") return source === "popup_package" || source === "delivery_package";
  return source === "feed" && feedDomain === scope;
}

/** 상품 행 domain 칸 읽기 — 못 읽으면 null (범위판은 null 을 범위 밖으로 본다) */
export async function loadAdProductDomain(
  sb: SupabaseClient,
  table: "member_promotion_products" | "feed_ad_products",
  id: string
): Promise<string | null> {
  if (!id) return null;
  const { data, error } = await sb.from(table).select("domain").eq("id", id).maybeSingle();
  if (error || !data) return null;
  const d = String((data as { domain?: unknown }).domain ?? "").trim();
  return d || null;
}

/**
 * 이벤트 범위 신호가 있는 범위 — 이벤트 범위판이 있는 곳만 (정보 공유 · 마켓). 배달은 이벤트 범위판이 없어 신호 없음.
 * 배너 = 어댑터 규칙(`eventBannerDomainOf`)의 도메인 · 팝업 = 범위별 노출 위치 표(`ADS_SCOPE_POPUP_SURFACES` · GLOBAL 섞이면 아님).
 */
const EVENT_SIGNAL_SCOPES: readonly AdsConsoleLockedDomain[] = ["community", "trade"];

type EventDistRow = {
  channel?: string | null;
  enabled?: boolean | null;
  channel_ref_type?: string | null;
  channel_ref_id?: string | null;
  config?: Record<string, unknown> | null;
};

/**
 * 정보 공유 5단계 D7 재감사 2: 이벤트에 **켜진** 정보 공유 노출 신호가 실제로 있는지 (쓰기·게시 판정용 · 목록 판정보다 좁다).
 * - 배너: 켜진 배너 행의 도메인(`eventBannerDomainOf` — 어댑터와 같은 규칙)이 community
 * - 팝업: 켜진 팝업 행이 연결한 팝업 캠페인의 노출 위치가 비어 있지 않고 전부 COMMUNITY·MOIM (GLOBAL 포함 = 아님)
 * `bannerAfter` = 저장 직전 판정 — 배너 행 대신 곧 저장될 배너 상태(켬 + community 여부)를 쓴다. 판정 실패 = null.
 */
export async function platformEventStrictScopeSignal(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain,
  opts: { bannerAfter?: boolean } = {}
): Promise<boolean | null> {
  if (!EVENT_SIGNAL_SCOPES.includes(scope)) return false;
  const scopeSurfaces = new Set(ADS_SCOPE_POPUP_SURFACES[scope]);
  const { data, error } = await sb
    .from("platform_promotion_distributions")
    .select("channel, enabled, channel_ref_type, channel_ref_id, config")
    .eq("content_type", "platform_event")
    .eq("content_id", eventId);
  if (error) return null;
  const rows = (data ?? []) as EventDistRow[];
  const bannerOn =
    opts.bannerAfter !== undefined
      ? opts.bannerAfter
      : rows.some((r) => r.channel === "banner" && r.enabled === true && eventBannerDomainOf(r.config) === scope);
  if (bannerOn) return true;
  const popupIds = rows
    .filter((r) => r.channel === "popup" && r.enabled === true && r.channel_ref_type === "platform_popup_campaign" && r.channel_ref_id)
    .map((r) => String(r.channel_ref_id));
  if (popupIds.length === 0) return false;
  const { data: surf, error: surfErr } = await sb
    .from("platform_popup_campaign_surfaces")
    .select("campaign_id, surface")
    .in("campaign_id", popupIds);
  if (surfErr) return null;
  const byCampaign = new Map<string, string[]>();
  for (const r of (surf ?? []) as { campaign_id?: string | null; surface?: string | null }[]) {
    const id = String(r.campaign_id ?? "");
    byCampaign.set(id, [...(byCampaign.get(id) ?? []), String(r.surface ?? "").trim().toUpperCase()]);
  }
  return popupIds.some((id) => {
    const list = byCampaign.get(id) ?? [];
    return list.length > 0 && list.every((x) => scopeSurfaces.has(x));
  });
}

/**
 * 이벤트 쓰기 범위 판정 (정보 공유 5단계 D7 재감사 2) — 목록 범위판(신호 없음 = 전체 노출 포함)보다 좁다:
 * - "in": 켜진 정보 공유 노출 신호가 있다 (`platformEventStrictScopeSignal`)
 * - "in": 다른 도메인 신호가 없고 한 번도 게시하지 않은, 범위판에서 만든 초안 (만들기 감사 표시 — 어디에도 안 보임) ·
 *         단 `strict`(Push 발송)면 이 예외 없음
 * - "out": 그 밖 (다른 범위 신호 · 신호 없는 게시 이벤트 = 모든 화면에 보이는 이벤트) · "unknown": 판정 실패(거부)
 */
export async function platformEventScopeVerdict(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain,
  opts: { strict?: boolean } = {}
): Promise<"in" | "out" | "unknown"> {
  const signal = await platformEventStrictScopeSignal(sb, eventId, scope).catch(() => null);
  if (signal === null) return "unknown";
  if (signal) return "in";
  if (opts.strict) return "out";
  const r = await loadPlatformEventIdsForDomainScope(sb, scope).catch(() => null);
  if (!r || !r.ok) return "unknown";
  // 다른 도메인 신호가 있는 이벤트는 밖 · 신호 없음·정보 공유 신호(꺼진 것 포함)만 미게시 초안 예외 후보
  if (!r.ids.includes(eventId)) return "out";
  const { data, error } = await sb
    .from("platform_events")
    .select("status, published_at")
    .eq("id", eventId)
    .maybeSingle();
  if (error) return "unknown";
  const row = data as { status?: string | null; published_at?: string | null } | null;
  if (!row || row.status !== "draft" || row.published_at) return "out";
  // 재감사 2: 다른 관리자가 공통 화면에서 만든 초안은 범위판이 가져가지 못한다 — 범위판에서 만든 초안(만들기 감사 표시)만
  return (await platformEventCreatedInScope(sb, eventId, scope)) ?? "unknown";
}

/**
 * 이벤트가 그 범위판에서 만들어졌는지 — 만들기 감사 줄(`platform_event.create` · after_json.created_scope)로 판정.
 * 이벤트 표에 표시 칸이 없어(메타 jsonb 없음 · 마이그레이션 확인) 이미 남기는 감사 줄을 쓴다. 감사 쓰기는 실패해도 만들기를 막지 않으므로
 * 표시가 없으면 범위판 초안 예외를 주지 않는다(거부 쪽). 읽기 실패 = null.
 */
export async function platformEventCreatedInScope(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain
): Promise<"in" | "out" | null> {
  const { data, error } = await sb
    .from("audit_logs")
    .select("id")
    .eq("target_type", "platform_event")
    .eq("target_id", eventId)
    .eq("action", "platform_event.create")
    .eq("after_json->>created_scope", scope)
    .limit(1);
  if (error) return null;
  return Array.isArray(data) && data.length > 0 ? "in" : "out";
}

/** 게시(노출 시작) 판정 — 켜진 정보 공유 노출 신호가 있어야 한다 (판정 실패 = 없음) */
export async function platformEventHasScopeSignal(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain
): Promise<boolean> {
  return (await platformEventStrictScopeSignal(sb, eventId, scope).catch(() => null)) === true;
}

/** 범위 권한으로 게시하려는데(또는 게시 중인데) 범위 노출 설정이 없을 때 */
export const PLATFORM_EVENT_SCOPE_DISTRIBUTION_REQUIRED = "scope_distribution_required" as const;

/** 범위판 이벤트 쓰기 검사 — 범위 없음 = null(통과) · 밖·판정 실패 = 403 */
export async function guardPlatformEventScope(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain | null,
  opts: { strict?: boolean } = {}
): Promise<NextResponse | null> {
  if (!scope) return null;
  const v = await platformEventScopeVerdict(sb, eventId, scope, opts);
  return v === "in" ? null : adsOutOfScopeResponse();
}

/**
 * 이벤트 배너 노출 설정의 도메인 — 어댑터(`lib/platform-promotion-distribution/adapters.ts` planBannerDistributionAdapter)와 같은 규칙:
 * config.domain = community 이거나 위치(placement, 기본 TRADE_HOME)가 COMMUNITY 로 시작하면 community, 아니면 trade.
 */
export function eventBannerDomainOf(cfg: Record<string, unknown> | null | undefined): "community" | "trade" {
  const placement = String(cfg?.placement ?? "TRADE_HOME").trim().toUpperCase();
  return cfg?.domain === "community" || placement.startsWith("COMMUNITY") ? "community" : "trade";
}
