import { NextRequest, NextResponse } from "next/server";
import { memberOpsListRange, parseMemberOpsListPageIfRequested } from "@/lib/admin/member-ops-list/member-ops-list-page";
import { adminActorLabel, loadAdminActorNames } from "@/lib/admin/load-admin-actor-names";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { isUuidLikeString } from "@/lib/shared/uuid-string";
import { BUSINESS_CASH_CHARGE_REQUESTS_TABLE } from "@/lib/stores/advertising/canonical-business-cash-contract";
import {
  approveBusinessCashTopUpRequest,
  rejectBusinessCashTopUpRequest,
} from "@/lib/stores/advertising/canonical-business-cash-writer";
import {
  safeNotifyOwnerBusinessCashChargeCompleted,
  safeNotifyOwnerBusinessCashChargeRejected,
} from "@/lib/stores/advertising/delivery-ad-business-cash-charge-notify";
import {
  CASH_CHARGE_SUMMARY_BUCKETS,
  loadAdminRequestPeriodSummary,
  parseAdminRequestPeriod,
} from "@/lib/admin/finance/admin-request-period-summary";
import { shouldNotifyOwnerOnCashChargeDecision } from "@/lib/admin/finance/cash-charge-decision-notify";
import { invalidPeriodResponse } from "@/lib/stores/commission/period-input-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Canonical Cash top-up queue.
 * Permission owner = `business` (Store economic authority — same as Coin / store-finance).
 * Do NOT invent a parallel `cash` permission key.
 */

/** CD-2 — load notify fields only; money path stays in approve/reject RPCs. */
async function loadCashChargeNotifyFields(
  sb: SupabaseClient,
  requestId: string
): Promise<{ ownerUserId: string; amountMinor: number } | null> {
  const { data, error } = await sb
    .from(BUSINESS_CASH_CHARGE_REQUESTS_TABLE)
    .select("owner_user_id, amount_minor")
    .eq("id", requestId)
    .maybeSingle();
  if (error || !data) return null;
  const ownerUserId = String((data as { owner_user_id?: string }).owner_user_id ?? "").trim();
  const amountMinor = Math.trunc(Number((data as { amount_minor?: number }).amount_minor) || 0);
  if (!ownerUserId) return null;
  return { ownerUserId, amountMinor };
}

type ChargeRequestRowWithStore = {
  id: string;
  store_id: string;
  owner_user_id: string;
  amount_minor: number;
  status: string;
  created_at: string;
  decided_at: string | null;
  reject_reason: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  proof_file_path?: string | null;
  decided_reason?: string | null;
  admin_user_id?: string | null;
  stores?: { store_name?: string | null } | { store_name?: string | null }[] | null;
};

/**
 * GET — Admin canonical Cash top-up queue.
 * Query: `status` (default PENDING, `all` = no filter), optional `store_id` (UUID → 400 invalid_store_id),
 * optional `limit`/`offset` (R7 server page + `total`), optional `request_id` (single deep-link row).
 * Each row carries `store_name` via the `store_id → stores.id` FK embed (display only; id stays canonical).
 * H-10: optional `from`/`to` (PHT YYYY-MM-DD) → 신청 시각(created_at) 기간. `summary=1` → `periodSummary`
 * (고른 기간 전체 · 상태 필터·쪽과 무관 · `store_id` 는 반영) 신청·승인·반려·대기 건수 / amount_minor 합계.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const status = String(req.nextUrl.searchParams.get("status") ?? "PENDING").trim();
  const storeId = String(req.nextUrl.searchParams.get("store_id") ?? "").trim();
  if (storeId && !isUuidLikeString(storeId)) {
    return NextResponse.json({ ok: false, error: "invalid_store_id" }, { status: 400 });
  }
  // R7: `limit`/`offset` 이 있으면 서버 페이지(20/50/100) + total(count exact) — 고정 100건 상한 없음.
  //     없으면 예전 응답(최근 100건) 그대로. `request_id` = 딥링크 한 건만 (상태 무관하게 찾을 때).
  const page = parseMemberOpsListPageIfRequested(req.nextUrl.searchParams);
  const requestId = String(req.nextUrl.searchParams.get("request_id") ?? "").trim();
  if (requestId && !isUuidLikeString(requestId)) {
    return NextResponse.json({ ok: false, error: "invalid_request_id" }, { status: 400 });
  }
  let q = gate.sb
    .from(BUSINESS_CASH_CHARGE_REQUESTS_TABLE)
    .select(
      "id, store_id, owner_user_id, amount_minor, status, created_at, decided_at, reject_reason, payment_method, payment_reference, proof_file_path, decided_reason, admin_user_id, stores(store_name)",
      page ? { count: "exact" } : undefined
    )
    .order("created_at", { ascending: false });
  if (status && status !== "all") q = q.eq("status", status);
  if (storeId) q = q.eq("store_id", storeId);
  if (requestId) q = q.eq("id", requestId);
  const badPeriod = invalidPeriodResponse(req.nextUrl.searchParams);
  if (badPeriod) return badPeriod;
  const period = parseAdminRequestPeriod(req.nextUrl.searchParams);
  if (period.fromIso) q = q.gte("created_at", period.fromIso);
  if (period.toIso) q = q.lt("created_at", period.toIso);
  q = page ? q.order("id", { ascending: false }).range(...memberOpsListRange(page)) : q.limit(100);
  const [{ data, error, count }, periodSummary] = await Promise.all([
    q,
    req.nextUrl.searchParams.get("summary") === "1"
      ? loadAdminRequestPeriodSummary(gate.sb, {
          table: BUSINESS_CASH_CHARGE_REQUESTS_TABLE,
          timeColumn: "created_at",
          statusColumn: "status",
          amountColumn: "amount_minor",
          period,
          buckets: CASH_CHARGE_SUMMARY_BUCKETS,
          eq: storeId ? { store_id: storeId } : undefined,
        })
      : Promise.resolve(undefined),
  ]);
  if (error) {
    // 광고 감사 2026-12-01: DB 원문을 응답에 싣지 않는다 — 고정 코드 + 서버 로그
    console.error("[admin/business-cash-charges GET] list read failed", error.message);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  const rawRows = (data ?? []) as unknown as ChargeRequestRowWithStore[];
  const actorNames = await loadAdminActorNames(
    gate.sb,
    rawRows.map((r) => r.admin_user_id)
  );
  const requests = rawRows.map(({ stores, ...row }) => {
    const embed = Array.isArray(stores) ? stores[0] : stores;
    const storeName = String(embed?.store_name ?? "").trim();
    const adminId = row.admin_user_id ?? null;
    return { ...row, store_name: storeName || null, admin_name: adminActorLabel(actorNames, adminId) };
  });
  if (page) {
    return NextResponse.json({
      ok: true,
      requests,
      total: count ?? requests.length,
      limit: page.limit,
      offset: page.offset,
      ...(periodSummary !== undefined ? { periodSummary } : {}),
    });
  }
  return NextResponse.json({ ok: true, requests });
}

type PostBody = {
  op?: string;
  requestId?: string;
  reason?: string;
};

/** POST — approve | reject */
export async function POST(req: NextRequest) {
  /** 어드민 감사 2단계 PM1 캐시 충전 승인·반려 (2026-12-03) — 재무(예전 point 키도 인정) */
  const gate = await requireAdminPermission("finance");
  if (!gate.ok) return gate.response;

  let body: PostBody;
  try {
    body = (await req.json()) as PostBody;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const op = String(body.op ?? "").trim();
  const requestId = String(body.requestId ?? "").trim();
  if (!requestId) {
    return NextResponse.json({ ok: false, error: "missing_request_id" }, { status: 400 });
  }

  if (op === "approve") {
    // R2 — Cash 적립(moneyApprove L2)도 확인창 사유 필수 → 감사 after.reason.
    const approveReason = parseAdminReason(body.reason);
    if (!approveReason) {
      return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
    }
    // FIN-04 — the approval RPC re-checks platform admin, refuses self-store approval and requests without a
    // deposit reference, and stores the reason (decided_reason).
    const result = await approveBusinessCashTopUpRequest(gate.sb, {
      adminUserId: gate.actor.userId,
      requestId,
      reason: approveReason,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }
    const notify = await loadCashChargeNotifyFields(gate.sb, requestId);
    await appendAdminRouteAudit(gate.sb, req, {
      actorId: gate.actor.userId,
      targetType: "business_cash_charge_request",
      targetId: requestId,
      action: "business_cash_charge.approve",
      after: {
        idempotent: result.idempotent,
        reason: approveReason,
        ledgerId: result.ledgerId,
        balanceAfterMinor: result.balanceAfterMinor,
        ownerUserId: notify?.ownerUserId ?? null,
        amountMinor: notify?.amountMinor ?? null,
      },
    });
    // R8-h — 이미 승인된 건을 다시 승인(idempotent)하면 완료 알림을 다시 보내지 않는다.
    if (notify && shouldNotifyOwnerOnCashChargeDecision({ idempotent: result.idempotent, hasNotifyTarget: true })) {
      await safeNotifyOwnerBusinessCashChargeCompleted(gate.sb, {
        ownerUserId: notify.ownerUserId,
        requestId,
        amountMinor: notify.amountMinor,
      });
    }
    return NextResponse.json({
      ok: true,
      idempotent: result.idempotent,
      ledgerId: result.ledgerId,
      balanceAfterMinor: result.balanceAfterMinor,
    });
  }

  if (op === "reject") {
    // L2 — 거절 사유는 사장님에게 전달된다. 화면 검증(2자)과 같은 기준을 서버에서도 강제.
    const rejectReason = parseAdminReason(body.reason);
    if (!rejectReason) {
      return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
    }
    const result = await rejectBusinessCashTopUpRequest(gate.sb, {
      adminUserId: gate.actor.userId,
      requestId,
      reason: body.reason,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }
    const notify = await loadCashChargeNotifyFields(gate.sb, requestId);
    await appendAdminRouteAudit(gate.sb, req, {
      actorId: gate.actor.userId,
      targetType: "business_cash_charge_request",
      targetId: requestId,
      action: "business_cash_charge.reject",
      after: {
        idempotent: result.idempotent,
        reason: rejectReason,
        ownerUserId: notify?.ownerUserId ?? null,
        amountMinor: notify?.amountMinor ?? null,
      },
    });
    // R8-h — 이미 반려된 건을 다시 반려(idempotent)하면 알림을 다시 보내지 않는다.
    if (notify && shouldNotifyOwnerOnCashChargeDecision({ idempotent: result.idempotent, hasNotifyTarget: true })) {
      await safeNotifyOwnerBusinessCashChargeRejected(gate.sb, {
        ownerUserId: notify.ownerUserId,
        requestId,
      });
    }
    return NextResponse.json({ ok: true, idempotent: result.idempotent });
  }

  return NextResponse.json({ ok: false, error: "unknown_op" }, { status: 400 });
}
