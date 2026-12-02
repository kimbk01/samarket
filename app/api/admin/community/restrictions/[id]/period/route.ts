import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  COMMUNITY_RESTRICTION_DAY_OPTIONS,
  communitySanctionRpcErrorStatus,
} from "@/lib/admin/community-admin/community-sanction-input";
import { notifyCommunitySanction } from "@/lib/notifications/notify-community-moderation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 기간 변경 DB 함수 (마이그레이션 20271202240200) */
const CHANGE_SANCTION_PERIOD_RPC = "admin_change_community_sanction_period";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingRpc(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(String(error.message ?? ""));
}

/**
 * POST /api/admin/community/restrictions/:id/period — 활동 제한 기간 변경(연장·단축) (C9 · L2, 사유 필수)
 * body: { days: 1|3|7|30|null(영구), expectedEndAt: string|null (화면이 본 종료 시각), reason }
 * 새 종료 = 제한 시작 + days 일. → { ok, id, user_id, end_at, before_end_at }
 * 409 conflict(다른 관리자가 먼저 바꿈) · not_active(이미 해제·만료) · 400 end_in_past · no_change · invalid_kind(경고)
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireCommunityAdmin("moderation");
  if (!admin.ok) return admin.response;
  const sb = admin.sb;

  const { id } = await ctx.params;
  const sid = String(id ?? "").trim();
  if (!UUID_RE.test(sid)) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });

  let days: number | null = null;
  if (body.days != null && body.days !== "") {
    const n = Number(body.days);
    if (!(COMMUNITY_RESTRICTION_DAY_OPTIONS as readonly number[]).includes(n)) {
      return NextResponse.json({ ok: false, error: "invalid_days" }, { status: 400 });
    }
    days = n;
  }
  if (!("expectedEndAt" in body)) return NextResponse.json({ ok: false, error: "expected_end_at_required" }, { status: 400 });
  // 화면이 받은 원문 문자열 그대로 보낸다 — 운영 end_at 은 마이크로초(예 `…:00.123456+00:00`)라 `toISOString()`(밀리초)으로
  // 자르면 DB 비교가 항상 다르다고 나왔다(재감사 높음). DB 함수도 양쪽을 밀리초로 잘라 비교한다(마이그레이션 20271202240200).
  let expectedEndAt: string | null = null;
  if (body.expectedEndAt != null && body.expectedEndAt !== "") {
    const raw = String(body.expectedEndAt).trim();
    if (raw.length > 64 || !Number.isFinite(Date.parse(raw))) {
      return NextResponse.json({ ok: false, error: "invalid_expected_end_at" }, { status: 400 });
    }
    expectedEndAt = raw;
  }

  const { data, error } = await sb.rpc(CHANGE_SANCTION_PERIOD_RPC, {
    p_sanction_id: sid,
    p_days: days,
    p_expected_end_at: expectedEndAt,
    p_actor_id: admin.userId,
    p_reason: reason,
  });
  if (error) {
    return isMissingRpc(error)
      ? NextResponse.json({ ok: false, error: "rpc_missing" }, { status: 503 })
      : NextResponse.json({ ok: false, error: "period_change_failed" }, { status: 500 });
  }
  const r = (data ?? {}) as {
    ok?: boolean;
    error?: string;
    id?: string;
    user_id?: string;
    restriction?: string | null;
    before_end_at?: string | null;
    end_at?: string | null;
  };
  if (r.ok !== true) {
    const err = String(r.error ?? "period_change_failed");
    return NextResponse.json({ ok: false, error: err }, { status: communitySanctionRpcErrorStatus(err) });
  }
  const userId = String(r.user_id ?? "");
  const endAt = r.end_at ?? null;
  const restriction = r.restriction === "post" || r.restriction === "comment" || r.restriction === "all" ? r.restriction : null;

  let notifyWarning = false;
  if (userId) {
    try {
      await notifyCommunitySanction(sb, {
        userId,
        sanctionId: sid,
        kind: "period_changed",
        restriction,
        endAt,
        reason,
        dedupeId: endAt ?? "permanent",
      });
    } catch (e) {
      notifyWarning = true;
      console.error("[community-restrictions] period notify", e instanceof Error ? e.message : e);
    }
  }
  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: admin.userId,
    targetType: "community_sanction",
    targetId: sid,
    action: "community_sanction.change_period",
    reason,
    before: { end_at: r.before_end_at ?? null },
    after: { user_id: userId, restriction, days, end_at: endAt },
  });

  return NextResponse.json({
    ok: true,
    id: sid,
    user_id: userId,
    before_end_at: r.before_end_at ?? null,
    end_at: endAt,
    ...(audit.ok ? {} : { auditWarning: true }),
    ...(notifyWarning ? { sideEffectWarning: true } : {}),
  });
}
