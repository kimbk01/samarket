/**
 * POST /api/admin/support/cases/:caseId/appeal-decision — 고객센터 이의제기 「받아들임 / 거절」
 * (어드민 감사 마무리 R2 · G7 · 설계 `docs/audit/admin-full-audit-2026-12-03.md` §15-1 · 마이그레이션 `20271204120000`)
 *
 * body: { decision: 'accept' | 'reject', reason }  — 사유 필수(L3 확인창)
 * 권한: 고객센터 `support` **그리고** 참조 종류의 도메인 권한 (거래 = 거래 가드 O-2 활성 관리자 · 계정 = `users` · 모임 = `moim`).
 * DB 함수 `admin_decide_support_appeal` 1회(한 트랜잭션): 받아들이면 해제 + 판정 기록 + 문의 RESOLVED + 감사 기록. 거절 = 판정·상태만.
 * 커밋 뒤(웹): 기존 해제 화면이 보내는 회원 알림만 같은 함수로 · 계정 복구는 세션·캐시 정리 · 문의 종료 알림.
 * 계정 차단(Auth 로그인 차단) 이의 받아들임: Auth 해제를 먼저 하고 DB 함수가 실패·미해제면 다시 차단(기존 차단 경로와 같은 보상 순서).
 *   다시 막기 전에 profile 을 한 번 더 읽는다 — 이미 `verified_user`(다른 관리자가 동시에 받아들임 · 저장됐는데 응답만 잃음)면 다시 막지 않는다.
 * 받아들였는데 풀 수 없음: DB 함수가 `not_released_reason` 을 준다. `already_lifted`(이미 풀렸거나 끝남)만 받아들임 기록·문의 종료(200),
 *   나머지(제재가 아직 걸려 있음)는 판정 기록 없이 409 `not_releasable` + `notReleasedReason` — 문의는 열린 채.
 * 판정 기록 표가 없는 예전 DB → 503 `appeal_decision_unavailable` (아무것도 쓰지 않음) · 이미 판정 → 409 conflict.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { invalidateAllUserSessions, permissionKeyAllowed } from "@/lib/admin/admin-user-server";
import { isMissingRpcError } from "@/lib/admin/is-missing-rpc-error";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { assertMemberModerationTargetAllowed } from "@/lib/admin-users/member-moderation-target";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { notifyTradeSanction } from "@/lib/notifications/notify-trade-moderation";
import { notifyCommunitySanction } from "@/lib/notifications/notify-community-moderation";
import { moimNotifyLink, moimPaths, notifyMoimAfterResponse, notifyMoimMany } from "@/lib/moim/server/moim-notify.server";
import { moimViewStateFromRpc } from "@/lib/moim/moim-view-rule";
import { notifySupportCaseResolvedToRequester } from "@/lib/support/support-case-service";
import type { SupportCaseRow } from "@/lib/support/support-case-types";
import {
  isSupportAppealReferenceType,
  parseSupportAppealDecision,
  SUPPORT_APPEAL_DECIDE_RPC,
  SUPPORT_APPEAL_DECISIONS_TABLE,
  SUPPORT_APPEAL_DOMAIN_PERMISSION,
  parseSupportAppealNotReleasedReason,
  supportAppealErrorStatus,
  type SupportAppealDecisionResponse,
} from "@/lib/support/support-appeal-decision";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 기존 회원 차단 경로와 같은 Auth 차단 기간 */
const AUTH_BAN_DURATION = "876000h";
const STATE_RANK: Record<string, number> = { normal: 0, unlisted: 1, warned: 2, blocked: 3 };
const LEVEL_RANK: Record<string, number> = { unlist: 1, warn: 2, block: 3 };

const fail = (error: string, extra?: Record<string, unknown>) =>
  NextResponse.json({ ok: false, error, ...(extra ?? {}) }, { status: supportAppealErrorStatus(error) });

/** 판정 기록 표가 없음 (마이그레이션 적용 전) */
function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /could not find the table|relation .* does not exist/i.test(String(err.message ?? ""))
  );
}

type RpcDetail = {
  user_id?: string | null;
  sanction_id?: string | null;
  restriction?: string | null;
  auth_unban_required?: boolean;
  community_sanction_id?: string | null;
  moim_revoke?: {
    moim_id?: string;
    platform_state?: string;
    level?: string;
    name?: string;
    notify_user_ids?: string[];
    moim_status?: "active" | "closed" | "deleted";
    retention_ended_at?: string | null;
  } | null;
};

type RpcOk = {
  ok: true;
  id: string;
  decision: "accept" | "reject";
  requester_user_id: string;
  reference_type: string;
  reference_id: string;
  released: boolean;
  not_released_reason?: string | null;
  detail: RpcDetail | null;
  case_closed: boolean;
  case: SupportCaseRow | null;
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ caseId: string }> }) {
  const gate = await requireAdminPermission("support");
  if (!gate.ok) return gate.response;
  const { actor, sb } = gate;

  const cid = String((await ctx.params).caseId ?? "").trim();
  if (!UUID_RE.test(cid)) return fail("invalid_case_id");

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("invalid_json");
  }
  const decision = parseSupportAppealDecision(body?.decision);
  if (!decision) return fail("invalid_decision");
  const reason = parseAdminReason(body?.reason);
  if (!reason) return fail("reason_required");

  const { data: caseRow, error: caseErr } = await sb
    .from("support_cases")
    .select("id, requester_user_id, reference_type, reference_id, status")
    .eq("id", cid)
    .maybeSingle();
  if (caseErr) return fail("load_failed");
  if (!caseRow) return fail("not_found");
  const c = caseRow as { requester_user_id: string; reference_type: string | null; reference_id: string | null };
  const referenceType = c.reference_type;
  if (!isSupportAppealReferenceType(referenceType)) return fail("not_appeal");

  // 도메인 권한 — 거래(O-2)는 위 가드가 이미 활성(정지 아님) 관리자만 통과시킨다
  const domainKey = SUPPORT_APPEAL_DOMAIN_PERMISSION[referenceType];
  if (domainKey && !actor.isSuperAdmin && !permissionKeyAllowed(actor.permissions, domainKey)) {
    return fail("forbidden_permission", { permission: domainKey });
  }

  // 쓰기 전 확인: 판정 기록 표(=판정 함수) 있음 · 아직 판정 안 됨
  const { data: existing, error: existingErr } = await sb
    .from(SUPPORT_APPEAL_DECISIONS_TABLE)
    .select("decision, decided_at")
    .eq("case_id", cid)
    .maybeSingle();
  if (existingErr) return isMissingTableError(existingErr) ? fail("appeal_decision_unavailable") : fail("load_failed");
  if (existing) {
    const ex = existing as { decision?: string; decided_at?: string };
    return fail("conflict", { decision: ex.decision ?? null, decidedAt: ex.decided_at ?? null });
  }

  // 계정 조치 받아들임 — 기존 회원 복구 규칙(최고관리자 대상 보호 · 차단이면 Auth 해제 먼저)
  let preUnbannedUserId: string | null = null;
  if (decision === "accept" && referenceType === "ACCOUNT_MODERATION") {
    const target = c.requester_user_id;
    const guard = await assertMemberModerationTargetAllowed(sb, { targetUserId: target, actorIsSuperAdmin: actor.isSuperAdmin });
    if (!guard.ok) return fail(guard.error);
    const [{ data: prof }, { data: ev }] = await Promise.all([
      sb.from("profiles").select("status, deleted_at").eq("id", target).maybeSingle(),
      sb.from("user_moderation_events").select("action, user_id").eq("id", String(c.reference_id ?? "")).maybeSingle(),
    ]);
    const p = (prof ?? null) as { status?: string | null; deleted_at?: string | null } | null;
    const e = (ev ?? null) as { action?: string | null; user_id?: string | null } | null;
    const blocked = String(p?.status ?? "").trim().toLowerCase() === "blocked" && !p?.deleted_at;
    if (blocked && e?.action === "ban" && String(e.user_id ?? "") === target) {
      const { error: unbanErr } = await sb.auth.admin.updateUserById(target, { ban_duration: "none" } as never);
      if (unbanErr) {
        void appendAuditLog(sb, {
          actor_type: "admin",
          actor_id: actor.userId,
          target_type: "user",
          target_id: target,
          action: "moderation_restore_failed",
          before_json: { status: "blocked" },
          after_json: { result: "FAILED", errorCode: "auth_unblock_failed", via: "support_appeal", support_case_id: cid },
        });
        return fail("auth_unblock_failed");
      }
      preUnbannedUserId = target;
    }
  }

  /**
   * Auth 를 먼저 풀었는데 판정이 실패·미해제면 다시 차단 (기존 차단 경로의 보상과 같은 기록).
   * 다시 막기 전에 profile 을 한 번 더 읽는다 — 이미 `verified_user` 면(다른 관리자의 받아들임이 먼저 저장됐거나,
   * 이 요청의 DB 함수가 저장됐는데 응답만 잃었음) 계정은 복구된 것이므로 다시 막지 않는다.
   */
  const rebanIfNeeded = async (why: string): Promise<boolean> => {
    if (!preUnbannedUserId) return true;
    const { data: nowProf, error: nowErr } = await sb
      .from("profiles")
      .select("status, deleted_at")
      .eq("id", preUnbannedUserId)
      .maybeSingle();
    const nowStatus = String((nowProf as { status?: string | null } | null)?.status ?? "").trim().toLowerCase();
    if (!nowErr && nowStatus === "verified_user") return true;
    const { error: rebanErr } = await sb.auth.admin.updateUserById(preUnbannedUserId, { ban_duration: AUTH_BAN_DURATION } as never);
    void appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: actor.userId,
      target_type: "user",
      target_id: preUnbannedUserId,
      action: "moderation_restore_failed",
      before_json: { status: "blocked" },
      after_json: {
        result: rebanErr ? "COMPENSATION_FAILED" : "FAILED",
        errorCode: why,
        auth: rebanErr ? "still_unbanned" : "compensated_reban",
        via: "support_appeal",
        support_case_id: cid,
      },
    });
    return !rebanErr;
  };

  const meta = getAuditRequestMeta(req);
  const { data, error } = await sb.rpc(SUPPORT_APPEAL_DECIDE_RPC, {
    p_case_id: cid,
    p_decision: decision,
    p_reason: reason,
    p_admin_id: actor.userId,
    p_ip: meta.ip ?? null,
    p_user_agent: meta.userAgent ?? null,
  });
  if (error) {
    const code = isMissingRpcError(error) ? "appeal_decision_unavailable" : "decide_failed";
    if (!(await rebanIfNeeded(code))) return fail("compensation_failed");
    return fail(code);
  }
  const r = (data ?? {}) as Partial<RpcOk> & { ok?: boolean; error?: string; decided_at?: string };
  if (r.ok !== true || !r.id) {
    const code = String(r.error ?? "decide_failed");
    if (!(await rebanIfNeeded(code))) return fail("compensation_failed");
    if (code === "conflict") return fail(code, { decision: r.decision ?? null, decidedAt: r.decided_at ?? null });
    if (code === "not_releasable") {
      return fail(code, { notReleasedReason: parseSupportAppealNotReleasedReason(r.not_released_reason) });
    }
    return fail(code);
  }
  const result = r as RpcOk;
  const detail = result.detail ?? {};
  if (preUnbannedUserId && !(result.released && detail.auth_unban_required)) {
    // 판정은 기록됐지만 이 차단을 풀지 않았다(그사이 다른 조치 등) → Auth 차단을 되돌린다
    await rebanIfNeeded("not_released");
  }

  // 커밋 뒤 — 기존 해제 화면과 같은 알림·정리 (실패는 기록만, 판정은 이미 저장됨)
  let sideEffectWarning = false;
  const safely = async (label: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (e) {
      sideEffectWarning = true;
      console.error(`[support-appeal-decision] ${label}`, e instanceof Error ? e.message : e);
    }
  };

  if (result.released) {
    const userId = String(detail.user_id ?? "");
    if (referenceType === "TRADE_SANCTION" && userId) {
      await safely("trade_notify", () =>
        notifyTradeSanction(sb, { userId, sanctionId: String(detail.sanction_id ?? result.reference_id), kind: "revoked", reason })
      );
    } else if (referenceType === "ACCOUNT_MODERATION" && userId) {
      await safely("sessions", () => invalidateAllUserSessions(sb, userId, "moderation_restore"));
    } else if (referenceType === "MOIM_SANCTION") {
      const mr = detail.moim_revoke ?? null;
      if (mr?.moim_id) {
        // 모임 단위 제재 — 기존 해제 라우트(`/api/admin/moim/sanctions/[id]`)와 같은 조건·같은 알림
        const linkUrl = moimNotifyLink(
          moimViewStateFromRpc({ moim_status: mr.moim_status, retention_ended_at: mr.retention_ended_at ?? null }),
          true,
          moimPaths.home(mr.moim_id),
          { result: false }
        );
        const level = mr.level ?? "";
        if (
          linkUrl &&
          (level === "unlist" || level === "warn" || level === "block") &&
          (STATE_RANK[mr.platform_state ?? ""] ?? 99) < LEVEL_RANK[level]
        ) {
          const moimId = mr.moim_id;
          notifyMoimAfterResponse(() =>
            notifyMoimMany(sb, mr.notify_user_ids ?? [], {
              kind: "moim_sanction_released",
              variant: level,
              moimId,
              linkUrl,
              dedupeRef: result.reference_id,
              vars: { moim: mr.name ?? "" },
            })
          );
        }
      } else if (userId && detail.community_sanction_id) {
        // 회원·모임장 이용 제한 — 커뮤니티 제한 해제 화면과 같은 알림
        const restriction =
          detail.restriction === "post" || detail.restriction === "comment" || detail.restriction === "all" ? detail.restriction : null;
        await safely("moim_member_notify", () =>
          notifyCommunitySanction(sb, {
            userId,
            sanctionId: String(detail.community_sanction_id),
            kind: "revoked",
            restriction,
            reason,
          })
        );
      }
    }
  }
  if (result.case_closed && result.case) {
    const closedCase = result.case;
    await safely("case_resolved_notify", () => notifySupportCaseResolvedToRequester(sb, closedCase, actor.userId));
  }

  const res: SupportAppealDecisionResponse = {
    ok: true,
    id: result.id,
    decision: result.decision,
    referenceType,
    released: result.released === true,
    caseClosed: result.case_closed === true,
    ...(result.released !== true && parseSupportAppealNotReleasedReason(result.not_released_reason)
      ? { notReleasedReason: parseSupportAppealNotReleasedReason(result.not_released_reason)! }
      : {}),
    ...(sideEffectWarning ? { sideEffectWarning: true } : {}),
  };
  return NextResponse.json(res);
}
