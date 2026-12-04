/**
 * 거래 자동화 정책 (ops_trade_policy 단일 행)
 * GET/PUT — 관리자 세션. PUT 본문: buyerAutoConfirmDays, buyerReviewDeadlineDays
 */
import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { getServiceOrAnonClient } from "@/lib/admin/verify-admin-user-server";
import { requireSupabaseEnv } from "@/lib/env/runtime";
import {

  clampPolicyDays,
  DEFAULT_BUYER_AUTO_CONFIRM_DAYS,
  DEFAULT_BUYER_REVIEW_DEADLINE_DAYS,
} from "@/lib/trade/ops-trade-policy";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const supabaseEnv = requireSupabaseEnv({ requireAnonKey: true });
  if (!supabaseEnv.ok) {
    return NextResponse.json({ ok: false, error: supabaseEnv.error }, { status: 500 });
  }
  const sb = getServiceOrAnonClient(
    supabaseEnv.url,
    supabaseEnv.anonKey,
    supabaseEnv.serviceKey ?? undefined
  );
   
  const sbAny = sb as any;
  try {
    const { data } = await sbAny
      .from("ops_trade_policy")
      .select("id, buyer_auto_confirm_days, buyer_review_deadline_days")
      .eq("id", 1)
      .maybeSingle();
    const row = data as { buyer_auto_confirm_days?: number; buyer_review_deadline_days?: number } | null;
    return NextResponse.json({
      buyerAutoConfirmDays: clampPolicyDays(
        row?.buyer_auto_confirm_days ?? DEFAULT_BUYER_AUTO_CONFIRM_DAYS,
        DEFAULT_BUYER_AUTO_CONFIRM_DAYS
      ),
      buyerReviewDeadlineDays: clampPolicyDays(
        row?.buyer_review_deadline_days ?? DEFAULT_BUYER_REVIEW_DEADLINE_DAYS,
        DEFAULT_BUYER_REVIEW_DEADLINE_DAYS
      ),
    });
  } catch {
    return NextResponse.json({
      buyerAutoConfirmDays: DEFAULT_BUYER_AUTO_CONFIRM_DAYS,
      buyerReviewDeadlineDays: DEFAULT_BUYER_REVIEW_DEADLINE_DAYS,
    });
  }
}

export async function PUT(req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const supabaseEnv = requireSupabaseEnv({ requireAnonKey: true });
  if (!supabaseEnv.ok) {
    return NextResponse.json({ ok: false, error: supabaseEnv.error }, { status: 500 });
  }
  let body: {
    buyerAutoConfirmDays?: number;
    buyerReviewDeadlineDays?: number;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_json_required") }, { status: 400 });
  }
  const d1 = clampPolicyDays(body.buyerAutoConfirmDays ?? DEFAULT_BUYER_AUTO_CONFIRM_DAYS, DEFAULT_BUYER_AUTO_CONFIRM_DAYS);
  const d2 = clampPolicyDays(
    body.buyerReviewDeadlineDays ?? DEFAULT_BUYER_REVIEW_DEADLINE_DAYS,
    DEFAULT_BUYER_REVIEW_DEADLINE_DAYS
  );
  const sbAny = admin.sb;
  const { data: beforeRow } = await sbAny
    .from("ops_trade_policy")
    .select("buyer_auto_confirm_days, buyer_review_deadline_days")
    .eq("id", 1)
    .maybeSingle();
  const now = new Date().toISOString();
  const { error } = await sbAny.from("ops_trade_policy").upsert(
    {
      id: 1,
      buyer_auto_confirm_days: d1,
      buyer_review_deadline_days: d2,
      updated_at: now,
    },
    { onConflict: "id" }
  );
  if (error) {
    return internalErrorResponse("save_failed", "[/api/admin/ops-trade-policy PUT]", error);
  }
  const audit = await appendCommunityAdminAudit(sbAny, req, {
    actorId: admin.userId,
    targetType: "trade_settings",
    targetId: "ops_trade_policy",
    action: "trade_settings.ops_policy_update",
    before: (beforeRow as Record<string, unknown> | null) ?? null,
    after: { buyer_auto_confirm_days: d1, buyer_review_deadline_days: d2 },
  });
  return NextResponse.json({
    ok: true,
    buyerAutoConfirmDays: d1,
    buyerReviewDeadlineDays: d2,
    ...(audit.ok ? {} : { auditWarning: true }),
  });
}
