import type { AdminReview } from "@/lib/types/admin-review";
import type { AdminTransactionReviewLog } from "@/lib/admin-reviews/admin-transaction-review-logs";

export class AdminReviewFetchError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`admin transaction reviews fetch failed: ${status}`);
    this.status = status;
  }
}

/** 후기 1건 + 조치 이력(운영 기록) */
export async function fetchAdminTransactionReviewOne(
  reviewId: string
): Promise<{ review: AdminReview | null; logs: AdminTransactionReviewLog[] }> {
  const res = await fetch("/api/admin/transaction-reviews", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reviewId }),
  });
  if (!res.ok) throw new AdminReviewFetchError(res.status);
  const data = (await res.json()) as { review?: AdminReview | null; logs?: AdminTransactionReviewLog[] };
  return { review: data.review ?? null, logs: Array.isArray(data.logs) ? data.logs : [] };
}
