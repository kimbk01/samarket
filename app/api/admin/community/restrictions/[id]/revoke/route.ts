import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { communitySanctionRpcErrorStatus } from "@/lib/admin/community-admin/community-sanction-input";
import { notifyCommunitySanction } from "@/lib/notifications/notify-community-moderation";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/community/restrictions/:id/revoke — 활동 제한 해제 · 경고 철회 (L2, 사유 필수)
 * body: { reason } → { ok, id, user_id, kind } | 409 { error: 'not_active' } (이미 해제됨·기간이 끝남 — 만료는 라우트가 먼저 판정)
 * 경고(sanction_type = warning)면 「경고 철회」(C9): 같은 해제 함수 · 감사 `community_sanction.withdraw_warning` · 알림 「경고 철회」.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireCommunityAdmin("moderation");
  if (!admin.ok) return admin.response;
  const sb = admin.sb;

  const { id } = await ctx.params;
  const sid = id?.trim();
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(body?.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });

  const { data: before } = await sb
    .from("sanctions")
    .select("id, user_id, sanction_type, restriction, end_at, revoked_at")
    .eq("id", sid)
    .maybeSingle();

  // 이미 끝난 제한(만료)은 해제하지 않는다 — 해제 함수 `admin_revoke_community_sanction` 은 revoked_at 만 보고 end_at 은 보지 않아
  // (운영 정의 2026-12-02 읽기 전용 확인) 그대로 부르면 만료된 제한도 「해제」되고 회원에게 해제 알림이 간다(재감사 낮음 5).
  // 그래서 라우트가 먼저 판정하고, 동시에 다른 관리자가 해제한 경쟁은 함수 결과(not_active)로 받는다.
  const pre = (before ?? null) as { end_at?: string | null; revoked_at?: string | null } | null;
  if (pre && (pre.revoked_at || (pre.end_at && Date.parse(pre.end_at) <= Date.now()))) {
    return NextResponse.json({ ok: false, error: "not_active" }, { status: communitySanctionRpcErrorStatus("not_active") });
  }

  const { data, error } = await sb.rpc("admin_revoke_community_sanction", {
    p_sanction_id: sid,
    p_actor_id: admin.userId,
    p_reason: reason,
  });
  if (error) return internalErrorResponse("save_failed", "[/api/admin/community/restrictions/[id]/revoke POST]", error);
  const r = (data ?? {}) as { ok?: boolean; error?: string; id?: string; user_id?: string };
  if (r.ok !== true) {
    const err = String(r.error ?? "revoke_failed");
    return NextResponse.json({ ok: false, error: err }, { status: communitySanctionRpcErrorStatus(err) });
  }
  const userId = String(r.user_id ?? "");
  const prev = (before ?? null) as { restriction?: string | null; sanction_type?: string; end_at?: string | null } | null;
  const restriction =
    prev?.restriction === "post" || prev?.restriction === "comment" || prev?.restriction === "all"
      ? prev.restriction
      : null;

  const isWarning = prev?.sanction_type === "warning";

  let notifyWarning = false;
  if (userId) {
    try {
      await notifyCommunitySanction(sb, {
        userId,
        sanctionId: sid,
        kind: isWarning ? "warning_withdrawn" : "revoked",
        restriction,
        reason,
      });
    } catch (e) {
      notifyWarning = true;
      console.error("[community-restrictions] revoke notify", e instanceof Error ? e.message : e);
    }
  }
  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: admin.userId,
    targetType: "community_sanction",
    targetId: sid,
    action: isWarning ? "community_sanction.withdraw_warning" : "community_sanction.revoke",
    reason,
    before: prev ? { ...prev, revoked_at: null } : null,
    after: { user_id: userId, revoked: true },
  });

  return NextResponse.json({
    ok: true,
    id: sid,
    user_id: userId,
    kind: isWarning ? "warning" : "community_restriction",
    ...(audit.ok ? {} : { auditWarning: true }),
    ...(notifyWarning ? { sideEffectWarning: true } : {}),
  });
}
