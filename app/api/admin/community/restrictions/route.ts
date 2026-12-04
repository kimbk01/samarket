import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import {
  communityMemberCheckRequired,
  communityScopeMemberFailures,
} from "@/lib/admin/community-admin/community-scope-member.server";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  COMMUNITY_SANCTION_BULK_MAX,
  communitySanctionRpcErrorStatus,
  parseCommunitySanctionInput,
} from "@/lib/admin/community-admin/community-sanction-input";
import {
  adminMemberHref,
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import { notifyCommunitySanction } from "@/lib/notifications/notify-community-moderation";
import { parseCommunityAdminPeriodFromSearch } from "@/lib/admin/community-admin/community-admin-period";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SELECT =
  "id, user_id, sanction_type, restriction, start_at, end_at, reason, created_by, created_at, revoked_at, revoked_by, revoke_reason, source_report_id, source_report_kind";

type SanctionDbRow = {
  id: string;
  user_id: string;
  sanction_type: string;
  restriction: string | null;
  start_at: string | null;
  end_at: string | null;
  reason: string | null;
  created_by: string | null;
  created_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
  source_report_id: string | null;
  source_report_kind: string | null;
};

/** 제재 목록 DB 페이지 (마이그레이션 20270601164000) */
const SANCTIONS_PAGE_RPC = "admin_sanctions_page";

/**
 * 기간 거름(E11)에서 닉네임 검색어가 함께 오면 쓰는 닉네임 일치 회원 상한 — DB 함수 `admin_sanctions_page` 에 기간 인자가 없어
 * (마이그레이션은 운영 DB 승인 대상) 기간이 있을 때만 PostgREST 로 읽는다. 상한에 닿으면 응답 `qCapped: true` (화면이 알린다).
 */
const PERIOD_Q_MEMBER_CAP = 200;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function rowStatus(r: SanctionDbRow, nowMs: number): "active" | "expired" | "revoked" {
  if (r.revoked_at) return "revoked";
  if (r.end_at && new Date(r.end_at).getTime() <= nowMs) return "expired";
  return "active";
}

function sourceReportHref(r: SanctionDbRow): string | null {
  if (!r.source_report_id) return null;
  return `/admin/reports/${encodeURIComponent(r.source_report_id)}`;
}

/**
 * GET /api/admin/community/restrictions — 커뮤니티 경고·활동 제한 목록 (설계 §C-11)
 * query: status=active|expired|revoked|all (기본 active) · kind=warning|community_restriction · userId · q(닉네임) · limit · offset
 *        · period=today|7d|30d|custom|all (+from,to = YYYY-MM-DD PHT, 둘 다 포함) — 제재 시각(created_at) 기준 (정보 공유 단독 운영 2단계 E11)
 */
export async function GET(req: NextRequest) {
  const admin = await requireCommunityAdmin("read");
  if (!admin.ok) return admin.response;
  const sb = admin.sb;
  const sp = req.nextUrl.searchParams;

  const status = (sp.get("status") ?? "active").trim();
  if (!["active", "expired", "revoked", "all"].includes(status)) {
    return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
  }
  const kind = (sp.get("kind") ?? "").trim();
  if (kind && kind !== "warning" && kind !== "community_restriction") {
    return NextResponse.json({ ok: false, error: "invalid_kind" }, { status: 400 });
  }
  const limit = Math.min(100, Math.max(1, Number(sp.get("limit") ?? 50) || 50));
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);
  const userId = (sp.get("userId") ?? "").trim();
  if (userId && !UUID_RE.test(userId)) {
    return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });
  }
  const q = (sp.get("q") ?? "").trim().slice(0, 50);
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return NextResponse.json({ ok: false, error: period.error }, { status: 400 });

  // 기간이 있으면 PostgREST 로 같은 조건(상태·종류·회원·닉네임) + created_at [from, to) — 정렬·페이지·total 도 같은 규칙
  if (period.fromIso && period.toIso) {
    const nowIso = new Date().toISOString();
    let memberIds: string[] | null = null;
    let qCapped = false;
    if (q) {
      const safe = q.replace(/[%_,()\\]/g, " ").trim();
      const { data: ppl, error: pErr } = await sb
        .from("profiles")
        .select("id")
        .ilike("nickname", `%${safe}%`)
        .limit(PERIOD_Q_MEMBER_CAP);
      if (pErr) return internalErrorResponse("load_failed", "[/api/admin/community/restrictions GET]", pErr);
      memberIds = ((ppl ?? []) as { id: string }[]).map((p) => p.id);
      qCapped = memberIds.length >= PERIOD_Q_MEMBER_CAP;
    }
    let rows: SanctionDbRow[] = [];
    let total = 0;
    if (!memberIds || memberIds.length) {
      let lq = sb
        .from("sanctions")
        .select(SELECT, { count: "exact" })
        .eq("scope", "community")
        .gte("created_at", period.fromIso)
        .lt("created_at", period.toIso);
      if (kind) lq = lq.eq("sanction_type", kind);
      if (userId) lq = lq.eq("user_id", userId);
      if (memberIds) lq = lq.in("user_id", memberIds);
      if (status === "active") lq = lq.is("revoked_at", null).or(`end_at.is.null,end_at.gt.${nowIso}`);
      if (status === "expired") lq = lq.is("revoked_at", null).lte("end_at", nowIso);
      if (status === "revoked") lq = lq.not("revoked_at", "is", null);
      const res = await lq
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);
      if (res.error) return internalErrorResponse("load_failed", "[/api/admin/community/restrictions GET]", res.error);
      rows = (res.data ?? []) as unknown as SanctionDbRow[];
      total = Number(res.count ?? rows.length);
    }
    return NextResponse.json(await restrictionListBody(sb, rows, total, limit, offset, qCapped ? { qCapped: true, qCap: PERIOD_Q_MEMBER_CAP } : {}));
  }

  // 상태(기준 시각 = DB now())·종류·회원·닉네임 검색 → 정렬(created_at DESC, id DESC)·페이지·total 을 DB 한 번
  // (R7: 예전 「닉네임 일치 회원 200명만 먼저 찾아 in(...)」 제거 — sanctions.user_id 는 auth.users FK 라 임베드 불가)
  const safeQ = q.replace(/[%_,()\\]/g, " ").trim();
  const { data: page, error: pageErr } = await sb.rpc(SANCTIONS_PAGE_RPC, {
    p_scope: "community",
    p_status: status,
    p_kind: kind || null,
    p_user_id: userId || null,
    p_q_pattern: q ? `%${safeQ}%` : null,
    p_limit: limit,
    p_offset: offset,
  });
  if (pageErr) return internalErrorResponse("load_failed", "[/api/admin/community/restrictions GET]", pageErr);
  const res = (page ?? {}) as { total?: number; ids?: string[] };
  const ids = Array.isArray(res.ids) ? res.ids.map(String) : [];
  const count = Number(res.total ?? 0);
  let data: SanctionDbRow[] = [];
  if (ids.length) {
    const full = await sb.from("sanctions").select(SELECT).in("id", ids);
    if (full.error) return internalErrorResponse("load_failed", "[/api/admin/community/restrictions GET]", full.error);
    const byId = new Map(((full.data ?? []) as SanctionDbRow[]).map((r) => [r.id, r]));
    data = ids.map((id) => byId.get(id)).filter((r): r is SanctionDbRow => Boolean(r));
  }

  return NextResponse.json(await restrictionListBody(sb, data, count, limit, offset));
}

/** 목록 응답 본문 — 회원 표시 이름·상태 (RPC 경로·기간 경로 공용) */
async function restrictionListBody(
  sb: Parameters<typeof loadAdminMemberIdentityMap>[0],
  rows: SanctionDbRow[],
  count: number,
  limit: number,
  offset: number,
  extra: Record<string, unknown> = {}
) {
  const identities = await loadAdminMemberIdentityMap(
    sb,
    rows.flatMap((r) => [r.user_id, r.created_by ?? "", r.revoked_by ?? ""])
  );
  const nowMs = Date.now();
  return {
    ok: true,
    total: count,
    limit,
    offset,
    ...extra,
    rows: rows.map((r) => {
      const member = identities.get(r.user_id) ?? null;
      return {
        id: r.id,
        user_id: r.user_id,
        user_nickname: member?.nickname ?? null,
        user_dibay_id: member?.username ?? null,
        user_label: formatAdminMemberLabel(member),
        user_href: adminMemberHref(r.user_id),
        kind: r.sanction_type,
        restriction: r.restriction,
        status: rowStatus(r, nowMs),
        start_at: r.start_at,
        end_at: r.end_at,
        reason: r.reason,
        created_at: r.created_at,
        created_by: r.created_by,
        created_by_label: r.created_by ? formatAdminMemberLabel(identities.get(r.created_by)) : null,
        revoked_at: r.revoked_at,
        revoked_by: r.revoked_by,
        revoked_by_label: r.revoked_by ? formatAdminMemberLabel(identities.get(r.revoked_by)) : null,
        revoke_reason: r.revoke_reason,
        source_report_id: r.source_report_id,
        source_report_kind: r.source_report_kind,
        source_report_href: sourceReportHref(r),
      };
    }),
  };
}

/*
 * 여러 명 일괄 제재 상한 (C9) = COMMUNITY_SANCTION_BULK_MAX(50) — 한 요청에 회원 수 × (함수 1 + 알림 2~3 + 감사 1).
 * 정보 공유 일괄 제재의 유일한 경로(제한 목록·회원 목록 둘 다 — 재감사 중간 4에서 `members/bulk-sanction` 폐지).
 */

type ApplyOneResult =
  | { ok: true; userId: string; id: string; duplicate: boolean; end_at: string | null; auditWarning?: true; sideEffectWarning?: true }
  | { ok: false; userId: string; error: string; status: number };

async function applyOne(
  sb: Parameters<typeof appendCommunityAdminAudit>[0],
  req: NextRequest,
  actorId: string,
  userId: string,
  s: { kind: "warning" | "community_restriction"; restriction: "post" | "comment" | "all" | null; days: number | null },
  reason: string,
  bulk: boolean
): Promise<ApplyOneResult> {
  let data: unknown = null;
  let error: unknown = null;
  try {
    ({ data, error } = await sb.rpc("admin_apply_community_sanction", {
      p_user_id: userId,
      p_kind: s.kind,
      p_restriction: s.restriction,
      p_days: s.days,
      p_reason: reason,
      p_actor_id: actorId,
    }));
  } catch (e) {
    // 일괄에서 한 회원의 예외가 나머지를 막지 않게 — 오류 원문은 서버 기록에만 (응답엔 코드만)
    console.error("[community-restrictions] apply", e instanceof Error ? e.message : e);
    return { ok: false, userId, error: "apply_failed", status: 500 };
  }
  if (error) return { ok: false, userId, error: "apply_failed", status: 500 };
  const r = (data ?? {}) as { ok?: boolean; error?: string; id?: string; duplicate?: boolean; end_at?: string | null };
  if (r.ok !== true || !r.id) {
    const err = String(r.error ?? "apply_failed");
    return { ok: false, userId, error: err, status: communitySanctionRpcErrorStatus(err) };
  }
  const sanctionId = String(r.id);
  const duplicate = r.duplicate === true;
  let endAt = r.end_at ?? null;
  if (duplicate) {
    const { data: ex } = await sb.from("sanctions").select("end_at").eq("id", sanctionId).maybeSingle();
    endAt = (ex as { end_at?: string | null } | null)?.end_at ?? null;
  }

  let notifyWarning = false;
  if (!duplicate) {
    try {
      await notifyCommunitySanction(sb, {
        userId,
        sanctionId,
        kind: s.kind === "warning" ? "warning" : "restriction",
        restriction: s.restriction,
        endAt,
        reason,
      });
    } catch (e) {
      notifyWarning = true;
      console.error("[community-restrictions] notify", e instanceof Error ? e.message : e);
    }
  }
  const audit = duplicate
    ? { ok: true as const }
    : await appendCommunityAdminAudit(sb, req, {
        actorId,
        targetType: "community_sanction",
        targetId: sanctionId,
        action: `community_sanction.apply_${s.kind}`,
        reason,
        after: { user_id: userId, kind: s.kind, restriction: s.restriction, days: s.days, end_at: endAt, ...(bulk ? { bulk: true } : {}) },
      });
  return {
    ok: true,
    userId,
    id: sanctionId,
    duplicate,
    end_at: endAt,
    ...(audit.ok ? {} : { auditWarning: true as const }),
    ...(notifyWarning ? { sideEffectWarning: true as const } : {}),
  };
}

/**
 * POST /api/admin/community/restrictions — 경고·활동 제한 직접 적용
 * body: { userId, kind: 'warning'|'community_restriction', restriction?: 'post'|'comment'|'all', days?: 1|3|7|30|null, reason }
 * 여러 명 일괄 (C9 · 설계 §4-3): `userIds: string[]` (1~50명) — 회원마다 같은 함수·알림·감사를 그대로 하고 회원별 결과를 돌려준다
 *   → { ok, bulk: true, applied, duplicates, failed, results: [{ userId, ok, id?, duplicate?, error? }] }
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
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const parsed = parseCommunitySanctionInput(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  const s = parsed.value;

  if (Array.isArray(body.userIds)) {
    const ids = [...new Set(body.userIds.map((v) => String(v ?? "").trim()))];
    if (ids.length === 0) return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });
    if (ids.length > COMMUNITY_SANCTION_BULK_MAX) {
      return NextResponse.json({ ok: false, error: "too_many_items", params: { max: COMMUNITY_SANCTION_BULK_MAX } }, { status: 400 });
    }
    if (ids.some((id) => !UUID_RE.test(id))) return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });
    // 재감사 2: `community` 키로만 통과했으면 정보 공유 회원에게만 — 경고로 회원 자격을 만들 수 없게 (그 회원 행만 out_of_scope 실패)
    const memberCheck = communityMemberCheckRequired({ actor: admin.actor, area: "moderation" });
    const outOfScope = new Set(memberCheck ? await communityScopeMemberFailures(sb, ids) : []);
    const results: ApplyOneResult[] = [];
    for (const uid of ids) {
      results.push(
        outOfScope.has(uid)
          ? { ok: false, userId: uid, error: "out_of_scope", status: 403 }
          : await applyOne(sb, req, admin.userId, uid, s, reason, true)
      );
    }
    const okRows = results.filter((r): r is Extract<ApplyOneResult, { ok: true }> => r.ok);
    return NextResponse.json({
      ok: true,
      bulk: true,
      applied: okRows.filter((r) => !r.duplicate).length,
      duplicates: okRows.filter((r) => r.duplicate).length,
      failed: results.length - okRows.length,
      results: results.map((r) =>
        r.ok ? { userId: r.userId, ok: true, id: r.id, duplicate: r.duplicate } : { userId: r.userId, ok: false, error: r.error }
      ),
      ...(okRows.some((r) => r.auditWarning) ? { auditWarning: true } : {}),
      ...(okRows.some((r) => r.sideEffectWarning) ? { sideEffectWarning: true } : {}),
    });
  }

  const userId = String(body.userId ?? "").trim();
  if (!UUID_RE.test(userId)) return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });
  if (communityMemberCheckRequired({ actor: admin.actor, area: "moderation" })) {
    const failed = await communityScopeMemberFailures(sb, [userId]);
    if (failed.length) return NextResponse.json({ ok: false, error: "out_of_scope", failedUserIds: failed }, { status: 403 });
  }
  const one = await applyOne(sb, req, admin.userId, userId, s, reason, false);
  if (!one.ok) return NextResponse.json({ ok: false, error: one.error }, { status: one.status });
  return NextResponse.json({
    ok: true,
    id: one.id,
    duplicate: one.duplicate,
    end_at: one.end_at,
    ...(one.auditWarning ? { auditWarning: true } : {}),
    ...(one.sideEffectWarning ? { sideEffectWarning: true } : {}),
  });
}
