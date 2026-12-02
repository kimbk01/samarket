/**
 * 관리자 리뷰 숨김/복구 — 공용 쓰기 (리뷰 화면 PATCH `/api/admin/store-reviews/[reviewId]` 와
 * 신고 화면 「리뷰 숨김」 조치 `/api/admin/store-reports/[reportId]` 가 같은 함수를 쓴다 · DIPICK 최종 감사 T-10).
 *
 * 상태 조건부 갱신(다른 관리자가 먼저 바꿨으면 409) → 공개 캐시 무효화 → 감사 기록 `store_review.status`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { clearStoreHomeFeedServerCache } from "@/lib/stores/store-home-feed-server-cache";
import { bumpStorePublicSharedCacheGeneration } from "@/lib/stores/store-public-shared-cache-generation";

export type AdminStoreReviewStatus = "visible" | "hidden";

export type AdminStoreReviewStatusResult =
  | { ok: true; status: AdminStoreReviewStatus; previousStatus: string; storeId: string | null }
  | { ok: false; status: number; error: string };

export async function setAdminStoreReviewStatus(input: {
  sb: SupabaseClient;
  req: Request;
  actorId: string;
  reviewId: string;
  status: AdminStoreReviewStatus;
  reason: string | null;
  /** 감사 기록 after 에 덧붙일 값 (예: 신고 조치 출처) */
  auditExtra?: Record<string, unknown>;
}): Promise<AdminStoreReviewStatusResult> {
  const { sb, req, reviewId: rid, status, reason } = input;

  const { data: prev, error: prevErr } = await sb.from("store_reviews").select("status").eq("id", rid).maybeSingle();
  if (prevErr) {
    console.error("[admin store review status] load", prevErr.message);
    return { ok: false, status: 500, error: "load_failed" };
  }
  if (!prev) return { ok: false, status: 404, error: "not_found" };
  const prevStatus = String((prev as { status?: unknown }).status ?? "");
  if (prevStatus === status) return { ok: false, status: 409, error: "status_changed" };

  // 상태 조건부 — 다른 관리자가 먼저 바꿨으면 409 (덮어쓰지 않음).
  const { data: updated, error } = await sb
    .from("store_reviews")
    .update({ status })
    .eq("id", rid)
    .eq("status", prevStatus)
    .select("id, store_id")
    .maybeSingle();
  if (error) {
    console.error("[admin store review status] update", error);
    return { ok: false, status: 500, error: "update_failed" };
  }
  if (!updated) return { ok: false, status: 409, error: "status_changed" };

  // 숨김/복구 → DB 트리거가 stores.rating_avg·review_count 를 다시 계산한다.
  // 매장 카드·상세 공개 캐시(홈 피드·browse·slug)가 이전 별점을 내지 않도록 인스턴스 공통 무효화.
  try {
    clearStoreHomeFeedServerCache();
    bumpStorePublicSharedCacheGeneration("admin_store_review.status");
  } catch (e) {
    console.error("[admin store review status] cache invalidate", e);
  }

  const storeId = ((updated as { store_id?: unknown }).store_id as string | null | undefined) ?? null;
  await appendAdminRouteAudit(sb, req, {
    actorId: input.actorId,
    targetType: "store_review",
    targetId: rid,
    action: "store_review.status",
    before: { status: prevStatus },
    after: { status, reason, store_id: storeId, ...(input.auditExtra ?? {}) },
  });

  return { ok: true, status, previousStatus: prevStatus, storeId };
}

