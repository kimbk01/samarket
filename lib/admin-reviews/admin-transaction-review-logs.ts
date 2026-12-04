/**
 * 거래 후기 상세 「조치 이력」 — 재감사 v2 V-3. 운영 기록(`audit_logs`, target_type = transaction_review)에서 읽는다.
 * 기록하는 곳: 후기 조치 API(`transaction_review.<동작>`). 거래 되돌리기는 후기를 삭제하므로(원본 = `delete_by_trade_revert` 기록)
 * 상세 화면이 열리지 않는다 — 예전 숨김 분기(`hide_by_trade_revert`)는 쓰지 않는다(최종 감사 §8).
 * 서버 전용 (서비스 롤 클라이언트를 받는다).
 */
import { batchNicknamesByUserIds } from "@/lib/admin-reviews/batch-nicknames-server";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export const ADMIN_REVIEW_LOG_LIMIT = 50;

export type AdminTransactionReviewLog = {
  id: string;
  /** `transaction_review.` 를 뗀 동작 이름 (hide_review · restore_review · dispute_accept …) */
  action: string;
  adminNickname: string;
  note: string;
  createdAt: string;
};

/** audit_logs 행 → 화면 기록 (순수 — 시험용 export) */
export function mapAdminTransactionReviewLogRow(
  row: Record<string, unknown>,
  nicknameById: Record<string, string>
): AdminTransactionReviewLog {
  const action = String(row.action ?? "").replace(/^transaction_review\./, "");
  const after = (row.after_json && typeof row.after_json === "object" ? row.after_json : {}) as Record<string, unknown>;
  const actor = String(row.actor_id ?? "");
  return {
    id: String(row.id ?? ""),
    action,
    adminNickname: actor ? nicknameById[actor] ?? actor.slice(0, 8) : "—",
    note: typeof after.reason === "string" ? after.reason : "",
    createdAt: String(row.created_at ?? ""),
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- 서비스 롤 클라이언트 (스키마 제네릭 없음) */
export async function loadAdminTransactionReviewLogs(
  sbAny: any,
  reviewId: string
): Promise<{ ok: true; logs: AdminTransactionReviewLog[] } | { ok: false; error: string }> {
  const { data, error } = await sbAny
    .from("audit_logs")
    .select("id, actor_id, action, after_json, created_at")
    .eq("target_type", "transaction_review")
    .eq("target_id", reviewId)
    .order("created_at", { ascending: false })
    .limit(ADMIN_REVIEW_LOG_LIMIT);
  if (error) return { ok: false, error: dbErrorCode("audit_read_failed", "[admin-transaction-review-logs]", error) };
  const rows = (data ?? []) as Record<string, unknown>[];
  const nick = await batchNicknamesByUserIds(
    sbAny,
    rows.map((r) => String(r.actor_id ?? "")).filter(Boolean)
  );
  return { ok: true, logs: rows.map((r) => mapAdminTransactionReviewLogRow(r, nick)) };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
