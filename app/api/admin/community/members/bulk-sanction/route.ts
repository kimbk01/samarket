/**
 * POST /api/admin/community/members/bulk-sanction — 회원 목록 일괄 「경고 보내기」·「활동 제한」 (설계 §5-4 「회원 목록」 · 4단계).
 * 서버 1회 요청 안에서 단건 `POST /api/admin/community/restrictions` 와 같은 DB 함수(`admin_apply_community_sanction`)·같은 회원 알림
 * (`notifyCommunitySanction`)·같은 감사 기록(`community_sanction.apply_*`)을 회원마다 반복한다 — 새 원장·새 규칙 없음.
 * 권한 = 단건과 같은 `moderation` 영역(reports 키).
 * body: { userIds: uuid[] (1~100, 중복 제거), kind: "warning"|"community_restriction", restriction?, days?, reason }
 * → { ok: true, successCount, failureCount, results: { userId, ok, id?, duplicate?, error? }[] }
 *   회원별 실패는 결과에 남기고 나머지를 계속 처리한다(부분 성공을 성공으로 합치지 않음).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { parseCommunitySanctionInput } from "@/lib/admin/community-admin/community-sanction-input";
import { notifyCommunitySanction } from "@/lib/notifications/notify-community-moderation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 한 번에 처리하는 회원 상한 — 목록 한 쪽 최대(100)와 같다 */
const MAX_BATCH = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ItemResult = { userId: string; ok: boolean; id?: string; duplicate?: boolean; error?: string };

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
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });

  const rawIds = Array.isArray(body.userIds) ? body.userIds : [];
  const userIds = [...new Set(rawIds.map((v) => String(v ?? "").trim()))];
  if (userIds.length === 0) return NextResponse.json({ ok: false, error: "user_ids_required" }, { status: 400 });
  if (userIds.length > MAX_BATCH) return NextResponse.json({ ok: false, error: "too_many_users", max: MAX_BATCH }, { status: 400 });
  if (userIds.some((id) => !UUID_RE.test(id))) return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });
  const parsed = parseCommunitySanctionInput(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  const s = parsed.value;

  const results: ItemResult[] = [];
  // 순서대로 — 단건과 같은 DB 함수를 회원마다 1번 (동시 실행으로 알림·감사 순서가 섞이지 않게)
  for (const userId of userIds) {
    try {
      const { data, error } = await sb.rpc("admin_apply_community_sanction", {
        p_user_id: userId,
        p_kind: s.kind,
        p_restriction: s.restriction,
        p_days: s.days,
        p_reason: reason,
        p_actor_id: admin.userId,
      });
      if (error) {
        results.push({ userId, ok: false, error: error.message || "apply_failed" });
        continue;
      }
      const r = (data ?? {}) as { ok?: boolean; error?: string; id?: string; duplicate?: boolean; end_at?: string | null };
      if (r.ok !== true || !r.id) {
        results.push({ userId, ok: false, error: String(r.error ?? "apply_failed") });
        continue;
      }
      const sanctionId = String(r.id);
      const duplicate = r.duplicate === true;
      if (!duplicate) {
        try {
          await notifyCommunitySanction(sb, {
            userId,
            sanctionId,
            kind: s.kind === "warning" ? "warning" : "restriction",
            restriction: s.restriction,
            endAt: r.end_at ?? null,
            reason,
          });
        } catch (e) {
          console.error("[community-members-bulk-sanction] notify", e instanceof Error ? e.message : e);
        }
        await appendCommunityAdminAudit(sb, req, {
          actorId: admin.userId,
          targetType: "community_sanction",
          targetId: sanctionId,
          action: `community_sanction.apply_${s.kind}`,
          reason,
          after: { user_id: userId, kind: s.kind, restriction: s.restriction, days: s.days, end_at: r.end_at ?? null, bulk: true },
        });
      }
      results.push({ userId, ok: true, id: sanctionId, duplicate });
    } catch (e) {
      results.push({ userId, ok: false, error: e instanceof Error ? e.message : "apply_failed" });
    }
  }
  const successCount = results.filter((r) => r.ok).length;
  return NextResponse.json({ ok: true, successCount, failureCount: results.length - successCount, results });
}
