import { NextRequest, NextResponse } from "next/server";
import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import { GIFT_RPCS } from "@/lib/gift-certificate/gift-certificate-schema";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** POST /api/admin/gift-certificates/instances/[id]/corrective — dedicated Instance admin actions. */
export async function POST(req: NextRequest, ctx: Ctx) {
  /** 재감사 v2 §4-1: 상품권 회수(정지)·되살림·유효기간 보정 = 돈 처리 단일 가드 (재무 키 + 사유 2자 + 감사) */
  const gate = await requireAdminMoneyAction("giftInstanceCorrective", req);
  if (!gate.ok) return gate.response;

  const id = s((await ctx.params).id);
  if (!id) return NextResponse.json({ ok: false, error: "id_required" }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const action = s(body.action).toLowerCase();
  const reason = gate.reason ?? "";

  let rpcName: string | null = null;
  let args: Record<string, unknown> = {
    p_instance_id: id,
    p_operator_id: gate.actor.userId,
    p_reason: reason,
  };

  if (action === "suspend") {
    rpcName = GIFT_RPCS.instanceSuspend;
  } else if (action === "resume") {
    rpcName = GIFT_RPCS.instanceResume;
  } else if (action === "adjust_validity") {
    rpcName = GIFT_RPCS.instanceAdjustValidity;
    const untilRaw = body.validUntil ?? body.valid_until;
    args = {
      ...args,
      p_valid_until:
        untilRaw == null || s(untilRaw) === ""
          ? null
          : s(untilRaw).slice(0, 10),
    };
  } else {
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  }

  const { data, error } = await gate.sb.rpc(rpcName, args);
  if (error) {
    return internalErrorResponse("save_failed", "[/api/admin/gift-certificates/instances/[id]/corrective POST]", error);
  }
  const result = data as { ok?: boolean; error?: string } | null;
  if (result && result.ok === false) {
    return NextResponse.json({ ok: false, error: result.error || "rpc_failed" }, { status: 400 });
  }
  await gate.audit({
    targetType: "gift_certificate_instance",
    targetId: id,
    action: `gift_certificate_instance.${action}`,
    after: {
      ...(action === "adjust_validity" ? { validUntil: args.p_valid_until ?? null } : {}),
    },
  });
  return NextResponse.json({ ok: true, result: data });
}
