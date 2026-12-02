/**
 * 관리자 상품 조치 실행 (store_products SSOT) — `PATCH /api/admin/store-products/[productId]` 본문을 옮긴 것.
 * 매장 신고 「조치 → 상품 차단」(DIPICK 어드민 감사 v2 매장-9)도 같은 쓰기·잠금·캐시 무효화·감사 기록을 쓴다.
 * 권한(`requireAdminPermission("business")`)·본문 파싱·사유 검사는 호출부 책임.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { invalidateStoreMenusSnapshotCacheByStoreId } from "@/lib/stores/store-menus-snapshot-invalidate-by-store-id";
import { clearStoreHomeFeedServerCache } from "@/lib/stores/store-home-feed-server-cache";
import { bumpStorePublicSharedCacheGeneration } from "@/lib/stores/store-public-shared-cache-generation";
import { buildAdminStoreProductPatch, type AdminStoreProductAction } from "@/lib/stores/admin-store-product-ops";
import { invalidateOwnerProductsListCache } from "@/lib/stores/owner-products-list-snapshot";
import {
  isMissingStoreProductLockColumnError,
  stripStoreProductLockColumns,
} from "@/lib/stores/store-product-admin-lock";

export type AdminStoreProductOpResult = { ok: true; storeId: string } | { ok: false; status: number; error: string };

export async function executeAdminStoreProductOp(input: {
  sb: SupabaseClient;
  req: Request;
  actorId: string;
  productId: string;
  action: AdminStoreProductAction;
  memo: string | null;
  reason: string | null;
  name?: string;
  price?: number;
  /** 감사 기록 after 에 덧붙일 값 (예: 신고 조치 출처) */
  auditExtra?: Record<string, unknown>;
}): Promise<AdminStoreProductOpResult> {
  const { sb, req, memo, reason } = input;
  const id = input.productId;
  const actionRaw = input.action;
  const ROW_SELECT_BASE = "id, store_id, product_status, admin_review_status, title, price, discount_price, discount_percent";
  let lockColumnsAvailable = true;
  let found = await sb
    .from("store_products")
    .select(`${ROW_SELECT_BASE}, admin_status_lock, sold_out_reason`)
    .eq("id", id)
    .maybeSingle();
  if (found.error && isMissingStoreProductLockColumnError(found.error)) {
    // 마이그레이션 20270602130000 적용 전 — 잠금·사유 없이 기존 동작.
    lockColumnsAvailable = false;
    found = await sb.from("store_products").select(ROW_SELECT_BASE).eq("id", id).maybeSingle();
  }
  const { data: row, error: findErr } = found;

  // E-8 (DIPICK 최종 감사): DB 오류는 「상품 없음」(404)이 아니라 「불러오지 못함」(500)
  if (findErr) {
    console.error("[admin store product op] load", findErr.message);
    return { ok: false, status: 500, error: "load_failed" };
  }
  if (!row) {
    return { ok: false, status: 404, error: "not_found" };
  }
  // 사장님이 지운 상품(`deleted`)은 보기만 — 어떤 조치로도 상태를 바꾸지 않는다 (DIPICK 감사 v2 재감사: 신고 「상품 차단」 포함)
  if (String((row as { product_status?: unknown }).product_status ?? "") === "deleted") {
    return { ok: false, status: 409, error: "product_deleted" };
  }

  const built = buildAdminStoreProductPatch({
    action: actionRaw,
    memo,
    name: input.name,
    price: input.price,
    current: {
      discount_price: (row as { discount_price?: unknown }).discount_price,
      discount_percent: (row as { discount_percent?: unknown }).discount_percent,
    },
  });
  if (!built.ok) {
    return { ok: false, status: 400, error: built.error };
  }
  const patch = lockColumnsAvailable ? built.patch : stripStoreProductLockColumns(built.patch);
  const before = {
    product_status: row.product_status,
    admin_review_status: (row as { admin_review_status?: string }).admin_review_status,
    title: (row as { title?: string }).title,
    price: (row as { price?: number }).price,
    discount_price: (row as { discount_price?: number | null }).discount_price ?? null,
    discount_percent: (row as { discount_percent?: number | null }).discount_percent ?? null,
    admin_status_lock: (row as { admin_status_lock?: string | null }).admin_status_lock ?? null,
    sold_out_reason: (row as { sold_out_reason?: string | null }).sold_out_reason ?? null,
  };

  // 상태 조건부 — 화면을 연 뒤 사장님·다른 관리자가 상태를 바꿨으면 409 (덮어쓰지 않음).
  const prevStatus = String((row as { product_status?: unknown }).product_status ?? "");
  const { data: updatedRows, error: upErr } = await sb
    .from("store_products")
    .update(patch)
    .eq("id", id)
    .eq("product_status", prevStatus)
    .select("id");
  if (upErr) {
    console.error("[admin/store-products PATCH]", upErr);
    return { ok: false, status: 500, error: "update_failed" };
  }
  if (!updatedRows || updatedRows.length === 0) {
    return { ok: false, status: 409, error: "status_changed" };
  }

  const storeId = String((row as { store_id?: string }).store_id ?? "").trim();
  try {
    if (storeId) {
      invalidateStoreMenusSnapshotCacheByStoreId(storeId);
      invalidateOwnerProductsListCache(storeId); // PRD-09 — 오너 허브 즉시 반영
    }
    clearStoreHomeFeedServerCache();
    bumpStorePublicSharedCacheGeneration(`admin_store_product.${actionRaw}`); // DEF-64 인스턴스 공통
  } catch (e) {
    console.error("[admin/store-products PATCH] cache invalidate", e);
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: input.actorId,
    targetType: "store_product",
    targetId: id,
    action: `store_product.${actionRaw}`,
    before,
    after: { ...patch, memo, reason, store_id: (row as { store_id?: string }).store_id, ...(input.auditExtra ?? {}) },
  });

  return { ok: true, storeId };
}
