/**
 * S22 (2026-12-05) — 매장 상세 「받을 수 있는 쿠폰」 줄 데이터.
 * - `fetchStoreClaimableCoupons(storeId)`: `GET /api/me/store-coupons/claimable?storeId=` 1회 · 같은 매장은 기기 메모리 60초 재사용 · 동시 요청 합류.
 * - `claimStoreCoupon(campaignId, storeId)`: `POST /api/me/store-coupons/claim` · 성공하면 그 매장 메모리를 지운다.
 * 받은 뒤 장바구니 할인은 기존 best-eligible 자동 적용(`store-cart-coupon-quotes-client`) 그대로.
 */
import type { CustomerCouponCardView } from "@/lib/stores/store-coupon-product-view";

export const STORE_DETAIL_CLAIMABLE_COUPONS_TTL_MS = 60_000;

export type StoreDetailCouponDetailState = "login" | "claim" | "held" | "unusable" | "hidden";

export type StoreDetailClaimableCouponCard = CustomerCouponCardView & { detailState: StoreDetailCouponDetailState };

export type StoreDetailClaimableCoupons = {
  authed: boolean;
  cards: StoreDetailClaimableCouponCard[];
};

type Entry = { at: number; value: StoreDetailClaimableCoupons };

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<StoreDetailClaimableCoupons | null>>();

export function buildStoreClaimableCouponsUrl(storeId: string): string {
  return `/api/me/store-coupons/claimable?storeId=${encodeURIComponent(storeId)}`;
}

/** 받기 가능(`claim`) 카드 수 — 줄을 그릴지·「쿠폰 n장」 숫자 */
export function countClaimableStoreCoupons(cards: readonly StoreDetailClaimableCouponCard[]): number {
  return cards.filter((c) => c.detailState === "claim").length;
}

export async function fetchStoreClaimableCoupons(
  storeId: string,
  opts: { nowMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<StoreDetailClaimableCoupons | null> {
  const id = storeId.trim();
  if (!id) return null;
  const now = opts.nowMs ?? Date.now();
  const hit = memory.get(id);
  if (hit && now - hit.at < STORE_DETAIL_CLAIMABLE_COUPONS_TTL_MS) return hit.value;
  const running = inflight.get(id);
  if (running) return running;
  const doFetch = opts.fetchImpl ?? fetch;
  const p = (async () => {
    try {
      const res = await doFetch(buildStoreClaimableCouponsUrl(id), { credentials: "include", cache: "no-store" });
      if (!res.ok) return null;
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; authed?: boolean; cards?: StoreDetailClaimableCouponCard[] }
        | null;
      if (!json?.ok || !Array.isArray(json.cards)) return null;
      const value: StoreDetailClaimableCoupons = { authed: json.authed === true, cards: json.cards };
      memory.set(id, { at: opts.nowMs ?? Date.now(), value });
      return value;
    } catch {
      return null;
    } finally {
      inflight.delete(id);
    }
  })();
  inflight.set(id, p);
  return p;
}

export type ClaimStoreCouponResult = { ok: true } | { ok: false; status: number; error: string };

export async function claimStoreCoupon(
  campaignId: string,
  storeId: string,
  opts: { fetchImpl?: typeof fetch } = {}
): Promise<ClaimStoreCouponResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch("/api/me/store-coupons/claim", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ campaign_id: campaignId }),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (res.ok && json?.ok) {
      memory.delete(storeId.trim());
      return { ok: true };
    }
    return { ok: false, status: res.status, error: json?.error ?? `http_${res.status}` };
  } catch {
    return { ok: false, status: 0, error: "network" };
  }
}

/** 시험 전용 — 기기 메모리 비우기 */
export function resetStoreClaimableCouponsMemoryForTest(): void {
  memory.clear();
  inflight.clear();
}
