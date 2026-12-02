import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { permissionKeyAllowed } from "@/lib/admin/admin-user-server";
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
 * body: { decision: 'accepted'|'rejected', reason }
 * 인정 = 연결 제재 해제 + 숨긴 글·댓글 다시 공개 + 판정 기록 + 문의 종료(고객지원 「처리 완료」)를 DB 함수 한 번(한 트랜잭션)
 * → 커밋 뒤 감사·회원 알림(판정 결과 알림은 인정·기각 모두 · 답변 유무와 무관).
 * 회원에게 보낼 답변은 이 API 가 아니라 기존 고객지원 답변 API(`PATCH /api/admin/support/cases/:id` action=reply)로 같은 문의에 기록한다.
 * 권한 = 정보 공유 제재(`moderation` = reports 키 — 해제 API 와 같은 가드) **그리고** 고객지원(`support` — 이 문의를 읽는 원본 가드).
 * → { ok, decision, sanctionRevoked, postRestored, commentRestored } · 409 conflict(이미 판정됨) · 404 · 400 not_appeal
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ caseId: string }> }) {
  const admin = await requireCommunityAdmin("moderation");
  if (!admin.ok) return admin.response;
  if (!admin.actor.isSuperAdmin && !permissionKeyAllowed(admin.actor.permissions, "support")) {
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

  const { data, error } = await sb.rpc(COMMUNITY_APPEAL_DECIDE_RPC, {
    p_case_id: cid,
    p_decision: decision,
    p_reason: reason,
    p_actor_id: admin.userId,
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
    ...(side.auditWarning ? { auditWarning: true } : {}),
    ...(side.sideEffectWarning ? { sideEffectWarning: true } : {}),
  });
}
