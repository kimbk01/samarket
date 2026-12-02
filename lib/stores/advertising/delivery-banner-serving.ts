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

export function deliveryBannerClickDestination(storeId: string | null | undefined): {
  destinationType: DeliveryAdEventDestinationType;
  destinationId: string;
} {
  const id = String(storeId ?? "").trim();
  return id ? { destinationType: "store_detail", destinationId: id } : { destinationType: "internal_path", destinationId: "" };
}

const EVENT_HREF_RE = /^\/events\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

/** 배너 연결 주소가 이벤트 상세(`/events/<id>`)면 그 이벤트 id */
export function deliveryBannerEventIdOf(ctaHref: string | null | undefined): string | null {
  const m = EVENT_HREF_RE.exec(String(ctaHref ?? "").trim());
  return m ? m[1]!.toLowerCase() : null;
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
  const ids = [...new Set(ctaHrefs.map(deliveryBannerEventIdOf).filter((x): x is string => !!x))];
  const blocked = new Set<string>();
  if (!ids.length) return blocked;
  try {
    const { data, error } = await sb
      .from("platform_events")
      .select("id, status, starts_at, ends_at, archived_at")
      .in("id", ids);
    if (error) {
      console.error("[loadUnpromotableBannerEventIds]", error.message);
      return new Set(ids);
    }
    const byId = new Map<string, Record<string, unknown>>();
    for (const r of (data ?? []) as Record<string, unknown>[]) byId.set(String(r.id ?? "").toLowerCase(), r);
    for (const id of ids) {
      const r = byId.get(id);
      const flags = computePlatformEventAvailabilityFlags(
        r
          ? {
              status: String(r.status ?? "") as never,
              startsAt: r.starts_at == null ? null : String(r.starts_at),
              endsAt: r.ends_at == null ? null : String(r.ends_at),
              archivedAt: r.archived_at == null ? null : String(r.archived_at),
            }
          : null,
        nowMs
      );
      if (!isPlatformEventPromotable(flags)) blocked.add(id);
    }
  } catch (e) {
    console.error("[loadUnpromotableBannerEventIds]", e instanceof Error ? e.message : e);
    return new Set(ids);
  }
  return blocked;
}

export function isDeliveryBannerEventBlocked(ctaHref: string | null | undefined, blockedEventIds: ReadonlySet<string>): boolean {
  const id = deliveryBannerEventIdOf(ctaHref);
  return id != null && blockedEventIds.has(id);
}
