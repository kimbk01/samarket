/**
 * 돈 처리 단일 가드 — 어드민 재감사 v2 §4-1·4-2 · 결정 1 (Owner 「전체 승인」 2026-12-04).
 *
 * 돈이 회원·매장에게 나가거나 들어오는 관리자 처리는 이 목록에 있고, route 는 `requireAdminMoneyAction` 하나로만 막는다.
 * - 권한 = 재무 키 `finance` 하나 (예전 `point` 보유자도 인정 — 단일 정의 `admin-permission-implication.ts`).
 *   예전처럼 business·ads·point·정보 공유(community) 키로는 열리지 않는다. 최고관리자는 통과.
 * - 사유 = 2자 이상 필수 (`parseAdminReason`, 화면 확인창과 같은 최소 길이). 미리보기(돈이 움직이지 않음)만 예외.
 * - 감사 = 가드가 돌려주는 `audit()` 으로 남긴다 (`after.reason`·`after.money_action` 이 항상 들어간다).
 *
 * 재발 방지: `lib/admin/__tests__/admin-money-action-guard.test.ts` 가 돈 DB 함수(`ADMIN_MONEY_RPC_NAMES`)나
 * 그 함수를 부르는 서버 함수(`ADMIN_MONEY_WRITER_FUNCTIONS`)를 쓰는 관리자 route 가 이 가드를 부르지 않으면 실패한다.
 * 서버 전용.
 */
import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminPermission, type AdminApiActor } from "@/lib/admin/require-admin-permission";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_MONEY_ACTIONS, type AdminMoneyAction } from "@/lib/admin/access/admin-money-action-list";
import { runWithoutAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";

export { ADMIN_MONEY_ACTIONS, type AdminMoneyAction };
export { ADMIN_MONEY_PERMISSION_KEY } from "@/lib/admin/access/admin-money-action-list";

export type AdminMoneyAuditInput = {
  targetType: string;
  targetId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** 기본 = 목록의 감사 동작 이름 */
  action?: string;
};

export type AdminMoneyGateOk = {
  ok: true;
  actor: AdminApiActor;
  sb: SupabaseClient;
  /** 2자 이상으로 정리된 사유 (미리보기면 null 일 수 있음) */
  reason: string | null;
  audit: (input: AdminMoneyAuditInput) => Promise<void>;
};

export type AdminMoneyGateResult = AdminMoneyGateOk | { ok: false; response: NextResponse };

export type AdminMoneyActionOptions = {
  /** 본문을 이미 읽은 route 가 넘기는 사유 원문. 없으면 `req.clone().json()` 의 `reason` 을 읽는다. */
  reason?: unknown;
  /** 미리보기(금액 계산만, 돈이 움직이지 않음) — 사유를 요구하지 않는다. 권한은 같다. */
  preview?: boolean;
  /**
   * 같은 처리 안에서 이미 사유를 담은 감사 줄을 남기는 곳 (DB 함수가 같은 트랜잭션에서 남기거나 처리 함수가 남김) — 그 이름.
   * 이 값을 준 곳은 `audit()` 을 부르지 않아도 된다(감사 2줄 방지). 정적 시험이 `.audit(` 또는 이 값을 요구한다.
   */
  auditedBy?: string;
};

async function readReasonFromRequest(req: Request): Promise<unknown> {
  try {
    const body = (await req.clone().json()) as { reason?: unknown } | null;
    return body?.reason;
  } catch {
    return undefined;
  }
}

/**
 * 돈 처리 가드 — 권한(재무) 먼저, 그 다음 사유. 권한이 없는 사람에게는 본문 검사 결과를 돌려주지 않는다(§4-8).
 */
export async function requireAdminMoneyAction(
  action: AdminMoneyAction,
  req: Request,
  opts: AdminMoneyActionOptions = {}
): Promise<AdminMoneyGateResult> {
  const def = ADMIN_MONEY_ACTIONS[action];
  // 범위판(scope=community) 문맥 안에서 불려도 community 키로 열리지 않게 문맥 밖에서 확인한다 (광고 조치 범위판 → 팝업 종료 환불 등)
  const gate = await runWithoutAdminPermissionScope(() => requireAdminPermission("finance"));
  if (!gate.ok) return gate;
  const rawReason = "reason" in opts ? opts.reason : await readReasonFromRequest(req);
  const reason = parseAdminReason(rawReason);
  if (!reason && opts.preview !== true) {
    // 공통 오류 모양 { ok, error, errorKey } (병합 전 재감사 경미)
    return { ok: false, response: adminErrorResponse(ADMIN_REASON_REQUIRED_CODE, 400) };
  }
  const { actor, sb } = gate;
  return {
    ok: true,
    actor,
    sb,
    reason,
    audit: (input) =>
      appendAdminRouteAudit(sb, req, {
        actorId: actor.userId,
        targetType: input.targetType,
        targetId: input.targetId ?? null,
        action: input.action ?? def.auditAction,
        before: input.before ?? null,
        after: { ...(input.after ?? {}), reason, money_action: action },
      }),
  };
}
