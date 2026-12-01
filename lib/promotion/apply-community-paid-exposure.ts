/**
 * Community Paid Exposure — point_promotion_orders authority.
 * CONTRACT: docs/dibay-paid-exposure-feed-ad-master-contract.md
 * OWNER POLICY LOCK: active catalog SKUs use Immediate (Point pay → active).
 * Pending+HOLD path remains for requiresAdminApproval=true legacy/tooling only.
 * DO NOT insert post_ads. DO NOT use Trade RPC (posts table) for community.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveCanonicalCommunityPostIdForAds } from "@/lib/ads/post-ads-supabase";
import {
  getMemberPromotionProduct,
  type MemberPromotionProduct,
} from "@/lib/points/promotion-products";
import {
  captureHeldPointsForPromotionOrder,
  holdPointsForPromotionOrder,
  releaseHeldPointsForPromotionOrder,
} from "@/lib/promotion/promotion-point-hold-flow";
import { invalidatePromotionLiveSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export type ApplyCommunityPromotionResult =
  | {
      ok: true;
      orderId: string;
      status: "pending_review" | "active";
      endAt: string;
      pointCost: number;
      productId: string;
      holdId?: string;
      startAt?: string;
      /** 재감사 R2: 광고 중인 같은 글 주문을 늘렸음(새 주문 아님) */
      extended?: boolean;
      /** 재감사 R-03: 같은 요청 키 재전송 — DB 가 처음 결과를 그대로 돌려줌(추가 차감 없음) */
      idempotent?: boolean;
    }
  | { ok: false; error: string; pointCost?: number; durationDays?: number };

async function resolveOwnedCommunityPost(
  sb: SupabaseClient,
  postId: string,
  userId: string
): Promise<{ ok: true; canonicalId: string; title: string } | { ok: false; error: string }> {
  const canonicalId = await resolveCanonicalCommunityPostIdForAds(sb, postId, userId);
  if (!canonicalId) return { ok: false, error: "target_not_found" };

  const { data: post } = await sb
    .from("community_posts")
    .select("id, title, user_id, status")
    .eq("id", canonicalId)
    .maybeSingle();
  if (!post?.id) return { ok: false, error: "target_not_found" };
  if (String(post.user_id) !== userId) return { ok: false, error: "forbidden" };
  const st = String((post as { status?: string }).status ?? "").toLowerCase();
  if (st && st !== "active" && st !== "published") {
    return { ok: false, error: "target_unavailable" };
  }
  return {
    ok: true,
    canonicalId,
    title: String((post as { title?: string }).title ?? ""),
  };
}

export async function applyCommunityPaidExposurePending(
  sb: SupabaseClient,
  input: {
    userId: string;
    postId: string;
    productId: string;
    /** 서버가 DB 가격표에서 읽은 상품 (없으면 코드 처음 값) */
    product?: MemberPromotionProduct | null;
    targetTitle?: string;
    userNickname?: string;
    idempotencyKey: string;
  }
): Promise<ApplyCommunityPromotionResult> {
  const product = input.product ?? getMemberPromotionProduct(input.productId);
  if (!product || product.domain !== "community" || !product.requiresAdminApproval) {
    return { ok: false, error: "invalid_product" };
  }

  const key = input.idempotencyKey.trim();
  if (!key) return { ok: false, error: "invalid_input" };

  const { data: existingKey } = await sb
    .from("point_promotion_orders")
    .select("id, order_status, end_at, point_cost, product_id")
    .eq("user_id", input.userId)
    .eq("idempotency_key", key)
    .maybeSingle();
  if (existingKey?.id) {
    return {
      ok: true,
      orderId: String(existingKey.id),
      status: "pending_review",
      endAt: String(existingKey.end_at ?? ""),
      pointCost: Number(existingKey.point_cost ?? product.pointCost),
      productId: String(existingKey.product_id ?? product.id),
    };
  }

  const owned = await resolveOwnedCommunityPost(sb, input.postId, input.userId);
  if (!owned.ok) return owned;

  const { data: conflict } = await sb
    .from("point_promotion_orders")
    .select("id")
    .eq("target_id", owned.canonicalId)
    .eq("domain", "community")
    // 광고 S-3: 운영자가 일시정지한 상위노출도 아직 끝나지 않은 주문이다 — 즉시 결제형(DB 함수)과 같이 중복으로 본다
    .in("order_status", ["pending_review", "active", "paused"])
    .limit(1);
  if ((conflict ?? []).length > 0) {
    return { ok: false, error: "already_active_promotion" };
  }

  const orderId = randomUUID();
  const now = new Date();
  const end = new Date(now.getTime() + product.durationDays * 86_400_000);
  const title = input.targetTitle?.trim() || owned.title;

  const { error: insErr } = await sb.from("point_promotion_orders").insert({
    id: orderId,
    user_id: input.userId,
    user_nickname: (input.userNickname ?? "").slice(0, 120),
    target_type: "community_post",
    target_id: owned.canonicalId,
    target_title: title.slice(0, 500),
    placement: product.placementPolicy,
    duration_days: product.durationDays,
    point_cost: product.pointCost,
    order_status: "pending_review",
    start_at: now.toISOString(),
    end_at: end.toISOString(),
    product_id: product.id,
    domain: "community",
    idempotency_key: key,
  });
  invalidatePromotionLiveSharedCache();
  if (insErr) {
    return { ok: false, error: insErr.message || "insert_failed" };
  }

  const hold = await holdPointsForPromotionOrder(sb, {
    userId: input.userId,
    orderId,
    pointCost: product.pointCost,
    label: `커뮤니티 게시물 상위노출 신청 (${product.durationDays}일)`,
  });
  if (!hold.ok) {
    await sb.from("point_promotion_orders").delete().eq("id", orderId);
    invalidatePromotionLiveSharedCache();
    return { ok: false, error: hold.error };
  }

  return {
    ok: true,
    orderId,
    status: "pending_review",
    endAt: end.toISOString(),
    pointCost: product.pointCost,
    productId: product.id,
    holdId: hold.holdId,
  };
}

/**
 * OWNER POLICY: Point pay → immediate active when requiresAdminApproval=false.
 */
export async function applyCommunityPaidExposureImmediate(
  sb: SupabaseClient,
  input: {
    userId: string;
    postId: string;
    productId: string;
    /** 서버가 DB 가격표에서 읽은 상품 (없으면 코드 처음 값) */
    product?: MemberPromotionProduct | null;
    targetTitle?: string;
    userNickname?: string;
    idempotencyKey: string;
  }
): Promise<ApplyCommunityPromotionResult> {
  const product = input.product ?? getMemberPromotionProduct(input.productId);
  if (!product || product.domain !== "community" || product.requiresAdminApproval) {
    return { ok: false, error: "invalid_product" };
  }

  const key = input.idempotencyKey.trim();
  if (!key) return { ok: false, error: "invalid_input" };

  const owned = await resolveOwnedCommunityPost(sb, input.postId, input.userId);
  if (!owned.ok) return owned;

  const title = (input.targetTitle?.trim() || owned.title).slice(0, 500);
  const nick = (input.userNickname ?? "").slice(0, 120);

  const { data: rpcRaw, error: rpcErr } = await sb.rpc(
    "purchase_member_community_promotion",
    {
      p_user_id: input.userId,
      p_target_id: owned.canonicalId,
      p_product_id: product.id,
      p_point_cost: product.pointCost,
      p_duration_days: product.durationDays,
      p_placement: product.placementPolicy,
      p_idempotency_key: key,
      p_user_nickname: nick,
      p_target_title: title,
    }
  );
  invalidatePromotionLiveSharedCache();

  if (rpcErr) {
    if (
      rpcErr.message?.includes("purchase_member_community_promotion") ||
      rpcErr.message?.includes("Could not find the function")
    ) {
      return { ok: false, error: "rpc_unavailable" };
    }
    return { ok: false, error: rpcErr.message || "point_mutation_failed" };
  }

  const rpc = (rpcRaw && typeof rpcRaw === "object" ? rpcRaw : {}) as {
    ok?: boolean;
    error?: string;
    order_id?: string;
    status?: string;
    start_at?: string;
    end_at?: string;
    point_cost?: number;
    product_id?: string;
    extended?: boolean;
    idempotent?: boolean;
  };

  if (!rpc.ok) {
    const err = rpc.error ?? "purchase_failed";
    // PB-40: DB 함수가 가격을 다시 읽어 다르면 새 가격을 함께 돌려준다 → 라우트가 409 price_changed(새 가격)로 안내
    if (err === "price_changed") {
      const fresh = rpc as { point_cost?: number; duration_days?: number };
      return {
        ok: false,
        error: err,
        pointCost: Number(fresh.point_cost ?? NaN),
        durationDays: Number(fresh.duration_days ?? NaN),
      };
    }
    return { ok: false, error: err };
  }

  const orderId = String(rpc.order_id ?? "");
  if (!orderId) return { ok: false, error: "purchase_failed" };

  return {
    ok: true,
    orderId,
    status: String(rpc.status) === "pending_review" ? "pending_review" : "active",
    startAt: rpc.start_at != null ? String(rpc.start_at) : undefined,
    endAt: String(rpc.end_at ?? ""),
    pointCost: Number(rpc.point_cost ?? product.pointCost),
    productId: String(rpc.product_id ?? product.id),
    ...(rpc.extended === true ? { extended: true } : {}),
    ...(rpc.idempotent === true ? { idempotent: true } : {}),
  };
}

export async function approveCommunityPaidExposure(
  sb: SupabaseClient,
  input: { orderId: string; adminUserId: string }
): Promise<{ ok: true; endAt: string } | { ok: false; error: string }> {
  const { data: row, error } = await sb
    .from("point_promotion_orders")
    .select("*")
    .eq("id", input.orderId)
    .maybeSingle();
  if (error || !row) return { ok: false, error: "not_found" };
  const r = row as Record<string, unknown>;
  if (String(r.order_status) !== "pending_review") {
    return { ok: false, error: "not_pending" };
  }
  if (String(r.domain) !== "community") {
    return { ok: false, error: "not_community" };
  }

  const userId = String(r.user_id);
  const pointCost = Number(r.point_cost ?? 0);
  const durationDays = Math.max(1, Number(r.duration_days ?? 7));
  const now = new Date();
  const end = new Date(now.getTime() + durationDays * 86_400_000);

  const { data: updated, error: upd } = await sb
    .from("point_promotion_orders")
    .update({
      order_status: "active",
      start_at: now.toISOString(),
      end_at: end.toISOString(),
      review_reason: null,
    })
    .eq("id", input.orderId)
    .eq("order_status", "pending_review")
    .select("id")
    .maybeSingle();
  invalidatePromotionLiveSharedCache();
  if (upd) return { ok: false, error: upd.message };
  if (!updated?.id) {
    const { data: again } = await sb
      .from("point_promotion_orders")
      .select("order_status, end_at")
      .eq("id", input.orderId)
      .maybeSingle();
    if (String(again?.order_status) === "active") {
      return { ok: true, endAt: String(again?.end_at ?? end.toISOString()) };
    }
    return { ok: false, error: "not_pending" };
  }

  const captured = await captureHeldPointsForPromotionOrder(sb, {
    orderId: input.orderId,
    userId,
    pointCost,
  });
  if (!captured.ok) {
    // Keep entitlement active; hold may still be 'held' — retry capture without reverting exposure.
    return { ok: false, error: captured.error };
  }

  return { ok: true, endAt: end.toISOString() };
}

export async function rejectCommunityPaidExposure(
  sb: SupabaseClient,
  input: { orderId: string; reason: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: "reason_required" };

  const { data: row, error } = await sb
    .from("point_promotion_orders")
    .select("id, order_status, domain")
    .eq("id", input.orderId)
    .maybeSingle();
  if (error || !row) return { ok: false, error: "not_found" };
  if (String((row as { order_status?: string }).order_status) !== "pending_review") {
    return { ok: false, error: "not_pending" };
  }

  const released = await releaseHeldPointsForPromotionOrder(sb, { orderId: input.orderId });
  if (!released.ok) return { ok: false, error: released.error };

  const { data: updated, error: upd } = await sb
    .from("point_promotion_orders")
    .update({
      order_status: "rejected",
      review_reason: reason.slice(0, 500),
    })
    .eq("id", input.orderId)
    .eq("order_status", "pending_review")
    .select("id")
    .maybeSingle();
  invalidatePromotionLiveSharedCache();
  if (upd) return { ok: false, error: upd.message };
  if (!updated?.id) return { ok: false, error: "reject_race" };

  return { ok: true };
}

/**
 * Member cancel of pending Community HOLD — RELEASE points, status cancelled.
 * Active orders cannot use this (END/TERMINATE is Admin authority).
 */
export async function cancelCommunityPaidExposure(
  sb: SupabaseClient,
  input: { orderId: string; userId: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: row, error } = await sb
    .from("point_promotion_orders")
    .select("id, order_status, domain, user_id")
    .eq("id", input.orderId)
    .maybeSingle();
  if (error || !row) return { ok: false, error: "not_found" };
  const r = row as Record<string, unknown>;
  if (String(r.domain) !== "community") return { ok: false, error: "not_community" };
  if (String(r.user_id) !== input.userId) return { ok: false, error: "forbidden" };
  if (String(r.order_status) !== "pending_review") {
    return { ok: false, error: "not_pending" };
  }

  const released = await releaseHeldPointsForPromotionOrder(sb, { orderId: input.orderId });
  if (!released.ok) return { ok: false, error: released.error };

  const { data: updated, error: upd } = await sb
    .from("point_promotion_orders")
    .update({
      order_status: "cancelled",
      review_reason: "member_cancelled",
    })
    .eq("id", input.orderId)
    .eq("order_status", "pending_review")
    .eq("user_id", input.userId)
    .select("id")
    .maybeSingle();
  invalidatePromotionLiveSharedCache();
  if (upd) return { ok: false, error: upd.message };
  if (!updated?.id) return { ok: false, error: "cancel_race" };

  return { ok: true };
}

