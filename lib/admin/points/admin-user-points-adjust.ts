/**
 * 회원 포인트 지급·회수 — 관리자 처리 하나 (재감사 v2 §7 「같은 일을 하는 처리기」 2벌 통합 · §4-1 결정 1).
 *
 * 예전에는 회원 상세(`users/[id]/points` PATCH, 사유 2자·알림 없음)와 중앙·마켓(`points/adjust`, 사유 1자·알림 있음)이
 * 같은 DB 함수 `admin_adjust_user_points` 를 따로 불렀다. 이제 세 route 가 모두 `handleAdminUserPointsAdjust` 를 쓴다:
 * - 권한·사유·감사 = `requireAdminMoneyAction("pointAdjust")` (재무 키 + 사유 2자 + 감사). 정보 공유 키(community)로는 열리지 않는다.
 * - 회원 알림 = 새 원장 행일 때 항상 (어느 화면에서 했든 같은 돈 변동).
 * 서버 전용.
 */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sumUserPointLedger } from "@/lib/points/user-point-ledger";
import { translate } from "@/lib/i18n/messages";
import { notifyUserPointAdminAdjusted } from "@/lib/notifications/notify-user-points";
import { requireAdminMoneyAction, type AdminMoneyGateOk } from "@/lib/admin/access/admin-money-actions";
import { tradeAdjustIdempotencyKey } from "@/lib/admin/trade-admin/trade-point-ledger-scope";
import type { SharedAdminHandlerGate } from "@/lib/admin/shared-handlers/shared-admin-handler-gate";

/**
 * 원장 표시용 서비스 구분 (정보 공유 5단계 B · 설계 D6) — 정보 공유 화면에서 한 것만 `community`.
 * 권한을 넓히지 않는다(결정 1) — 원장 `point_ledger.service_domain` 에만 남는다.
 */
export function parseAdminPointAdjustServiceDomain(raw: unknown): "community" | null {
  return typeof raw === "string" && raw.trim().toLowerCase() === "community" ? "community" : null;
}

/** 어디서 부른 지급·회수인지 — 마켓은 멱등 키 앞에 `trade:` (마켓 원장 거르기), 정보 공유 표시는 받지 않는다. */
export type AdminUserPointsAdjustSource = "central" | "trade" | "member_detail";

export type AdminUserPointsAdjustInput = {
  userId: string;
  delta: number;
  reason: string;
  idempotencyKey: string;
  memo: string | null;
  serviceDomain: "community" | null;
};

/** 잔액 = 원장 합계만. profiles.points is projection/cache — 판정에 쓰지 않는다 (Admin Trace A). */
async function readCanonicalAdminPointBalance(sb: SupabaseClient, userId: string): Promise<number | null> {
  const summed = await sumUserPointLedger(sb, userId);
  return summed.ok ? summed.sum : null;
}

/** 본문 → 지급·회수 입력. 회원 상세(`delta`)와 중앙·마켓(`op`+`amount`) 두 모양을 같은 규칙으로 읽는다. */
export function parseAdminUserPointsAdjustBody(
  body: Record<string, unknown>,
  source: AdminUserPointsAdjustSource,
  pathUserId: string | null
): { ok: true; input: Omit<AdminUserPointsAdjustInput, "reason"> } | { ok: false; error: string } {
  const userId = (pathUserId ?? String(body.userId ?? "")).trim();
  let delta: number;
  if (body.delta !== undefined) {
    delta = Math.trunc(Number(body.delta));
  } else {
    const op = String(body.op ?? "").trim().toLowerCase();
    if (op !== "credit" && op !== "debit") return { ok: false, error: "invalid_op" };
    const amount = Math.trunc(Number(body.amount) || 0);
    if (amount < 1) return { ok: false, error: "invalid_input" };
    delta = op === "credit" ? amount : -amount;
  }
  if (!userId) return { ok: false, error: "invalid_input" };
  if (!Number.isFinite(delta) || delta === 0) return { ok: false, error: "invalid_delta" };
  const rawKey = String(body.idempotencyKey ?? "").trim();
  const idempotencyKey = source === "trade" ? tradeAdjustIdempotencyKey(rawKey) : rawKey;
  // D-48: 재시도 시 이중 지급을 막으려면 화면이 만든 키가 반드시 있어야 한다 (서버 무작위 키 금지)
  if (rawKey.length < 8 || idempotencyKey.length > 200) return { ok: false, error: "idempotency_key_required" };
  const memo = String(body.memo ?? body.adminMemo ?? "").trim().slice(0, 500) || null;
  return {
    ok: true,
    input: {
      userId,
      delta,
      idempotencyKey,
      memo,
      serviceDomain: source === "trade" ? null : parseAdminPointAdjustServiceDomain(body.serviceDomain),
    },
  };
}

/** 원자 DB 함수 1번 + 감사 + 회원 알림. 가드(`money`)를 통과한 뒤에만 부른다. */
export async function adjustAdminUserPoints(
  money: AdminMoneyGateOk,
  input: AdminUserPointsAdjustInput
): Promise<NextResponse> {
  const { sb, actor } = money;
  const balanceBefore = await readCanonicalAdminPointBalance(sb, input.userId);
  if (balanceBefore == null) {
    return NextResponse.json({ ok: false, error: "points_balance_unavailable" }, { status: 500 });
  }
  // 원자 RPC (M7): 회원 행 잠금 → 같은 키 재요청이면 기존 결과 → 잔액 확인 → 원장(actor_id) 기록.
  const { data: rpc, error: rpcErr } = await sb.rpc("admin_adjust_user_points", {
    p_user_id: input.userId,
    p_delta: input.delta,
    // 원장 설명 = 회원에게 보이는 공개 사유만. 내부 메모는 감사 기록(after.memo)에만 남긴다.
    p_description: input.reason.slice(0, 500),
    p_actor_id: actor.userId,
    p_idempotency_key: input.idempotencyKey,
    ...(input.serviceDomain ? { p_service_domain: input.serviceDomain } : {}),
  });
  const res = (rpc ?? {}) as {
    ok?: boolean;
    error?: string;
    duplicate?: boolean;
    ledger_id?: string;
    balance_after?: number;
    balance?: number;
  };
  if (rpcErr || res.ok !== true) {
    if (rpcErr) console.error("[admin points adjust] rpc failed", rpcErr.message);
    const code = res.error ?? "adjust_failed";
    const status = code === "insufficient_balance" || code === "invalid_input" ? 400 : code === "user_not_found" ? 404 : 500;
    return NextResponse.json(
      {
        ok: false,
        error: code,
        code,
        balance: res.balance,
        messageKo:
          code === "insufficient_balance" ? translate("ko", "admin_points_adjust_insufficient_balance") : undefined,
      },
      { status }
    );
  }
  const op = input.delta > 0 ? "credit" : "debit";
  const amount = Math.abs(input.delta);
  await money.audit({
    targetType: "user_points",
    targetId: input.userId,
    action: op === "credit" ? "admin_point_credit" : "admin_point_debit",
    before: { balance: balanceBefore },
    after: {
      amount: input.delta,
      balance_after: res.balance_after ?? null,
      ledger_id: res.ledger_id ?? null,
      idempotency_key: input.idempotencyKey,
      duplicate: res.duplicate === true,
      memo: input.memo,
      service_domain: input.serviceDomain,
    },
  });
  // 회원 알림 — 새 원장 행일 때만(같은 키 재요청 = 이미 보냄). 알림 실패는 지급 결과를 바꾸지 않는다.
  let notified = false;
  if (res.duplicate !== true && res.ledger_id) {
    try {
      notified =
        (await notifyUserPointAdminAdjusted(sb, {
          userId: input.userId,
          op,
          amount,
          reason: input.reason,
          balanceAfter: typeof res.balance_after === "number" ? res.balance_after : null,
          ledgerId: res.ledger_id,
        })) === true;
    } catch (e) {
      console.error("[admin points adjust] member notify failed", e);
    }
  }
  return NextResponse.json({
    ok: true,
    notified,
    op,
    amount,
    balanceBefore,
    balanceAfter: res.balance_after ?? null,
    balance: res.balance_after ?? null,
    ledgerId: res.ledger_id ?? null,
    duplicate: res.duplicate === true,
  });
}

/** 세 route 공용 처리기 — 가드 먼저, 본문은 그 뒤에 읽는다 (§4-8). */
export async function handleAdminUserPointsAdjust(
  req: NextRequest,
  opts: { source: AdminUserPointsAdjustSource; pathUserId?: string | null }
): Promise<NextResponse> {
  const money = await requireAdminMoneyAction("pointAdjust", req);
  if (!money.ok) return money.response;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const parsed = parseAdminUserPointsAdjustBody(body, opts.source, opts.pathUserId ?? null);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  return adjustAdminUserPoints(money, { ...parsed.input, reason: money.reason ?? "" });
}

/** 지급 확인창 잔액 미리보기 — 원장 합계만 (profiles.points 는 캐시라 쓰지 않음). */
export async function handleAdminPointsBalanceGet(gate: SharedAdminHandlerGate, req: NextRequest): Promise<NextResponse> {
  const userId = new URL(req.url).searchParams.get("userId")?.trim() ?? "";
  if (!userId) return NextResponse.json({ ok: false, error: "userId_required" }, { status: 400 });
  const balance = await readCanonicalAdminPointBalance(gate.sb, userId);
  if (balance == null) return NextResponse.json({ ok: false, error: "points_balance_unavailable" }, { status: 500 });
  return NextResponse.json({ ok: true, userId, balance });
}
