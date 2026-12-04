/**
 * QA 스크립트 전용 포인트 지급·회수 — 단일 정의 (재감사 v2 정리 · 2026-12-04).
 *
 * 예전 스크립트는 `lib/points/user-point-ledger.ts` 의 `adjustUserPoints` 를 불렀으나 그 함수는 지워졌다.
 * 서버의 현재 경로는 `lib/admin/points/admin-user-points-adjust.ts` 의 `adjustAdminUserPoints`
 * (`handleAdminUserPointsAdjust` · 재무 권한 게이트 + 감사)이고, 그 안에서 같은 DB 함수
 * `admin_adjust_user_points` 를 부른다. 스크립트는 서버 게이트를 거칠 수 없으므로 같은 DB 함수만 부른다.
 * 돌려주는 모양은 예전과 같다: `{ ok, balanceAfter, error }`.
 */
import { randomUUID } from "node:crypto";

export async function qaAdminAdjustUserPoints(sb, { userId, delta, description, actorUserId, idempotencyKey }) {
  const { data, error } = await sb.rpc("admin_adjust_user_points", {
    p_user_id: userId,
    p_delta: Math.trunc(Number(delta) || 0),
    p_description: String(description ?? "").slice(0, 500),
    p_actor_id: actorUserId,
    p_idempotency_key: idempotencyKey || `qa:${randomUUID()}`,
  });
  const res = data ?? {};
  if (error || res.ok !== true) {
    return { ok: false, error: error?.message ?? res.error ?? "adjust_failed" };
  }
  return { ok: true, balanceAfter: Number(res.balance_after ?? res.balance ?? 0), duplicate: res.duplicate === true };
}
