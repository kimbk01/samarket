import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { scopedPermissionVerdict } from "@/lib/admin/access/admin-permission-scope";
import { SUPPORT_MESSAGE_BODY_MAX } from "@/lib/support/support-case-service";
import {
  afterCommunityAppealDecision,
  COMMUNITY_APPEAL_DECIDE_RPC,
  communityAppealDecideErrorStatus,
  isMissingRpcError,
  type CommunityAppealDecideRpcOk,
} from "@/app/api/admin/community/appeals/community-appeals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/community/appeals/:caseId/decide — 이의 인정·기각 (설계 §4-3 C10 · §5-4 L2 · 사유 필수)
 * body: { decision: 'accepted'|'rejected', reason, reply?: string (회원에게 보일 답변 — 같은 트랜잭션에서 문의에 공개 답변으로 기록) }
 * 인정 = 연결 제재 해제 + 숨긴 글·댓글 다시 공개 + 판정 기록 + 답변(선택) + 문의 종료(고객지원 「처리 완료」와 같은 칸)를 DB 함수
 * 한 번(한 트랜잭션) → 커밋 뒤 감사·회원 알림 「판정 결과」 1건(해제·다시 공개·답변 등록을 본문에 합침 · 인정·기각 모두).
 * 판정 없는 「답변만 보내기」는 기존 고객지원 답변 API(`PATCH /api/admin/support/cases/:id` action=reply) 그대로.
 * 권한 = 정보 공유 제재(`moderation` = reports 키 — 해제 API 와 같은 가드) **그리고** 고객지원(`support` — 이 문의를 읽는 원본 가드).
 * → { ok, decision, sanctionRevoked, postRestored, commentRestored, caseClosed, replied } · 409 conflict(이미 판정됨) · 404 · 400 not_appeal
 *   · 400 reply_case_closed(닫힌 문의에는 답변을 받지 않음 — 고객지원 규칙과 같다, 판정은 답변 없이 가능)
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ caseId: string }> }) {
  const admin = await requireCommunityAdmin("moderation");
  if (!admin.ok) return admin.response;
  // 정보 공유 5단계 D7: 정보 공유 이의신청(판정 DB 함수가 정보 공유 제재 이의신청만 받는다)이라 범위 = 정보 공유 → `community` 키도 인정
  if (!scopedPermissionVerdict(admin.actor, "support", "community")) {
    return NextResponse.json({ ok: false, error: "forbidden_permission", permission: "support" }, { status: 403 });
  }
  const sb = admin.sb;

  const { caseId } = await ctx.params;
  const cid = String(caseId ?? "").trim();
  if (!UUID_RE.test(cid)) return NextResponse.json({ ok: false, error: "invalid_case_id" }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const decision = String(body?.decision ?? "").trim();
  if (decision !== "accepted" && decision !== "rejected") {
    return NextResponse.json({ ok: false, error: "invalid_decision" }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(body?.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  // 회원에게 보일 관리자 답변(선택) — 판정 DB 함수가 같은 트랜잭션에서 문의에 공개 답변으로 기록(판정 409 면 답변도 없음)
  if (body?.reply != null && typeof body.reply !== "string") {
    return NextResponse.json({ ok: false, error: "invalid_reply" }, { status: 400 });
  }
  const reply = typeof body?.reply === "string" ? body.reply.trim().slice(0, SUPPORT_MESSAGE_BODY_MAX) : "";

  const { data, error } = await sb.rpc(COMMUNITY_APPEAL_DECIDE_RPC, {
    p_case_id: cid,
    p_decision: decision,
    p_reason: reason,
    p_actor_id: admin.userId,
    p_reply: reply || null,
  });
  if (error) {
    return isMissingRpcError(error)
      ? NextResponse.json({ ok: false, error: "rpc_missing" }, { status: 503 })
      : NextResponse.json({ ok: false, error: "decide_failed" }, { status: 500 });
  }
  const r = (data ?? {}) as Partial<CommunityAppealDecideRpcOk> & { ok?: boolean; error?: string; decided_at?: string };
  if (r.ok !== true || !r.id) {
    const code = String(r.error ?? "decide_failed");
    return NextResponse.json(
      {
        ok: false,
        error: code,
        ...(code === "conflict" ? { decision: r.decision ?? null, decidedAt: r.decided_at ?? null } : {}),
      },
      { status: communityAppealDecideErrorStatus(code) }
    );
  }
  const result = r as CommunityAppealDecideRpcOk;
  const side = await afterCommunityAppealDecision(sb, req, { actorId: admin.userId, caseId: cid, reason, result });

  return NextResponse.json({
    ok: true,
    id: result.id,
    decision: result.decision,
    sanctionRevoked: result.sanction_revoked === true,
    postRestored: result.post_restored === true,
    commentRestored: result.comment_restored === true,
    caseClosed: result.case_closed === true,
    replied: Boolean(result.reply_message_id),
    ...(side.auditWarning ? { auditWarning: true } : {}),
    ...(side.sideEffectWarning ? { sideEffectWarning: true } : {}),
  });
}
