/**
 * 광고 감사 2026-12-01 (DIPICK) — 배달 배너 노출·클릭 공용 판정 (앱 로더 2곳 + 어드민 목록이 같은 함수를 쓴다).
 *
 * 1) 클릭 목적지: 매장 연결 배너 = `store_detail`(매장 id) · 매장 없는 운영 배너 = `internal_path`(목적지 id 없음).
 *    예전: 매장 없는 배너도 `store_detail` + 빈 문자열 → 클릭 함수의 uuid 인자에서 실패해 클릭이 기록되지 않았다.
 * 2) 이벤트 연결 배너: 연결된 이벤트가 끝났거나(종료 시각 지남)·비공개·보관·없음 이면 내보내지 않는다.
 *    예전: 목적지 검사가 「/ 로 시작」뿐이라 끝난 이벤트 배너가 계속 나왔다. 판정 = `computePlatformEventAvailabilityFlags`(팝업·이벤트 공용).
 * 3) 매장 자격: 승인(approved) + 공개(is_visible) 매장만 — 앱 로더(`loadEligibleBannerStoreRows`)와 같은 기준.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DeliveryAdEventDestinationType } from "@/lib/stores/advertising/delivery-ad-event-contract";
import {
  computePlatformEventAvailabilityFlags,
  isPlatformEventPromotable,
} from "@/lib/platform-events/availability";

/**
 * 매장 연결 배너의 CTA 종류 — `resolveOwnerBannerCtaHref` 의 역함수 (디픽 감사 2026-12-05 A11).
 * `#menu` → store_menu · `?tab=promo` → store_promotion · 그 외 store_detail.
 */
export function deliveryBannerCtaTypeFromHref(
  ctaHref: string | null | undefined
): "store_detail" | "store_menu" | "store_promotion" {
  const href = String(ctaHref ?? "").trim();
  if (/#menu(?:$|[?&])/.test(href)) return "store_menu";
  const q = href.indexOf("?");
  if (q >= 0) {
    const query = href.slice(q + 1).split("#")[0] ?? "";
    if (new URLSearchParams(query).get("tab") === "promo") return "store_promotion";
  }
  return "store_detail";
}

/**
 * 클릭 목적지 — 매장 있으면 CTA 주소로 종류 판정(목적지 id = 매장 id), 매장 없으면 internal_path.
 * 예전(디픽 감사 A11): 매장 있으면 CTA 종류와 상관없이 항상 store_detail.
 */
export function deliveryBannerClickDestination(
  storeId: string | null | undefined,
  ctaHref?: string | null
): {
  destinationType: DeliveryAdEventDestinationType;
  destinationId: string;
} {
  const id = String(storeId ?? "").trim();
  return id
    ? { destinationType: deliveryBannerCtaTypeFromHref(ctaHref), destinationId: id }
    : { destinationType: "internal_path", destinationId: "" };
}

const EVENT_HREF_RE = /^\/events\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

/** 배너 연결 주소가 이벤트 상세(`/events/<id>`)면 그 이벤트 id */
export function deliveryBannerEventIdOf(ctaHref: string | null | undefined): string | null {
  const m = EVENT_HREF_RE.exec(String(ctaHref ?? "").trim());
  return m ? m[1]!.toLowerCase() : null;
}

type BannerEventRow = { status: string; startsAt: string | null; endsAt: string | null; archivedAt: string | null };

/** 이벤트 연결 배너의 이벤트 행 (조회 1회 · 연결이 없으면 조회 안 함). failed = 조회 실패 */
export type BannerEventLookup = { ids: string[]; rows: Map<string, BannerEventRow>; failed: boolean };

export async function loadBannerEventLookup(
  sb: SupabaseClient,
  ctaHrefs: readonly (string | null | undefined)[]
): Promise<BannerEventLookup> {
  const ids = [...new Set(ctaHrefs.map(deliveryBannerEventIdOf).filter((x): x is string => !!x))];
  const rows = new Map<string, BannerEventRow>();
  if (!ids.length) return { ids, rows, failed: false };
  try {
    const { data, error } = await sb
      .from("platform_events")
      .select("id, status, starts_at, ends_at, archived_at")
      .in("id", ids);
    if (error) {
      console.error("[loadBannerEventLookup]", error.message);
      return { ids, rows, failed: true };
    }
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      rows.set(String(r.id ?? "").toLowerCase(), {
        status: String(r.status ?? ""),
        startsAt: r.starts_at == null ? null : String(r.starts_at),
        endsAt: r.ends_at == null ? null : String(r.ends_at),
        archivedAt: r.archived_at == null ? null : String(r.archived_at),
      });
    }
  } catch (e) {
    console.error("[loadBannerEventLookup]", e instanceof Error ? e.message : e);
    return { ids, rows, failed: true };
  }
  return { ids, rows, failed: false };
}

/**
 * 그 시각에 연결 이벤트를 홍보할 수 있는가 (이벤트 연결이 아니면 true). 조회 실패 = false(fail-closed).
 * 예약 배너는 배너 시작 시각으로 판정한다 — 같은 날 시작하는 이벤트를 「안 나옴」으로 오판하지 않게.
 */
export function isBannerEventPromotableAt(lookup: BannerEventLookup, ctaHref: string | null | undefined, atMs: number): boolean {
  const id = deliveryBannerEventIdOf(ctaHref);
  if (!id) return true;
  if (lookup.failed) return false;
  const r = lookup.rows.get(id);
  return isPlatformEventPromotable(computePlatformEventAvailabilityFlags(r ? { ...r, status: r.status as never } : null, atMs));
}

/**
 * 연결 주소들 중 지금 홍보할 수 없는 이벤트 id 집합. 이벤트 연결이 하나도 없으면 조회하지 않는다(요청 0).
 * 조회 실패 = 모두 막음(fail-closed · 매장 자격 조회와 같은 원칙) — 끝난 이벤트 배너가 나가는 것보다 안전.
 */
export async function loadUnpromotableBannerEventIds(
  sb: SupabaseClient,
  ctaHrefs: readonly (string | null | undefined)[],
  nowMs: number = Date.now()
): Promise<Set<string>> {
  const lookup = await loadBannerEventLookup(sb, ctaHrefs);
  return new Set(lookup.ids.filter((id) => !isBannerEventPromotableAt(lookup, `/events/${id}`, nowMs)));
}

export function isDeliveryBannerEventBlocked(ctaHref: string | null | undefined, blockedEventIds: ReadonlySet<string>): boolean {
  const id = deliveryBannerEventIdOf(ctaHref);
  return id != null && blockedEventIds.has(id);
}
