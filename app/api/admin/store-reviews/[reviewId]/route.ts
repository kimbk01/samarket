import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { setAdminStoreReviewStatus } from "@/lib/admin-business/admin-store-review-status.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PatchBody = { status?: string; reason?: string };

/** 관리자: 리뷰 숨김/복구 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> }
) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const { reviewId } = await context.params;
  const rid = typeof reviewId === "string" ? reviewId.trim() : "";
  if (!rid) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }

  let body: PatchBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const status = String(body.status ?? "").trim();
  if (status !== "visible" && status !== "hidden") {
    return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
  }
  const reason = String(body.reason ?? "").trim().slice(0, 1000) || null;
  // 숨김은 구매자 리뷰를 내리는 L2 조치 — 사유 필수 (복구는 선택).
  if (status === "hidden" && (reason ?? "").length < 2) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  // 신고 화면 「리뷰 숨김」 과 같은 공용 쓰기 (DIPICK 최종 감사 T-10)
  const done = await setAdminStoreReviewStatus({
    sb,
    req,
    actorId: gate.actor.userId,
    reviewId: rid,
    status,
    reason,
  });
  if (!done.ok) {
    return NextResponse.json({ ok: false, error: done.error }, { status: done.status });
  }
  return NextResponse.json({ ok: true, status });
}
