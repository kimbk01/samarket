/**
 * 공용 관리자 처리 (원래 app/api/admin/users/[id]/moderation/route.ts 본문 그대로 이동). 서버 전용.
 * 원래 라우트(권한 키 `users`)와 거래 Admin 라우트(O-2 활성 관리자 전원)가 같은 처리를 공유한다.
 */
import "server-only";
import type { SharedAdminHandlerGate } from "@/lib/admin/shared-handlers/shared-admin-handler-gate";
import { NextRequest, NextResponse } from "next/server";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { translate } from "@/lib/i18n/messages";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import {
  listOwnerStoresSalesSuspendedBySanction,
  suspendOwnerStoreSalesOnMemberSanction,
} from "@/lib/admin-business/suspend-owner-store-sales-on-member-sanction";
import { insertModerationEvent, invalidateAllUserSessions } from "@/lib/admin/admin-user-server";
import { moderationActionToProfilePatch } from "@/lib/admin-users/moderation-status";
import { assertMemberModerationTargetAllowed } from "@/lib/admin-users/member-moderation-target";
import { releaseSupportAssignmentsIfNoSupportPermission } from "@/lib/support/support-assignee-permission-sync";
import {
  safePauseAdvertiserRunningAds,
  type PauseAdvertiserAdsResult,
} from "@/lib/ads/sanctions/pause-advertiser-ads";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";
import { adminErrorKey } from "@/lib/admin/ui/admin-error-message";


const ACTIONS = ["warn", "suspend", "ban", "restore"] as const;

export async function handleAdminMemberModerationGet(
  gate: SharedAdminHandlerGate,
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {

  const { id } = await context.params;
  const userId = id?.trim();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  const { sb } = gate;
  const { data, error } = await sb
    .from("user_moderation_events")
    .select("id, user_id, actor_id, action, from_status, to_status, reason, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    if (error.message?.includes("user_moderation_events") && error.message.includes("does not exist")) {
      return NextResponse.json({ ok: true, events: [] });
    }
    return adminErrorResponse("load_failed", 500, error);
  }

  return NextResponse.json({ ok: true, events: data ?? [] });
}

export async function handleAdminMemberModerationPost(
  gate: SharedAdminHandlerGate,
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {

  const { id } = await context.params;
  const userId = id?.trim();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  let body: { action?: string; reason?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const action = String(body.action ?? "").trim().toLowerCase();
  /** R2 — 제재·해제(L2) 사유: 화면 확인창과 같은 최소 길이로 검증하고 감사 기록에 남긴다. */
  const reason = parseAdminReason(body.reason);
  if (!ACTIONS.includes(action as (typeof ACTIONS)[number])) {
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  }
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  const { sb, actor } = gate;

  const { data: targetProfile, error: profileErr } = await sb
    .from("profiles")
    .select("id, status, deleted_at, nickname")
    .eq("id", userId)
    .maybeSingle();
  if (profileErr) {
    return adminErrorResponse("load_failed", 500, profileErr);
  }
  if (!targetProfile) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const targetGuard = await assertMemberModerationTargetAllowed(sb, {
    targetUserId: userId,
    actorIsSuperAdmin: actor.isSuperAdmin,
  });
  if (!targetGuard.ok) {
    return NextResponse.json({ ok: false, error: targetGuard.error }, { status: targetGuard.status });
  }

  const fromStatus = String((targetProfile as { status?: string }).status ?? "");
  const deletedAt = (targetProfile as { deleted_at?: string | null }).deleted_at ?? null;
  const fromStatusNorm = fromStatus.trim().toLowerCase();
  const isWithdrawnTarget =
    Boolean(deletedAt) ||
    fromStatusNorm === "deleted" ||
    fromStatusNorm === "withdrawn" ||
    fromStatusNorm === "deactivated";

  // P0: withdraw/anonymize is not recoverable via moderation restore.
  if (action === "restore" && isWithdrawnTarget) {
    return NextResponse.json(
      { ok: false, error: "withdrawn_not_restorable", message: translate("ko", "admin_member_moderation_withdrawn_not_restorable") },
      { status: 409 }
    );
  }
  // P0: ban/block must not target already withdrawn accounts (collision with delete path).
  if (action === "ban" && isWithdrawnTarget) {
    return NextResponse.json(
      { ok: false, error: "already_withdrawn", message: translate("ko", "admin_member_moderation_already_withdrawn") },
      { status: 409 }
    );
  }
  if (action === "restore" && fromStatusNorm !== "suspended" && fromStatusNorm !== "blocked") {
    return NextResponse.json(
      { ok: false, error: "restore_not_applicable", message: translate("ko", "admin_member_moderation_restore_not_applicable") },
      { status: 409 }
    );
  }

  const patch = moderationActionToProfilePatch(action as (typeof ACTIONS)[number]);
  const toStatus = patch?.status ? String(patch.status) : fromStatus;

  /**
   * P0-R2 moderation consistency (Auth ⟂ Postgres — not a fake single DB TX):
   *
   * BLOCK (ban):
   *   1) Auth ban first — fail closed with no DB mutation if Auth fails
   *   2) Profile → blocked
   *   3) Session revoke + cache invalidate
   *   4) Success audit + moderation log
   *   On profile fail after Auth: Auth unban compensate + FAILED audit\n   *   On compensate fail: COMPENSATION_FAILED (not false SUCCESS)
   *
   * UNBLOCK (restore from blocked):
   *   1) Profile → verified_user
   *   2) Auth unban
   *   3) Cache invalidate
   *   4) Success audit + log
   *   On Auth fail: profile rollback to blocked + FAILED audit
   *
   * SUSPEND:
   *   Profile → suspended → session/cache invalidate (login remains allowed) → audit/log
   *
   * Silent partial success FORBIDDEN — operator receives ok:false with explicit error.
   */

  const failAudit = (errorCode: string, detail: string, after: Record<string, unknown>) => {
    // 원문은 서버 로그·감사 기록으로만 — 응답에는 싣지 않는다 (재감사 v2 §4-9)
    console.error("[admin-member-moderation]", errorCode, detail);
    void appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: actor.userId,
      target_type: "user",
      target_id: userId,
      action: `moderation_${action}_failed`,
      before_json: { status: fromStatus },
      after_json: { ...after, result: "FAILED", errorCode, detail: detail.slice(0, 500) },
    });
  };

  // —— BAN / BLOCK —— Auth first
  if (action === "ban") {
    try {
      const { error: banErr } = await sb.auth.admin.updateUserById(userId, {
        ban_duration: "876000h",
      } as never);
      if (banErr) throw banErr;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      failAudit("auth_block_failed", detail, { status: fromStatus });
      return NextResponse.json(
        {
          ok: false,
          error: "auth_block_failed",
          result: "FAILED",
          message: translate("ko", "admin_member_moderation_auth_block_failed"),
        },
        { status: 500 }
      );
    }

    if (patch) {
      const { error: updateErr } = await sb.from("profiles").update(patch).eq("id", userId);
      if (updateErr) {
        let compensateOk = false;
        let compensateDetail = "";
        try {
          const { error: unbanErr } = await sb.auth.admin.updateUserById(userId, {
            ban_duration: "none",
          } as never);
          if (unbanErr) throw unbanErr;
          compensateOk = true;
        } catch (compErr) {
          compensateDetail =
            compErr instanceof Error ? compErr.message : String(compErr);
        }
        if (!compensateOk) {
          failAudit("compensation_failed", `${updateErr.message} | unban: ${compensateDetail}`, {
            status: fromStatus,
            auth: "COMPENSATION_FAILED",
            profile: "still_pre_ban",
            auth_ban: "still_banned",
          });
          return NextResponse.json(
            {
              ok: false,
              error: "compensation_failed",
              result: "COMPENSATION_FAILED",
              message: translate("ko", "admin_member_moderation_block_profile_and_compensation_failed"),
              // detail is operator-facing; do not invent success
            },
            { status: 500 }
          );
        }
        failAudit("profile_block_failed", updateErr.message, {
          status: fromStatus,
          auth: "compensated_unban",
          result: "FAILED",
        });
        return NextResponse.json(
          {
            ok: false,
            error: "profile_block_failed",
            result: "FAILED",
            message: translate("ko", "admin_member_moderation_block_profile_failed_compensated"),
          },
          { status: 500 }
        );
      }
    }

    await invalidateAllUserSessions(sb, userId, "moderation_ban");

    const logId = await insertModerationEvent(sb, {
      userId,
      actorId: actor.userId,
      action: "ban",
      fromStatus,
      toStatus,
      reason: `[SUCCESS] ${reason}`.slice(0, 2000),
    });

    void appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: actor.userId,
      target_type: "user",
      target_id: userId,
      action: "moderation_ban",
      before_json: { status: fromStatus },
      after_json: { status: toStatus, logId, result: "SUCCESS", auth: "banned", sessions: "revoked", reason },
    });

    const ownerStoreSales = await suspendOwnerStoreSalesOnMemberSanction(sb, {
      userId,
      actorId: actor.userId,
      sanction: "ban",
      reason,
    });
    // 고객센터 S-7: 차단(로그인 불가)도 정지와 같은 규칙 — 진행 중 담당 해제 + 답 못 받은 고객 글 전원 다시 알림
    await releaseSupportAssignmentsIfNoSupportPermission(sb, { userId, changedBy: actor.userId });
    // 광고 제재 (설계 plan.html v3 §7 「계정 정지와 연동」 2026-12-01): 회원 광고(상위노출·피드 배너) + 그 회원 소유 매장 광고(DIPICK 배너·매장 홍보·사장님 팝업) 노출 중 → 일시중지
    const adsPaused = await safePauseAdvertiserRunningAds(sb, {
      memberId: userId,
      includeMemberOwnedStores: true,
      actorId: actor.userId,
      reason,
    });
    return NextResponse.json({
      ok: true,
      result: "SUCCESS",
      logId,
      status: toStatus,
      owner_store_sales: { suspended: ownerStoreSales.filter((r) => r.changed) },
      ads_paused: adsPaused,
    });
  }

  // —— RESTORE from blocked —— profile then Auth unban
  if (action === "restore" && fromStatusNorm === "blocked") {
    if (patch) {
      const { error: updateErr } = await sb.from("profiles").update(patch).eq("id", userId);
      if (updateErr) {
        failAudit("profile_unblock_failed", updateErr.message, { status: fromStatus });
        return NextResponse.json(
          {
            ok: false,
            error: "profile_unblock_failed",
            result: "FAILED",
            message: translate("ko", "admin_member_moderation_unblock_profile_failed"),
          },
          { status: 500 }
        );
      }
    }

    try {
      const { error: unbanErr } = await sb.auth.admin.updateUserById(userId, {
        ban_duration: "none",
      } as never);
      if (unbanErr) throw unbanErr;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const { error: rollbackErr } = await sb
        .from("profiles")
        .update({ status: "blocked", deleted_at: null })
        .eq("id", userId);
      if (rollbackErr) {
        failAudit("compensation_failed", `${detail} | rollback: ${rollbackErr.message}`, {
          status: "inconsistent",
          auth: "still_banned",
          profile: "ROLLBACK_FAILED",
          result: "COMPENSATION_FAILED",
        });
        return NextResponse.json(
          {
            ok: false,
            error: "compensation_failed",
            result: "COMPENSATION_FAILED",
            message: translate("ko", "admin_member_moderation_unblock_auth_and_rollback_failed"),
          },
          { status: 500 }
        );
      }
      failAudit("auth_unblock_failed", detail, {
        status: "blocked",
        profile: "rolled_back_blocked",
        result: "FAILED",
      });
      return NextResponse.json(
        {
          ok: false,
          error: "auth_unblock_failed",
          result: "FAILED",
          message: translate("ko", "admin_member_moderation_unblock_auth_failed"),
        },
        { status: 500 }
      );
    }

    // Restore does not re-issue sessions; clear warm caches so new login sees ACTIVE.
    await invalidateAllUserSessions(sb, userId, "moderation_restore");

    const logId = await insertModerationEvent(sb, {
      userId,
      actorId: actor.userId,
      action: "restore",
      fromStatus,
      toStatus,
      reason: `[SUCCESS] ${reason}`.slice(0, 2000),
    });

    void appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: actor.userId,
      target_type: "user",
      target_id: userId,
      action: "moderation_restore",
      before_json: { status: fromStatus },
      after_json: { status: toStatus, logId, result: "SUCCESS", auth: "unbanned", reason },
    });

    const stillSuspended = await listOwnerStoresSalesSuspendedBySanction(sb, userId);
    return NextResponse.json({
      ok: true,
      result: "SUCCESS",
      logId,
      status: toStatus,
      owner_store_sales: { still_suspended: stillSuspended },
    });
  }

  // —— warn / suspend / restore-from-suspended ——
  if (patch) {
    const { error: updateErr } = await sb.from("profiles").update(patch).eq("id", userId);
    if (updateErr) {
      failAudit("profile_update_failed", updateErr.message, { status: fromStatus });
      return NextResponse.json(
        {
          ok: false,
          error: "profile_update_failed",
          errorKey: adminErrorKey("profile_update_failed"),
          result: "FAILED",
        },
        { status: 500 }
      );
    }
  }

  if (action === "suspend") {
    await invalidateAllUserSessions(sb, userId, "moderation_suspend");
    // 고객센터 S-7 (2026-11-29): 정지된 운영자(최고관리자 제외)는 고객 문의를 받을 수 없다 → 진행 중 담당을 풀고
    // 답 못 받은 고객 글을 support 어드민 전원에게 다시 알린다(권한 회수와 같은 규칙 1곳). 실패는 기록만(정지는 이미 저장됨).
    await releaseSupportAssignmentsIfNoSupportPermission(sb, { userId, changedBy: actor.userId });
  }

  if (action === "restore") {
    await invalidateAllUserSessions(sb, userId, "moderation_restore");
  }

  const logId = await insertModerationEvent(sb, {
    userId,
    actorId: actor.userId,
    action: action as "warn" | "suspend" | "ban" | "restore",
    fromStatus,
    toStatus,
    reason: `[SUCCESS] ${reason}`.slice(0, 2000),
  });

  void appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actor.userId,
    target_type: "user",
    target_id: userId,
    action: `moderation_${action}`,
    before_json: { status: fromStatus },
    after_json: { status: toStatus, logId, result: "SUCCESS", reason },
  });

  let ownerStoreSales: Record<string, unknown> | undefined;
  let adsPaused: PauseAdvertiserAdsResult | undefined;
  if (action === "suspend") {
    const res = await suspendOwnerStoreSalesOnMemberSanction(sb, {
      userId,
      actorId: actor.userId,
      sanction: "suspend",
      reason,
    });
    ownerStoreSales = { suspended: res.filter((r) => r.changed) };
    // 광고 제재 (설계 plan.html v3 §7 「계정 정지와 연동」 2026-12-01): 회원 광고(상위노출·피드 배너) + 그 회원 소유 매장 광고(DIPICK 배너·매장 홍보·사장님 팝업) 노출 중 → 일시중지
    adsPaused = await safePauseAdvertiserRunningAds(sb, {
      memberId: userId,
      includeMemberOwnedStores: true,
      actorId: actor.userId,
      reason,
    });
  } else if (action === "restore") {
    ownerStoreSales = { still_suspended: await listOwnerStoresSalesSuspendedBySanction(sb, userId) };
  }
  return NextResponse.json({
    ok: true,
    result: "SUCCESS",
    logId,
    status: toStatus,
    ...(ownerStoreSales ? { owner_store_sales: ownerStoreSales } : {}),
    ...(adsPaused ? { ads_paused: adsPaused } : {}),
  });
}
