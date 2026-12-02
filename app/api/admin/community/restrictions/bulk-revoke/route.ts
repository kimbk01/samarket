import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { notifyCommunitySanction } from "@/lib/notifications/notify-community-moderation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 한 번에 해제할 수 있는 제한 수 — 활동 제한 일괄 제재와 같은 상한 */
const BULK_MAX = 50;

type ItemResult = { id: string; ok: true; userId: string } | { id: string; ok: false; error: string };

/**
 * POST /api/admin/community/restrictions/bulk-revoke — 활동 제한 일괄 해제 (C9 · 보조 L2, 사유 필수)
 * body: { ids: string[] (1~50), reason } → { ok, revoked, failed, results: [{ id, ok, userId? , error? }] }
 * 제한마다 단건 해제와 같은 함수(`admin_revoke_community_sanction`)·알림(해제)·감사(`community_sanction.revoke`).
 * 활동 제한만 — 경고는 `not_restriction`(경고 철회는 단건 시트). 이미 해제·만료된 제한은 `not_active`
 * (만료는 라우트가 먼저 판정 — 해제 함수는 end_at 을 보지 않는다 · 해제 경쟁은 함수 결과).
 */
export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("moderation");
  if (!admin.ok) return admin.response;
  const sb = admin.sb;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(body?.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  const rawIds = Array.isArray(body?.ids) ? body.ids : null;
  if (!rawIds) return NextResponse.json({ ok: false, error: "ids_required" }, { status: 400 });
  const ids = [...new Set(rawIds.map((v) => String(v ?? "").trim()))];
  if (ids.length === 0) return NextResponse.json({ ok: false, error: "ids_required" }, { status: 400 });
  if (ids.length > BULK_MAX) {
    return NextResponse.json({ ok: false, error: "too_many_items", params: { max: BULK_MAX } }, { status: 400 });
  }
  if (ids.some((id) => !UUID_RE.test(id))) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  const { data: beforeRows, error: beforeErr } = await sb
    .from("sanctions")
    .select("id, user_id, sanction_type, restriction, end_at, revoked_at")
    .eq("scope", "community")
    .in("id", ids);
  if (beforeErr) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  const before = new Map(
    ((beforeRows ?? []) as { id: string; user_id: string; sanction_type: string; restriction: string | null; end_at: string | null; revoked_at: string | null }[]).map(
      (r) => [r.id, r]
    )
  );

  const results: ItemResult[] = [];
  const nowMs = Date.now();
  let auditWarning = false;
  let sideEffectWarning = false;
  for (const sid of ids) {
    const prev = before.get(sid);
    if (!prev) {
      results.push({ id: sid, ok: false, error: "not_found" });
      continue;
    }
    if (prev.sanction_type !== "community_restriction") {
      results.push({ id: sid, ok: false, error: "not_restriction" });
      continue;
    }
    // 이미 해제·만료된 제한은 함수를 부르지 않는다 — 해제 함수는 end_at 을 보지 않아 만료된 제한도 「해제」하고 알림을 보낸다
    // (운영 정의 2026-12-02 확인). 읽은 뒤 다른 관리자가 해제한 경쟁은 함수 결과(not_active)로 받는다.
    if (prev.revoked_at || (prev.end_at && Date.parse(prev.end_at) <= nowMs)) {
      results.push({ id: sid, ok: false, error: "not_active" });
      continue;
    }
    const { data, error } = await sb.rpc("admin_revoke_community_sanction", {
      p_sanction_id: sid,
      p_actor_id: admin.userId,
      p_reason: reason,
    });
    if (error) {
      results.push({ id: sid, ok: false, error: "revoke_failed" });
      continue;
    }
    const r = (data ?? {}) as { ok?: boolean; error?: string; user_id?: string };
    if (r.ok !== true) {
      results.push({ id: sid, ok: false, error: String(r.error ?? "revoke_failed") });
      continue;
    }
    const userId = String(r.user_id ?? prev.user_id ?? "");
    const restriction =
      prev.restriction === "post" || prev.restriction === "comment" || prev.restriction === "all" ? prev.restriction : null;
    if (userId) {
      try {
        await notifyCommunitySanction(sb, { userId, sanctionId: sid, kind: "revoked", restriction, reason });
      } catch (e) {
        sideEffectWarning = true;
        console.error("[community-restrictions] bulk revoke notify", e instanceof Error ? e.message : e);
      }
    }
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: admin.userId,
      targetType: "community_sanction",
      targetId: sid,
      action: "community_sanction.revoke",
      reason,
      before: { ...prev, revoked_at: null },
      after: { user_id: userId, revoked: true, bulk: true },
    });
    if (!audit.ok) auditWarning = true;
    results.push({ id: sid, ok: true, userId });
  }

  const revoked = results.filter((r) => r.ok).length;
  return NextResponse.json({
    ok: true,
    revoked,
    failed: results.length - revoked,
    results,
    ...(auditWarning ? { auditWarning: true } : {}),
    ...(sideEffectWarning ? { sideEffectWarning: true } : {}),
  });
}
