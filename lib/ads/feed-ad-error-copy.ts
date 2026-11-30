/**
 * 피드 배너 자리 없음(DB 트리거 `feed_ad_pool_capacity_full`) → 오류 코드 `capacity_full` (409).
 * FB-A10 (2026-11-04): 보상 연장·수정에서도 등록·승인·연장 경로와 같은 변환(`isFeedAdPoolCapacityDbError`).
 * 2026-11-30: 한국어 문장은 두지 않는다 — 서버는 코드만, 화면이 표시 언어 문구로 (`lib/ads/feed-ad-admin-error-key.ts`).
 */
import { isFeedAdPoolCapacityDbError } from "@/lib/ads/feed-ad-pool-capacity";

export function feedAdPoolCapacityErrorResult(
  err: { message?: string | null } | null | undefined
): { error: "capacity_full"; httpStatus: 409 } | null {
  if (!isFeedAdPoolCapacityDbError(err)) return null;
  return { error: "capacity_full", httpStatus: 409 };
}
