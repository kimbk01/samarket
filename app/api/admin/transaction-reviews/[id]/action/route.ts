import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import type { ReviewModerationActionType } from "@/lib/types/admin-review";
import { decideTradeRatingDispute } from "@/lib/trade/trade-rating";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED: ReviewModerationActionType[] = [
  "hide_review",
  "restore_review",
  "review_only",
  "recalculate_trust",
  "dispute_accept",
  "dispute_reject",
];

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;

  const { id: reviewId } = await ctx.params;
  if (!reviewId?.trim()) {
    return NextResponse.json({ ok: false, error: "review_id_required" }, { status: 400 });
  }

  let body: { action?: string; note?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const action = String(body.action ?? "").trim() as ReviewModerationActionType;
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
  if (!ALLOWED.includes(action)) {
    return NextResponse.json({ ok: false, error: "unsupported_action" }, { status: 400 });
  }
  // 숨김·복원은 사유 필수 (설계 v2 §D-5)
  if (
    (action === "hide_review" || action === "restore_review" || action === "dispute_accept" || action === "dispute_reject") &&
    note.length < 2
  ) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }

  const sbAny = admin.sb;

  const { data: row, error: fetchErr } = await sbAny
    .from("transaction_reviews")
    .select("id, reviewee_id, is_hidden_by_admin")
    .eq("id", reviewId)
    .maybeSingle();

  if (fetchErr) {
    return internalErrorResponse("save_failed", "[/api/admin/transaction-reviews/[id]/action POST]", fetchErr);
  }
  if (!row) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const revieweeId = String((row as { reviewee_id?: string }).reviewee_id ?? "");
  const wasHidden = (row as { is_hidden_by_admin?: boolean | null }).is_hidden_by_admin === true;

  // CREW REP S5 — 받은 아쉬워요 이의 결정: 인정 = 평가 제외(reversed), 기각 = 반영(revealed). 다음 매일 동기화에서 점수 반영.
  if (action === "dispute_accept" || action === "dispute_reject") {
    const r = await decideTradeRatingDispute(sbAny, {
      reviewId,
      adminId: admin.userId,
      decision: action === "dispute_accept" ? "accepted" : "rejected",
      note,
    });
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
  }

  if (action === "hide_review" || action === "restore_review") {
    // 재감사 v2 V-3: 숨김 칸 저장 실패는 실패로 돌려준다 (예전처럼 칸 없음 오류를 삼키고 성공 처리하지 않는다).
    const hide = action === "hide_review";
    const { data: updated, error } = await sbAny
      .from("transaction_reviews")
      .update({ is_hidden_by_admin: hide, admin_note: note })
      .eq("id", reviewId)
      .select("id");
    if (error) {
      return internalErrorResponse("save_failed", "[/api/admin/transaction-reviews/[id]/action POST]", error);
    }
    if (!Array.isArray(updated) || updated.length === 0) {
      return NextResponse.json({ ok: false, error: "not_updated" }, { status: 409 });
    }
  }

  await sbAny.from("moderation_actions").insert({
    target_type: "transaction_review",
    target_id: reviewId,
    action_type: action,
    action_note: note || undefined,
    actor_admin_id: admin.userId,
  });

  const audit = await appendCommunityAdminAudit(sbAny, req, {
    actorId: admin.userId,
    targetType: "transaction_review",
    targetId: reviewId,
    action: `transaction_review.${action}`,
    reason: note || null,
    before:
      action === "hide_review" || action === "restore_review" ? { is_hidden_by_admin: wasHidden } : null,
    after: {
      revieweeId,
      ...(action === "hide_review" || action === "restore_review" ? { is_hidden_by_admin: action === "hide_review" } : {}),
    },
  });

  return NextResponse.json({ ok: true, ...(audit.ok ? {} : { auditWarning: true }) });
}
