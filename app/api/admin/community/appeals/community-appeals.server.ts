import "server-only";

/**
 * 정보 공유 › 이의신청 판정 서버 공용 (설계 §4-3 C10 · §5-3 S1 · §5-4 「이의신청」).
 * 이의신청 = 고객지원 문의 중 이의신청 분류(`supportAppealOrFilter`) — 같은 support_cases 를 읽는다.
 * 판정 = DB 함수 `admin_decide_community_appeal` 한 번(판정 기록 + 인정이면 제재 해제·숨긴 글/댓글 다시 공개, 마이그레이션 20271202240200).
 * 판정 함수는 같은 트랜잭션에서 문의를 고객지원 「처리 완료」(support_transition_case admin_resolve)로 닫는다.
 * 커밋 뒤 웹: 감사 기록(판정·해제·다시 공개) · 회원 알림(판정 결과 + 해제·다시 공개) · 공유 캐시 만료 — 다른 정보 공유 조치와 같은 순서.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { loadAdminMemberIdentityMap } from "@/lib/admin-community/member-identity";
import { enrichSupportCasesForAdminDisplay } from "@/lib/support/support-case-service";
import type { SupportCaseRow } from "@/lib/support/support-case-types";
import { isSupportCaseAppeal } from "@/lib/support/support-community-filter";
import {
  notifyCommunityAppealDecided,
  notifyCommunityContentModerated,
  notifyCommunitySanction,
} from "@/lib/notifications/notify-community-moderation";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import type {
  CommunityAppealCounts,
  CommunityAppealDecision,
  CommunityAppealDecisionView,
  CommunityAppealRow,
  CommunityAppealTab,
  CommunityAppealTarget,
} from "@/components/admin/community/appeals/community-appeal-types";

export const COMMUNITY_APPEALS_PAGE_RPC = "admin_community_appeals_page";
export const COMMUNITY_APPEAL_DECIDE_RPC = "admin_decide_community_appeal";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMissingRpcError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(String(error.message ?? ""));
}

type SanctionRow = {
  id: string;
  user_id: string;
  sanction_type: string;
  restriction: string | null;
  start_at: string | null;
  end_at: string | null;
  created_at: string | null;
  revoked_at: string | null;
  source_report_id: string | null;
  source_report_kind: string | null;
};

type DecisionRow = {
  support_case_id: string;
  decision: CommunityAppealDecision;
  reason: string;
  decided_by: string;
  decided_at: string;
  sanction_revoked: boolean;
  post_restored: boolean;
  comment_restored: boolean;
};

function sanctionStatus(s: SanctionRow, nowMs: number): "active" | "expired" | "revoked" {
  if (s.revoked_at) return "revoked";
  if (s.end_at && new Date(s.end_at).getTime() <= nowMs) return "expired";
  return "active";
}

function contentHref(type: "post" | "comment", id: string): string {
  return type === "post"
    ? `/admin/community/posts/${encodeURIComponent(id)}`
    : `/admin/community/comments?commentId=${encodeURIComponent(id)}`;
}

const uuids = (vals: (string | null | undefined)[]) => [...new Set(vals.filter((v): v is string => Boolean(v && UUID_RE.test(v))))];

export type CommunityAppealsPageResult =
  | { ok: true; total: number; counts: CommunityAppealCounts; rows: CommunityAppealRow[] }
  | { ok: false; error: string; status: number };

/**
 * 목록 한 페이지 — DB 함수(탭 건수 + id) 1번 → 문의·판정·제재·신고·글·댓글을 id 로 한 번씩 읽어 합친다.
 * 기간(fromIso·toIso) = 접수 시각(created_at) [from, to) — 탭 건수도 같은 기간. DB 함수가 없으면(마이그레이션 적용 전) `rpc_missing` 503.
 */
export async function loadCommunityAppealsPage(
  sb: SupabaseClient,
  input: { tab: CommunityAppealTab; limit: number; offset: number; fromIso?: string | null; toIso?: string | null; now?: Date }
): Promise<CommunityAppealsPageResult> {
  const { data: page, error: pageErr } = await sb.rpc(COMMUNITY_APPEALS_PAGE_RPC, {
    p_tab: input.tab,
    p_limit: input.limit,
    p_offset: input.offset,
    p_from: input.fromIso ?? null,
    p_to: input.toIso ?? null,
  });
  if (pageErr) {
    return isMissingRpcError(pageErr)
      ? { ok: false, error: "rpc_missing", status: 503 }
      : { ok: false, error: "load_failed", status: 500 };
  }
  const p = (page ?? {}) as { ok?: boolean; error?: string; total?: number; counts?: Partial<CommunityAppealCounts>; ids?: unknown[] };
  if (p.ok !== true) return { ok: false, error: String(p.error ?? "load_failed"), status: p.error === "invalid_tab" ? 400 : 500 };
  const counts: CommunityAppealCounts = {
    pending: Number(p.counts?.pending ?? 0),
    accepted: Number(p.counts?.accepted ?? 0),
    rejected: Number(p.counts?.rejected ?? 0),
    all: Number(p.counts?.all ?? 0),
  };
  const ids = (Array.isArray(p.ids) ? p.ids : []).map(String).filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return { ok: true, total: Number(p.total ?? 0), counts, rows: [] };
  const hydrated = await hydrateCommunityAppealRows(sb, ids, input.now);
  if (!hydrated.ok) return hydrated;
  return { ok: true, total: Number(p.total ?? hydrated.rows.length), counts, rows: hydrated.rows };
}

/**
 * 이의신청 1건 — 판정 시트 `?caseId=` 가 지금 쪽(탭·기간·페이지)에 없을 때 단건으로 연다 (재감사 낮음 9).
 * 이의신청 분류(`isSupportCaseAppeal`)가 아니면 not_found.
 */
export async function loadCommunityAppealRow(
  sb: SupabaseClient,
  caseId: string,
  now?: Date
): Promise<{ ok: true; row: CommunityAppealRow } | { ok: false; error: string; status: number }> {
  if (!UUID_RE.test(caseId)) return { ok: false, error: "invalid_case_id", status: 400 };
  const hydrated = await hydrateCommunityAppealRows(sb, [caseId], now);
  if (!hydrated.ok) return hydrated;
  const row = hydrated.rows[0];
  if (!row || !isSupportCaseAppeal(row)) return { ok: false, error: "not_found", status: 404 };
  return { ok: true, row };
}

/** 문의 id 목록(순서 유지) → 화면 행 (문의·판정·제재·신고·글·댓글을 id 로 한 번씩) */
async function hydrateCommunityAppealRows(
  sb: SupabaseClient,
  ids: string[],
  now?: Date
): Promise<{ ok: true; rows: CommunityAppealRow[] } | { ok: false; error: string; status: number }> {
  const [casesRes, decisionsRes] = await Promise.all([
    sb.from("support_cases").select("*").in("id", ids),
    sb
      .from("community_appeal_decisions")
      .select("support_case_id, decision, reason, decided_by, decided_at, sanction_revoked, post_restored, comment_restored")
      .in("support_case_id", ids),
  ]);
  if (casesRes.error || decisionsRes.error) return { ok: false, error: "load_failed", status: 500 };
  const caseRows = (casesRes.data ?? []) as SupportCaseRow[];
  const decisions = new Map(((decisionsRes.data ?? []) as DecisionRow[]).map((d) => [String(d.support_case_id), d]));

  const sanctionIds = uuids(caseRows.filter((c) => c.reference_type === "COMMUNITY_SANCTION").map((c) => c.reference_id));
  const sanctionsRes = sanctionIds.length
    ? await sb
        .from("sanctions")
        .select("id, user_id, sanction_type, restriction, start_at, end_at, created_at, revoked_at, source_report_id, source_report_kind")
        .eq("scope", "community")
        .in("id", sanctionIds)
    : { data: [] as unknown[], error: null };
  if (sanctionsRes.error) return { ok: false, error: "load_failed", status: 500 };
  const sanctions = new Map(((sanctionsRes.data ?? []) as SanctionRow[]).map((s) => [s.id, s]));

  const reportIds = uuids(
    [...sanctions.values()].filter((s) => s.source_report_kind === "community_report").map((s) => s.source_report_id)
  );
  const reportsRes = reportIds.length
    ? await sb.from("community_reports").select("id, target_type, target_id").in("id", reportIds)
    : { data: [] as unknown[], error: null };
  if (reportsRes.error) return { ok: false, error: "load_failed", status: 500 };
  const reports = new Map(
    ((reportsRes.data ?? []) as { id: string; target_type: string | null; target_id: string | null }[]).map((r) => [r.id, r])
  );

  /** 콘텐츠 = 글·댓글 참조 문의 + 제재를 만든 신고의 대상 */
  const contentOf = new Map<string, { type: "post" | "comment"; id: string }>();
  for (const c of caseRows) {
    const ref = String(c.reference_id ?? "");
    if (c.reference_type === "COMMUNITY_POST" && UUID_RE.test(ref)) contentOf.set(c.id, { type: "post", id: ref });
    else if (c.reference_type === "COMMUNITY_COMMENT" && UUID_RE.test(ref)) contentOf.set(c.id, { type: "comment", id: ref });
    else if (c.reference_type === "COMMUNITY_SANCTION") {
      const s = sanctions.get(ref);
      const rep = s?.source_report_id ? reports.get(s.source_report_id) : undefined;
      const tid = String(rep?.target_id ?? "");
      if (rep && UUID_RE.test(tid) && (rep.target_type === "post" || rep.target_type === "comment")) {
        contentOf.set(c.id, { type: rep.target_type, id: tid });
      }
    }
  }
  const postIds = uuids([...contentOf.values()].filter((x) => x.type === "post").map((x) => x.id));
  const commentIds = uuids([...contentOf.values()].filter((x) => x.type === "comment").map((x) => x.id));
  const [postsRes, commentsRes, enriched, identities] = await Promise.all([
    postIds.length ? sb.from("community_posts").select("id, status").in("id", postIds) : Promise.resolve({ data: [] as unknown[], error: null }),
    commentIds.length
      ? sb.from("community_comments").select("id, status").in("id", commentIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    enrichSupportCasesForAdminDisplay(sb, caseRows),
    loadAdminMemberIdentityMap(sb, [...decisions.values()].map((d) => d.decided_by)),
  ]);
  if (postsRes.error || commentsRes.error) return { ok: false, error: "load_failed", status: 500 };
  const statusById = new Map<string, string | null>();
  for (const r of [...((postsRes.data ?? []) as { id: string; status: string | null }[]), ...((commentsRes.data ?? []) as { id: string; status: string | null }[])]) {
    statusById.set(String(r.id), r.status ?? null);
  }

  const nowMs = (now ?? new Date()).getTime();
  const byId = new Map(enriched.map((c) => [c.id, c]));
  const rows: CommunityAppealRow[] = [];
  for (const id of ids) {
    const c = byId.get(id);
    if (!c) continue;
    const s = c.reference_type === "COMMUNITY_SANCTION" ? sanctions.get(String(c.reference_id ?? "")) : undefined;
    const content = contentOf.get(id);
    const target: CommunityAppealTarget = {
      sanction: s
        ? {
            id: s.id,
            kind: s.sanction_type,
            restriction: s.restriction,
            start_at: s.start_at,
            end_at: s.end_at,
            created_at: s.created_at,
            status: sanctionStatus(s, nowMs),
            href: `/admin/community/restrictions?sanctionId=${encodeURIComponent(s.id)}`,
          }
        : null,
      report:
        s && s.source_report_kind === "community_report" && s.source_report_id
          ? { id: s.source_report_id, href: `/admin/community/reports?reportId=${encodeURIComponent(s.source_report_id)}` }
          : null,
      content: content
        ? { type: content.type, id: content.id, status: statusById.get(content.id) ?? null, href: contentHref(content.type, content.id) }
        : null,
    };
    const d = decisions.get(id);
    const decision: CommunityAppealDecisionView | null = d
      ? {
          decision: d.decision,
          reason: d.reason,
          decided_at: d.decided_at,
          decided_by: d.decided_by,
          decided_by_nickname: identities.get(d.decided_by)?.nickname ?? null,
          sanction_revoked: d.sanction_revoked === true,
          post_restored: d.post_restored === true,
          comment_restored: d.comment_restored === true,
        }
      : null;
    rows.push({
      id: c.id,
      public_case_no: c.public_case_no,
      status: c.status,
      category: c.category,
      subject: c.subject,
      created_at: c.created_at,
      last_message_at: c.last_message_at ?? null,
      requester_user_id: c.requester_user_id,
      requester_display_name: c.requester_display_name,
      reference_type: c.reference_type,
      reference_id: c.reference_id,
      target,
      decision,
    });
  }
  return { ok: true, rows };
}

/** 판정 DB 함수 결과 (성공) */
export type CommunityAppealDecideRpcOk = {
  ok: true;
  id: string;
  decision: CommunityAppealDecision;
  requester_user_id: string;
  reference_type: string;
  reference_id: string;
  sanction_id: string | null;
  sanction_kind: string | null;
  sanction_restriction: string | null;
  sanction_revoked: boolean;
  post_id: string | null;
  post_restored: boolean;
  comment_id: string | null;
  comment_post_id: string | null;
  comment_restored: boolean;
  /** 판정과 같은 트랜잭션에서 문의를 「처리 완료」로 닫았는지 (이미 닫혀 있었으면 false) */
  case_closed?: boolean;
};

/** 판정 오류 코드 → HTTP 상태 (409 = 이미 판정됨 — 다른 관리자가 먼저 처리) */
export function communityAppealDecideErrorStatus(code: string): number {
  if (code === "not_found") return 404;
  if (code === "conflict") return 409;
  if (code === "forbidden") return 500;
  return 400;
}

const AUDIT_TARGET_BY_REF: Record<string, string> = {
  COMMUNITY_SANCTION: "community_sanction",
  COMMUNITY_POST: "community_post",
  COMMUNITY_COMMENT: "community_comment",
};

/**
 * 판정 커밋 뒤 — 감사 기록(판정 1 + 해제·다시 공개 각 1) · 회원 알림(판정 결과 1 + 해제·다시 공개) · 공유 캐시 만료.
 * 알림·감사 실패는 판정을 되돌리지 않고 경고로 돌려준다.
 */
export async function afterCommunityAppealDecision(
  sb: SupabaseClient,
  req: Request | null,
  input: { actorId: string; caseId: string; reason: string; result: CommunityAppealDecideRpcOk }
): Promise<{ auditWarning: boolean; sideEffectWarning: boolean }> {
  const r = input.result;
  let auditWarning = false;
  let sideEffectWarning = false;
  const audit = async (a: Parameters<typeof appendCommunityAdminAudit>[2]) => {
    const res = await appendCommunityAdminAudit(sb, req, a);
    if (!res.ok) auditWarning = true;
  };
  const notify = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (e) {
      sideEffectWarning = true;
      console.error("[community-appeals] notify", e instanceof Error ? e.message : e);
    }
  };

  const restriction =
    r.sanction_restriction === "post" || r.sanction_restriction === "comment" || r.sanction_restriction === "all"
      ? r.sanction_restriction
      : null;
  const via = { via: "community_appeal", support_case_id: input.caseId, appeal_decision_id: r.id };

  if (r.sanction_revoked && r.sanction_id) {
    const isWarning = r.sanction_kind === "warning";
    await audit({
      actorId: input.actorId,
      targetType: "community_sanction",
      targetId: r.sanction_id,
      action: isWarning ? "community_sanction.withdraw_warning" : "community_sanction.revoke",
      reason: input.reason,
      after: { user_id: r.requester_user_id, revoked: true, ...via },
    });
    await notify(() =>
      notifyCommunitySanction(sb, {
        userId: r.requester_user_id,
        sanctionId: r.sanction_id as string,
        kind: isWarning ? "warning_withdrawn" : "revoked",
        restriction,
        reason: input.reason,
      })
    );
  }

  if (r.post_restored && r.post_id) {
    invalidateCommunityPostDetailSharedCache([r.post_id]);
    invalidateCommunityFeedTopCandidatesCache();
    await audit({
      actorId: input.actorId,
      targetType: "community_post",
      targetId: r.post_id,
      action: "community_post.status_active",
      reason: input.reason,
      before: { status: "hidden" },
      after: { status: "active", ...via },
    });
    await notify(() =>
      notifyCommunityContentModerated(sb, {
        userId: r.requester_user_id,
        postId: r.post_id as string,
        kind: "restored",
        reason: input.reason,
        dedupeId: `appeal:${r.id}`,
      })
    );
  }

  if (r.comment_restored && r.comment_id) {
    if (r.comment_post_id) invalidateCommunityPostDetailSharedCache([r.comment_post_id]);
    await audit({
      actorId: input.actorId,
      targetType: "community_comment",
      targetId: r.comment_id,
      action: "community_comment.status_active",
      reason: input.reason,
      before: { status: "hidden", post_id: r.comment_post_id },
      after: { status: "active", ...via },
    });
    if (r.comment_post_id) {
      await notify(() =>
        notifyCommunityContentModerated(sb, {
          userId: r.requester_user_id,
          postId: r.comment_post_id as string,
          commentId: r.comment_id,
          kind: "restored",
          reason: input.reason,
          dedupeId: `appeal:${r.id}`,
        })
      );
    }
  }

  // 판정 결과 알림 — 인정·기각 모두 (답변이 없어도·인정인데 해제할 것이 없어도 회원이 결과를 받는다 · 재감사 중간 2)
  await notify(() =>
    notifyCommunityAppealDecided(sb, {
      userId: r.requester_user_id,
      caseId: input.caseId,
      decision: r.decision,
      reason: input.reason,
    })
  );

  await audit({
    actorId: input.actorId,
    targetType: AUDIT_TARGET_BY_REF[r.reference_type] ?? "community_sanction",
    targetId: r.reference_id,
    action: `community_appeal.${r.decision}`,
    reason: input.reason,
    after: {
      support_case_id: input.caseId,
      appeal_decision_id: r.id,
      sanction_id: r.sanction_id,
      sanction_revoked: r.sanction_revoked,
      post_id: r.post_id,
      post_restored: r.post_restored,
      comment_id: r.comment_id,
      comment_restored: r.comment_restored,
      case_closed: r.case_closed === true,
    },
  });

  return { auditWarning, sideEffectWarning };
}
