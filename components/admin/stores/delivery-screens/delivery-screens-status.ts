/**
 * 5-F 「배달 화면 구성」 허브 — 구역 현황 숫자 (기존 조회 API 만 사용, 새 API·테이블 없음).
 * - 광고 집행 수: GET /api/admin/delivery-ads (inventory·업종 필터 · 서버 페이지 limit=1) → `policyCounts`
 * - 히어로 용량·점유: GET /api/admin/advertising/placement-inventory → `inventory.hero`
 */

import type { PolicyCampaignCounts } from "@/lib/stores/advertising/delivery-ad-policy-campaign-counts";
import type { PlacementInventoryModel } from "@/lib/admin/ads-exposure/placement-inventory";
import type { MessageKey } from "@/lib/i18n/messages";

export type DeliveryScreensTab = "home" | "browse" | "taxonomy" | "launch";

/**
 * 고객 메뉴(상단 탭·아이콘·매장 지정)는 별도 화면 「배달·매장 › 메뉴 관리」(`/admin/delivery-menus`) —
 * 이 허브는 홈 배너·선반, 업종 목록 정책, 업종 분류만. `browse` id 는 기존 링크 호환.
 */
export const DELIVERY_SCREENS_TABS: readonly { id: DeliveryScreensTab; labelKey: MessageKey }[] = [
  { id: "home", labelKey: "admin_s7d_screens_tab_home" },
  { id: "browse", labelKey: "admin_s7d_screens_tab_browse" },
  { id: "taxonomy", labelKey: "admin_s7d_screens_tab_taxonomy" },
  /** 배달 오픈 관리 — 정식 운영 / 매장 모집 (Owner 2026-11-10) */
  { id: "launch", labelKey: "admin_s7d_screens_tab_launch" },
];

export const DELIVERY_SCREENS_ROUTE = "/admin/delivery-screens";

/** 조회 결과 — 실패는 「값 없음」과 구분한다 (v4 UI-06). */
export type DeliveryScreensFetchResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; status?: number };

/**
 * v4 PERF-18 — 집행 수만 필요하므로 목록 500건 대신 서버 페이지 보기(`view=all&offset=0&limit=1`)를 쓴다.
 * 같은 RPC 가 상한 없는 전체 기준 `policyCounts` 를 함께 돌려준다 (기존 GET 재사용 · 새 API 없음).
 */
export function deliveryAdPolicyCountsQuery(input: {
  inventory: string;
  product?: "store_sponsored" | "banner" | null;
  primarySlug?: string | null;
  subSlug?: string | null;
}): string {
  const qs = new URLSearchParams({ inventory: input.inventory, view: "all", offset: "0", limit: "1" });
  if (input.product) qs.set("product", input.product);
  if (input.primarySlug?.trim()) qs.set("primarySlug", input.primarySlug.trim());
  if (input.subSlug?.trim()) qs.set("subSlug", input.subSlug.trim());
  return qs.toString();
}

export async function fetchDeliveryAdPolicyCountsResult(input: {
  inventory: string;
  product?: "store_sponsored" | "banner" | null;
  primarySlug?: string | null;
  subSlug?: string | null;
}): Promise<DeliveryScreensFetchResult<PolicyCampaignCounts>> {
  try {
    const res = await fetch(`/api/admin/delivery-ads?${deliveryAdPolicyCountsQuery(input)}`, {
      credentials: "include",
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      policyCounts?: PolicyCampaignCounts | null;
    };
    if (res.ok && json.ok && json.policyCounts) return { ok: true, value: json.policyCounts };
    return { ok: false, code: json.error || "load_failed", status: res.status };
  } catch {
    return { ok: false, code: "network_error" };
  }
}

export async function fetchDeliveryAdPolicyCounts(input: {
  inventory: string;
  primarySlug?: string | null;
  subSlug?: string | null;
}): Promise<PolicyCampaignCounts | null> {
  const r = await fetchDeliveryAdPolicyCountsResult(input);
  return r.ok ? r.value : null;
}

export async function fetchHeroPlacementResult(): Promise<
  DeliveryScreensFetchResult<PlacementInventoryModel["hero"]>
> {
  try {
    const res = await fetch("/api/admin/advertising/placement-inventory", {
      credentials: "include",
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      inventory?: PlacementInventoryModel;
    };
    if (res.ok && json.ok && json.inventory) return { ok: true, value: json.inventory.hero };
    return { ok: false, code: json.error || "load_failed", status: res.status };
  } catch {
    return { ok: false, code: "network_error" };
  }
}

export async function fetchHeroPlacement(): Promise<PlacementInventoryModel["hero"] | null> {
  const r = await fetchHeroPlacementResult();
  return r.ok ? r.value : null;
}
