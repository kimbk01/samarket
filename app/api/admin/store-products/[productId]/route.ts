import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { adminStoreProductMemoMissing, isAdminStoreProductAction } from "@/lib/stores/admin-store-product-ops";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { executeAdminStoreProductOp } from "@/lib/admin-business/admin-store-product-op.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PatchBody = {
  action?: string;
  reason?: string;
  memo?: string;
  name?: string;
  price?: number;
};

/**
 * Admin product ops on store_products SSOT.
 * block / hide / activate / sold_out / approve_review / reject_review /
 * correct_name / correct_price / archive(=hidden)
 * 쓰기·잠금·캐시 무효화·감사 = `executeAdminStoreProductOp` (매장 신고 「상품 차단」 조치와 공용).
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ productId: string }> }
) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const { productId } = await context.params;
  const id = typeof productId === "string" ? productId.trim() : "";
  if (!id) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }

  let body: PatchBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const actionRaw = String(body.action ?? "").trim();
  if (!isAdminStoreProductAction(actionRaw)) {
    return NextResponse.json({ ok: false, error: "unknown_action" }, { status: 400 });
  }
  const memo = String(body.memo ?? "").trim() || null;
  if (adminStoreProductMemoMissing(actionRaw, memo)) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }
  // R2 — 확인창 사유(L2)는 감사 after.reason 에 남긴다. 검수 승인(approve L2)도 사유 필수.
  const reason = parseAdminReason(body.reason ?? body.memo);
  if (actionRaw === "approve_review" && !reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const done = await executeAdminStoreProductOp({
    sb,
    req,
    actorId: gate.actor.userId,
    productId: id,
    action: actionRaw,
    memo,
    reason,
    name: body.name,
    price: body.price,
  });
  if (!done.ok) {
    return NextResponse.json({ ok: false, error: done.error }, { status: done.status });
  }

  return NextResponse.json({ ok: true });
}
