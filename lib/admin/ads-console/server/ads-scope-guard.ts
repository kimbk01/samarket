/**
 * 범위판 쓰기 범위 검사 (정보 공유 어드민 5단계 D1 · 조치 API 밖 쓰기 경로) — 서버 공용.
 * 범위판(`/admin/community/**`) 화면이 쓰기 요청에 `scope`(몸통 또는 주소 `?scope=`)를 보내면,
 * 각 route 가 대상의 도메인을 서버에서 다시 읽어 범위 밖이면 403 `out_of_scope` 로 거부한다.
 * - 광고 수정 = 원장 한 건 행 도메인 · 광고 등록 = 자리(spot) 도메인
 * - 상품 = 상품 행의 domain 칸 (상위노출 `member_promotion_products` · 피드 배너 `feed_ad_products`)
 * - 자리 순서 = 자리 도메인
 * - 이벤트 = 목록 범위판과 같은 판정(`loadPlatformEventIdsForDomainScope` · 전체 노출 포함)
 */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ADS_CONSOLE_OUT_OF_SCOPE_ERROR, parseAdsConsoleActionScope } from "@/lib/admin/ads-console/action-scope";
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
 * 이벤트가 범위 안인지 — 목록 범위판과 같은 판정. 판정 실패 = "unknown" (범위판 쓰기는 거부 · 범위판 수정 화면과 같은 규칙).
 */
export async function platformEventScopeVerdict(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain
): Promise<"in" | "out" | "unknown"> {
  const r = await loadPlatformEventIdsForDomainScope(sb, scope).catch(() => null);
  if (!r || !r.ok) return "unknown";
  return r.ids.includes(eventId) ? "in" : "out";
}

/**
 * 정보 공유 5단계 D7: 이벤트에 그 범위 노출 신호(배너 config.domain · 범위 팝업)가 **실제로** 있는지.
 * 신호 없는 이벤트는 「전체 노출」이라 목록 범위판에는 보이지만, `community` 키만으로 게시하면 모든 화면에 뜬다 →
 * 범위 권한으로 게시할 때는 이 판정이 true 여야 한다. 판정 실패 = false (거부).
 */
export async function platformEventHasScopeSignal(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain
): Promise<boolean> {
  const r = await loadPlatformEventIdsForDomainScope(sb, scope).catch(() => null);
  return Boolean(r && r.ok && r.matchedIds.includes(eventId));
}

/** 범위 권한으로 게시하려는데 범위 노출 설정이 아직 없을 때 */
export const PLATFORM_EVENT_SCOPE_DISTRIBUTION_REQUIRED = "scope_distribution_required" as const;

/** 범위판 이벤트 쓰기 검사 — 범위 없음 = null(통과) · 밖·판정 실패 = 403 */
export async function guardPlatformEventScope(
  sb: SupabaseClient,
  eventId: string,
  scope: AdsConsoleLockedDomain | null
): Promise<NextResponse | null> {
  if (!scope) return null;
  const v = await platformEventScopeVerdict(sb, eventId, scope);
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
