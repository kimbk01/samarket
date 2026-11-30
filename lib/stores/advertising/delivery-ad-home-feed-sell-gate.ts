/**
 * 배달 홈 매장 홍보(STORES_HOME_FEED) 판매 판정 단일 정의 (광고 감사 SA-01 · 2026-11-26).
 *
 * 노출 판정 = 「더 많은 매장」 선반(`rest_stores`)의 광고 연동(`ad_integration`) 하나
 * (`resolveHomeRestPaidSurfaceAllowed` — 고객 화면 삽입과 같은 함수). 꺼져 있으면 돈을 받아도 0회 노출이므로 팔지 않는다.
 * 2026-11-26 운영 DB: `rest_stores.ad_integration = 'off'` 인데 홈 홍보 가격 3개가 판매 중이었다.
 *
 * 쓰는 곳: 사장님 판매 목록 API · 홍보 신청서 만들기 · 제출(요금 기록 직전). 조회 실패 = 팔지 않음(fail-closed).
 * 업종 목록(STORES_CATEGORY_FEED)은 `delivery-ad-category-policy-sell-gate.ts` 가 같은 역할을 한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  homeShelfDbRowsToOverrides,
  listHomeShelfProductDbRows,
} from "@/lib/stores/product/stores-home-shelf-product-db";
import { resolveHomeShelfProductCatalog } from "@/lib/stores/product/stores-home-shelf-product-resolve";
import { resolveHomeRestPaidSurfaceAllowed } from "@/lib/stores/store-paid-ad-exposure";
import { readDeliveryLaunchSettings } from "@/lib/delivery/launch/delivery-launch-settings.server";

export const STORES_HOME_FEED_INVENTORY_KEY = "STORES_HOME_FEED" as const;
export const STORES_HOME_HERO_INVENTORY_KEY = "STORES_HOME_HERO" as const;

/**
 * D8 (Owner 「설계안대로 진행」 2026-11-30 · docs/audit/ads-dashboard-live12-fix-design-2026-11-30.md §2 D8 · 11-26 X-6 「판매 = 노출 자리」)
 * 배달이 매장 모집 모드면 고객 홈은 상단 배너를 그리지 않고(`StoresHomeHub.tsx` recruitingShown → null)
 * 나머지 홈(중간 배너·매장 홍보)은 흐림·`inert` 로 눌리지 않는다 → 홈 광고 자리를 팔지 않는다.
 * 조회 오류는 던진다(호출부가 fail-closed).
 */
export async function evaluateDeliveryHomeNotRecruiting(sb: SupabaseClient): Promise<boolean> {
  const r = await readDeliveryLaunchSettings(sb);
  if (!r.ok) throw new Error(`delivery_launch_read_failed:${r.error}`);
  return r.settings.mode !== "recruiting";
}

/**
 * 홈 상단 배너(STORES_HOME_HERO) 판매 판정 — 모집 모드면 팔지 않음. 조회 오류는 던진다.
 * `notRecruiting` 을 넘기면 다시 읽지 않는다(한 화면에서 홈 판정 2개가 설정을 한 번만 읽게).
 */
export async function evaluateStoresHomeHeroSellable(
  sb: SupabaseClient,
  opts?: { notRecruiting?: boolean }
): Promise<boolean> {
  return opts?.notRecruiting ?? (await evaluateDeliveryHomeNotRecruiting(sb));
}

/** 제출 직전 — 홈 상단 배너. 조회 실패 = `capacity_check_failed`, 모집 중 = `home_ads_disabled` (둘 다 팔지 않음) */
export async function assertHomeHeroSellableByPolicy(
  sb: SupabaseClient
): Promise<{ ok: true } | { ok: false; error: "home_ads_disabled" | "capacity_check_failed" }> {
  try {
    return (await evaluateStoresHomeHeroSellable(sb)) ? { ok: true } : { ok: false, error: "home_ads_disabled" };
  } catch (e) {
    console.warn("[home-hero-sell-gate] check failed", e instanceof Error ? e.message : e);
    return { ok: false, error: "capacity_check_failed" };
  }
}

/**
 * R-22: 판정 본체 — 조회 오류는 던진다. 광고 요금 안내는 이것을 써서 「확인 실패」를 「판매 안 함」과 나눈다.
 * 판매·제출 쪽은 아래 `isStoresHomeFeedSellable`(실패 = 팔지 않음)을 쓴다.
 */
export async function evaluateStoresHomeFeedSellable(
  sb: SupabaseClient,
  opts?: { notRecruiting?: boolean }
): Promise<boolean> {
  // D8: 모집 모드면 홈은 흐림·눌리지 않음 → 홈 매장 홍보도 팔지 않는다 (`notRecruiting` 을 넘기면 다시 읽지 않음)
  if (!(opts?.notRecruiting ?? (await evaluateDeliveryHomeNotRecruiting(sb)))) return false;
  const rows = await listHomeShelfProductDbRows(sb);
  /**
   * R-14 (2026-11-26): 고객 화면과 같은 선반 해석(`resolveHomeShelfProductCatalog`)으로 본다 —
   * ① 「더 많은 매장」 선반이 고객에게 보임(켜짐·일정 안 · `stores-composition-home-section-order.ts` 가 안 보이면 구역째 안 그림)
   * ② 그 선반의 광고 연동(`resolveHomeRestPaidSurfaceAllowed` — 고객 삽입과 같은 함수)
   * ③ 홈 광고 끼우기 최대 수가 0 이 아님(`capItems` 0 이면 끼우지 않음)
   */
  const rest = resolveHomeShelfProductCatalog(homeShelfDbRowsToOverrides(rows)).find((s) => s.shelfId === "rest_stores");
  if (!rest || !rest.customerVisible) return false;
  if (!resolveHomeRestPaidSurfaceAllowed({ restShelfAdIntegration: rest.adIntegration })) return false;
  const maxRow = rows.find((r) => r.slot === "homePaidAdInsertion");
  if (maxRow && maxRow.max_items != null && Number(maxRow.max_items) <= 0) return false;
  return true;
}

export async function isStoresHomeFeedSellable(sb: SupabaseClient): Promise<boolean> {
  try {
    return await evaluateStoresHomeFeedSellable(sb);
  } catch {
    return false;
  }
}

/**
 * 초안 만들기·제출 직전 판정. R-39: 조회 실패는 「확인 못 함」(`capacity_check_failed`) — 「광고 받지 않는 위치」와 나눈다.
 * 둘 다 팔지 않는다(fail-closed).
 */
export async function assertHomeFeedSellableByPolicy(
  sb: SupabaseClient
): Promise<{ ok: true } | { ok: false; error: "home_ads_disabled" | "capacity_check_failed" }> {
  try {
    return (await evaluateStoresHomeFeedSellable(sb)) ? { ok: true } : { ok: false, error: "home_ads_disabled" };
  } catch (e) {
    console.warn("[home-feed-sell-gate] check failed", e instanceof Error ? e.message : e);
    return { ok: false, error: "capacity_check_failed" };
  }
}
