import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import {
  loadCoinCashConversionPolicy,
  updateCoinCashConversionPolicy,
} from "@/lib/finance/conversion-policy";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/finance/conversion-policy */
export async function GET() {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const policy = await loadCoinCashConversionPolicy(gate.sb);
  if (!policy) return NextResponse.json({ ok: false, error: "policy_missing" }, { status: 404 });
  return NextResponse.json({ ok: true, policy });
}

/** PATCH /api/admin/finance/conversion-policy — requires confirm on client + `reason` (L2) */
export async function PATCH(req: NextRequest) {
  /** 어드민 감사 2단계 PM1 Coin→Cash 환율 정책 (2026-12-03) — 재무(예전 point 키도 인정) */
  const gate = await requireAdminPermission("finance");
  if (!gate.ok) return gate.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  /** R2 — 전환 정책 저장(pointPolicySave · L2) 사유 필수 → 감사 `after.reason`. */
  const reason = parseAdminReason(body.reason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }
  const before = await loadCoinCashConversionPolicy(gate.sb).catch(() => null);
  const result = await updateCoinCashConversionPolicy(gate.sb, {
    adminUserId: gate.actor.userId,
    enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
    ratePesosPerPoint:
      body.ratePesosPerPoint == null ? undefined : Number(body.ratePesosPerPoint),
    minimumCoin: body.minimumCoin == null ? undefined : Math.trunc(Number(body.minimumCoin)),
    conversionUnit:
      body.conversionUnit == null ? undefined : Math.trunc(Number(body.conversionUnit)),
    maximumConversionsPerDay:
      body.maximumConversionsPerDay === undefined
        ? undefined
        : body.maximumConversionsPerDay == null
          ? null
          : Math.trunc(Number(body.maximumConversionsPerDay)),
    maximumConversionsPerWeek:
      body.maximumConversionsPerWeek === undefined
        ? undefined
        : body.maximumConversionsPerWeek == null
          ? null
          : Math.trunc(Number(body.maximumConversionsPerWeek)),
    maximumConversionsPerMonth:
      body.maximumConversionsPerMonth === undefined
        ? undefined
        : body.maximumConversionsPerMonth == null
          ? null
          : Math.trunc(Number(body.maximumConversionsPerMonth)),
    minimumIntervalHours:
      body.minimumIntervalHours === undefined
        ? undefined
        : body.minimumIntervalHours == null
          ? null
          : Math.trunc(Number(body.minimumIntervalHours)),
    dailyLimitCoin:
      body.dailyLimitCoin === undefined
        ? undefined
        : body.dailyLimitCoin == null
          ? null
          : Math.trunc(Number(body.dailyLimitCoin)),
    monthlyLimitCoin:
      body.monthlyLimitCoin === undefined
        ? undefined
        : body.monthlyLimitCoin == null
          ? null
          : Math.trunc(Number(body.monthlyLimitCoin)),
  });

  if (!result.ok) {
    return adminErrorResponse(result.error, 400);
  }
  await appendAdminRouteAudit(gate.sb, req, {
    actorId: gate.actor.userId,
    targetType: "coin_cash_conversion_policy",
    targetId: "global",
    action: "conversion_policy.update",
    before: (before as Record<string, unknown> | null) ?? null,
    after: { ...((result.policy as Record<string, unknown> | null) ?? {}), reason },
  });
  return NextResponse.json({ ok: true, policy: result.policy });
}
