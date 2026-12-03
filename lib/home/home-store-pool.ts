import type { HomeStoresConfig } from "@/lib/home/home-layout-contract";
import type { StoreHomeFeedItem } from "@/lib/stores/store-home-feed-types";

/** 홈 선반 후보 거르기에 쓰는 매장 칸 (배달 홈 피드 매장 칸의 일부) */
export type HomeStorePoolItem = Pick<
  StoreHomeFeedItem,
  "id" | "status" | "deliveryAvailable" | "distanceOutOfRange" | "primarySlug" | "completedOrderCount30d" | "firstListedAt"
>;

/**
 * 후보 매장 — 배달 탭 홈 피드(`/api/stores/home-feed`)와 같은 판정을 그대로 쓴다. 홈만 따로 판정하지 않는다.
 * 조건: 배달 켬 · 배달 지역 안 (영업시간 밖·샘플도 포함 — Owner 2026-11-09). `requireOpen` 은 영업 중만 볼 때.
 * 순서: 직접 고르기 = 어드민이 고른 순서 (감사 E10) · 자동 = 영업 중 먼저, 그다음 배달 탭 순서
 * (배달 가능 → 같은 동네 → 가까운 거리 → 주문 많은 → 평점), 「새로 연 순」이면 처음 공개일 최신순.
 * 서버(`/api/home/stores-shelf`)가 쓴다 — 홈 선반 직렬 사슬 설계 2026-12-04 §5-1 5번 (컴포넌트에서 옮김).
 */
export function filterHomeStorePool<T extends HomeStorePoolItem>(
  stores: readonly T[],
  cfg: HomeStoresConfig,
  opts: { requireOpen?: boolean } = {}
): T[] {
  const requireOpen = opts.requireOpen !== false;
  const eligible = stores.filter(
    (s) => (!requireOpen || s.status === "open") && s.deliveryAvailable && s.distanceOutOfRange !== true
  );
  if (cfg.mode === "manual") {
    const byId = new Map(eligible.map((s) => [s.id, s] as const));
    return cfg.picks.map((p) => byId.get(p.storeId)).filter((s): s is T => Boolean(s));
  }
  let pool = eligible;
  if (cfg.autoCategorySlugs.length > 0) {
    const cats = new Set(cfg.autoCategorySlugs);
    pool = pool.filter((s) => s.primarySlug != null && cats.has(s.primarySlug));
  }
  if (cfg.autoFilter === "recent_orders") pool = pool.filter((s) => (s.completedOrderCount30d ?? 0) > 0);
  if (cfg.autoFilter === "newest") {
    pool = [...pool].sort((a, b) => {
      const ta = a.firstListedAt ? Date.parse(a.firstListedAt) : 0;
      const tb = b.firstListedAt ? Date.parse(b.firstListedAt) : 0;
      return tb - ta;
    });
  }
  return [...pool.filter((s) => s.status === "open"), ...pool.filter((s) => s.status !== "open")];
}
