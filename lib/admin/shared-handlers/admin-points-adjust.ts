/**
 * 공용 관리자 처리 (원래 app/api/admin/points/adjust/route.ts 본문 그대로 이동). 서버 전용.
 * 원래 라우트(권한 키 `point`)와 거래 Admin 라우트(O-2 활성 관리자 전원)가 같은 처리를 공유한다 — 데이터·규칙 SSOT 하나.
 */
import "server-only";
import type { SharedAdminHandlerGate } from "@/lib/admin/shared-handlers/shared-admin-handler-gate";
import { NextRequest, NextResponse } from "next/server";
import { sumUserPointLedger } from "@/lib/points/user-point-ledger";
import { translate } from "@/lib/i18n/messages";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { notifyUserPointAdminAdjusted } from "@/lib/notifications/notify-user-points";

/**
 * 관리자 지급·회수 서비스 구분 (정보 공유 5단계 B · 설계 D6) — 정보 공유 화면(포인트·회원 상세)에서 한 것만 `community`.
 * 공통·재무·마켓 화면은 보내지 않는다(null). 원장 `point_ledger.service_domain` (20271202250200).
 */
export function parseAdminPointAdjustServiceDomain(raw: unknown): "community" | null {
  return typeof raw === "string" && raw.trim().toLowerCase() === "community" ? "community" : null;
}


/**
 * Resolve Admin Point money authority from ledger SUM only.
 * profiles.points is projection/cache — never used as adjust gate/preview.
 */
async function readCanonicalAdminPointBalance(
  sb: Parameters<typeof sumUserPointLedger>[0],
  userId: string
): Promise<{ ok: true; balance: number } | { ok: false; error: string }> {
  const summed = await sumUserPointLedger(sb, userId);
  if (!summed.ok) return { ok: false, error: summed.error };
  return { ok: true, balance: summed.sum };
}

/**
 * POST /api/admin/points/adjust
 * Writer: RPC admin_adjust_user_points (admin_credit / admin_debit · actor_id · idempotency_key unique).
 * op: "credit" | "debit"
 */
export async function handleAdminPointsAdjustPost(
  gate: SharedAdminHandlerGate,
  req: NextRequest) {

  const body = (await req.json().catch(() => ({}))) as {
    op?: string;
    userId?: string;
    amount?: number;
    reason?: string;
    memo?: string;
    idempotencyKey?: string;
    /** 정보 공유 5단계 B — 정보 공유 화면에서 한 지급·회수만 `community` (원장 service_domain). 그 외 값은 버림 */
    serviceDomain?: string;
  };

  const op = String(body.op ?? "").trim().toLowerCase();
  const userId = String(body.userId ?? "").trim();
  const amount = Math.trunc(Number(body.amount) || 0);
  const reason = String(body.reason ?? "").trim();
  const memo = String(body.memo ?? "").trim();
  const serviceDomain = parseAdminPointAdjustServiceDomain(body.serviceDomain);
  // 원장 설명 = 회원에게 보이는 공개 사유만. 내부 메모는 감사 기록(after.memo)에만 남긴다.
  const description = reason;

  if (op !== "credit" && op !== "debit") {
    return NextResponse.json({ ok: false, error: "invalid_op" }, { status: 400 });
  }
  if (!userId || amount < 1 || !reason) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  const before = await readCanonicalAdminPointBalance(gate.sb, userId);
  if (!before.ok) {
    return NextResponse.json({ ok: false, error: before.error }, { status: 500 });
  }
  const balanceBefore = before.balance;
  // 잔액 부족 판정은 RPC 가 회원 행을 잠근 뒤 한다 (같은 키 재요청은 기존 결과를 돌려준다).

  const idempotencyKey = String(body.idempotencyKey ?? "").trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) {
    return NextResponse.json({ ok: false, error: "idempotency_key_required" }, { status: 400 });
  }

  // 원자 RPC (M7): 회원 행 잠금 → 같은 키 재요청이면 기존 결과 → 잔액 확인 → 원장(actor_id) 기록.
  const delta = op === "credit" ? amount : -amount;
  const { data: rpc, error: rpcErr } = await gate.sb.rpc("admin_adjust_user_points", {
    p_user_id: userId,
    p_delta: delta,
    p_description: description.slice(0, 500),
    p_actor_id: gate.actor.userId,
    p_idempotency_key: idempotencyKey,
    // 정보 공유 화면에서만 보낸다 — 없으면 기존 5인자 호출 그대로 (DB 기본값 null)
    ...(serviceDomain ? { p_service_domain: serviceDomain } : {}),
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

  await appendCommunityAdminAudit(gate.sb, req, {
    actorId: gate.actor.userId,
    targetType: "user_points",
    targetId: userId,
    action: op === "credit" ? "admin_point_credit" : "admin_point_debit",
    reason,
    before: { balance: balanceBefore },
    after: {
      amount: delta,
      balance_after: res.balance_after ?? null,
      ledger_id: res.ledger_id ?? null,
      idempotency_key: idempotencyKey,
      duplicate: res.duplicate === true,
      memo: memo || null,
      service_domain: serviceDomain,
    },
  });

  // 정보 공유 4단계 C15: 회원 알림 — 새 원장 행일 때만(같은 키 재요청 = 이미 보냄). 알림 실패는 지급 결과를 바꾸지 않는다.
  // 거래 경로(`/api/admin/trade/points/adjust`)도 이 공용 처리기를 써서 알림이 함께 간다 — 같은 회원 포인트 잔액이 바뀌는
  // 돈 변동이라 어느 화면에서 지급·회수했든 회원이 알아야 한다(의도적으로 유지).
  // notified = 알림 행이 실제로 들어갔을 때만 true (appendUserNotification 이 false 를 돌려주면 false).
  let notified = false;
  if (res.duplicate !== true && res.ledger_id) {
    try {
      notified = (await notifyUserPointAdminAdjusted(gate.sb, {
        userId,
        op,
        amount,
        reason,
        balanceAfter: typeof res.balance_after === "number" ? res.balance_after : null,
        ledgerId: res.ledger_id,
      })) === true;
    } catch (e) {
      console.error("[admin/points/adjust] member notify failed", e);
    }
  }

  return NextResponse.json({
    ok: true,
    notified,
    op,
    amount,
    balanceBefore,
    balanceAfter: res.balance_after ?? null,
    ledgerId: res.ledger_id ?? null,
    duplicate: res.duplicate === true,
  });
}

/** GET balance preview for confirm UI — ledger SUM authority only. */
export async function handleAdminPointsBalanceGet(
  gate: SharedAdminHandlerGate,
  req: NextRequest) {
  const userId = new URL(req.url).searchParams.get("userId")?.trim() ?? "";
  if (!userId) return NextResponse.json({ ok: false, error: "userId_required" }, { status: 400 });
  const balance = await readCanonicalAdminPointBalance(gate.sb, userId);
  if (!balance.ok) {
    return NextResponse.json({ ok: false, error: balance.error }, { status: 500 });
  }
  return NextResponse.json({ ok: true, userId, balance: balance.balance });
}
