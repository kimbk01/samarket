/**
 * 정보 공유 회원 상세 「메모」 — 운영자 내부 메모 (설계 §4-3 C11 · §5-3 S13 · 시안 §4-6 · 4단계). 회원에게 보이지 않는다.
 * 표 `community_admin_member_memos` (마이그레이션 20271202240300 — 운영 적용은 Owner 승인 후).
 * GET  — 권한 `read` · 최근 50건 → { ok, ready, memos: { id, body, author_id, author_label, created_at }[] }
 *        표가 아직 없으면 { ok: true, ready: false, memos: [] }
 * POST — 권한 `moderation` · body { body: 1~2000자 } → { ok, memo } · 감사 기록 `community_member.memo_add`
 *        표가 아직 없으면 503 `memos_not_ready`
 */
import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import {
  guardCommunityScopeMemberTarget,
  communityMemberCheckRequired,
} from "@/lib/admin/community-admin/community-scope-member.server";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import { communityReadError } from "@/lib/admin/community-admin/community-admin-read-server";
import { formatAdminMemberLabel, loadAdminMemberIdentityMap } from "@/lib/admin-community/member-identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TABLE = "community_admin_member_memos";
const LIST_LIMIT = 50;
const BODY_MAX = 2000;

type MemoRow = { id: number | string; user_id: string; author_id: string; body: string; created_at: string };

/** 표가 아직 없음(마이그레이션 적용 전) — PostgREST 스키마 캐시 미존재 · Postgres 42P01 */
function isMissingTableError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  const m = String(err.message ?? "");
  return err.code === "PGRST205" || err.code === "42P01" || (m.includes(TABLE) && /does not exist|could not find/i.test(m));
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ userId: string }> }) {
  const gate = await requireCommunityAdmin("read");
  if (!gate.ok) return gate.response;
  const { userId: raw } = await ctx.params;
  const userId = communityAdminUuidOrNull(raw);
  if (!userId) return communityReadError("invalid_user_id", 400);
  // D7 재감사 3: `community` 키로만 통과했으면 대상이 정보 공유 회원이어야 한다 (관리자 대상 거부)
  if (communityMemberCheckRequired({ actor: gate.actor, area: "read" })) {
    const denied = await guardCommunityScopeMemberTarget(gate.sb, userId);
    if (denied) return denied;
  }

  const { data, error } = await gate.sb
    .from(TABLE)
    .select("id, user_id, author_id, body, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(LIST_LIMIT);
  if (error) {
    if (isMissingTableError(error)) return NextResponse.json({ ok: true, ready: false, memos: [] });
    return communityReadError(error.message ?? "memos_failed", 500);
  }
  const rows = (data ?? []) as MemoRow[];
  const identities = await loadAdminMemberIdentityMap(gate.sb, rows.map((r) => r.author_id));
  return NextResponse.json({
    ok: true,
    ready: true,
    memos: rows.map((r) => {
      const who = identities.get(r.author_id) ?? null;
      return {
        id: String(r.id),
        body: r.body,
        author_id: r.author_id,
        author_label: who ? formatAdminMemberLabel(who) : null,
        created_at: r.created_at,
      };
    }),
  });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ userId: string }> }) {
  const gate = await requireCommunityAdmin("moderation");
  if (!gate.ok) return gate.response;
  const { userId: raw } = await ctx.params;
  const userId = communityAdminUuidOrNull(raw);
  if (!userId) return communityReadError("invalid_user_id", 400);
  if (communityMemberCheckRequired({ actor: gate.actor, area: "moderation" })) {
    const denied = await guardCommunityScopeMemberTarget(gate.sb, userId);
    if (denied) return denied;
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return communityReadError("invalid_json", 400);
  }
  const body = typeof payload?.body === "string" ? payload.body.trim() : "";
  if (!body) return communityReadError("memo_body_required", 400);
  if (body.length > BODY_MAX) return communityReadError("memo_body_too_long", 400, { max: BODY_MAX });

  const { data, error } = await gate.sb
    .from(TABLE)
    .insert({ user_id: userId, author_id: gate.userId, body })
    .select("id, user_id, author_id, body, created_at")
    .single();
  if (error) {
    if (isMissingTableError(error)) return communityReadError("memos_not_ready", 503);
    return communityReadError(error.message ?? "memo_insert_failed", 500);
  }
  const memo = data as MemoRow;
  const audit = await appendCommunityAdminAudit(gate.sb, req, {
    actorId: gate.userId,
    targetType: "community_member",
    targetId: userId,
    action: "community_member.memo_add",
    after: { memo_id: String(memo.id), length: body.length },
  });
  return NextResponse.json({
    ok: true,
    memo: { id: String(memo.id), body: memo.body, author_id: memo.author_id, author_label: null, created_at: memo.created_at },
    ...(audit.ok ? {} : { auditWarning: true }),
  });
}
