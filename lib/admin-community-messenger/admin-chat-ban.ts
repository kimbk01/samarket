/**
 * telRING 채팅 이용 제한 저장·해제 (Owner 2026-12-02 · 설계 §5·§6-4 S9) — 서버 전용.
 * 저장소 = `sanctions` (`sanction_type='chat_ban'`, `scope='platform'`) · 감사 = `audit_logs`.
 * 같은 회원에게 유효한 제한이 있으면 새로 만들지 않는다(400 `already_restricted` + 안내 문구).
 * 걸기는 DB 함수 `admin_apply_chat_ban`(회원 잠금 → 유효 제한 확인 → 넣기 한 트랜잭션, 최종 감사 A8) — 동시에 걸어도 유효 제한 1건.
 * 해제는 그 회원의 유효한 채팅 이용 제한을 모두 해제한다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  CHAT_BAN_SANCTION_TYPE,
  CHAT_BAN_SCOPE,
  chatBanEndAt,
  invalidateChatBanNoticeCache,
  type ChatBanPeriod,
} from "@/lib/community-messenger/chat-ban/chat-ban-core";

export const CHAT_ADMIN_AUDIT_CHAT_BAN = "chat_member.chat_ban" as const;
export const CHAT_ADMIN_AUDIT_CHAT_BAN_LIFT = "chat_member.chat_ban_lift" as const;

/** 원 신고 출처 — 채팅 신고 큐 원천과 같은 이름 */
export type ChatBanSourceReport = { id: string; kind: "messenger" | "trade_chat" | "trade_report" };

export type ChatBanResult =
  | { ok: true; id: string; endAt: string | null }
  | { ok: false; error: string; status: number };

export async function applyChatBan(
  sb: SupabaseClient,
  req: Request,
  input: {
    userId: string;
    period: ChatBanPeriod;
    reason: string;
    actorId: string;
    sourceReport?: ChatBanSourceReport | null;
  }
): Promise<ChatBanResult> {
  const { data: target } = await sb.from("profiles").select("id").eq("id", input.userId).maybeSingle();
  if (!target) return { ok: false, error: "member_not_found", status: 404 };
  const endAt = chatBanEndAt(input.period, new Date());
  /**
   * 최종 감사 A8: 같은 회원 잠금 → 유효 제한 확인 → 넣기를 DB 함수 하나로 (동시에 두 관리자가 걸어도 유효 제한 1건).
   * 예전: 앱에서 확인 뒤 넣기 → 동시 요청이면 2건, 조회 오류면 「없음」으로 보고 넣음.
   */
  const { data: banRaw, error } = await sb.rpc("admin_apply_chat_ban", {
    p_user_id: input.userId,
    p_end_at: endAt,
    p_reason: input.reason,
    p_actor_id: input.actorId,
    p_source_report_id: input.sourceReport?.id ?? null,
    p_source_report_kind: input.sourceReport?.kind ?? null,
  });
  if (error) {
    console.error("[admin-chat-ban] apply failed", error.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  const ban = (banRaw ?? {}) as { ok?: boolean; error?: string; id?: string };
  if (ban.ok !== true || !ban.id) {
    if (ban.error === "already_restricted") return { ok: false, error: "already_restricted", status: 400 };
    if (ban.error === "member_not_found") return { ok: false, error: "member_not_found", status: 404 };
    return { ok: false, error: "save_failed", status: 500 };
  }
  const id = String(ban.id);
  invalidateChatBanNoticeCache(input.userId);
  await appendAdminRouteAudit(sb, req, {
    actorId: input.actorId,
    targetType: "member",
    targetId: input.userId,
    action: CHAT_ADMIN_AUDIT_CHAT_BAN,
    before: null,
    after: {
      sanction_id: id,
      period: input.period,
      end_at: endAt,
      reason: input.reason,
      source_report_id: input.sourceReport?.id ?? null,
      source_report_kind: input.sourceReport?.kind ?? null,
    },
  });
  return { ok: true, id, endAt };
}

export async function liftChatBan(
  sb: SupabaseClient,
  req: Request,
  input: { sanctionId: string; reason: string; actorId: string }
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const { data: before } = await sb
    .from("sanctions")
    .select("id, user_id, sanction_type, end_at, revoked_at")
    .eq("id", input.sanctionId)
    .maybeSingle();
  const row = before as { id: string; user_id: string; sanction_type: string; end_at: string | null; revoked_at: string | null } | null;
  if (!row || row.sanction_type !== CHAT_BAN_SANCTION_TYPE) return { ok: false, error: "restriction_not_found", status: 404 };
  if (row.revoked_at) return { ok: false, error: "stale_state", status: 409 };
  if (row.end_at && new Date(row.end_at).getTime() <= Date.now()) return { ok: false, error: "stale_state", status: 409 };
  const nowIso = new Date().toISOString();
  /**
   * 최종 감사 A8: 이 회원의 유효한 채팅 이용 제한을 모두 해제 — 예전에 2건이 생긴 경우 1건만 풀려 계속 막히던 문제.
   * 누른 행이 아직 유효해야 한다(위 409 검사), 같은 회원·같은 종류·미해제·기간 안만.
   */
  const { data: updated, error } = await sb
    .from("sanctions")
    .update({ revoked_at: nowIso, revoked_by: input.actorId, revoke_reason: input.reason })
    .eq("user_id", row.user_id)
    .eq("sanction_type", CHAT_BAN_SANCTION_TYPE)
    .eq("scope", CHAT_BAN_SCOPE)
    .is("revoked_at", null)
    .or(`end_at.is.null,end_at.gt.${nowIso}`)
    .select("id");
  if (error) {
    console.error("[admin-chat-ban] lift failed", error.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  if (!Array.isArray(updated) || updated.length === 0) return { ok: false, error: "stale_state", status: 409 };
  invalidateChatBanNoticeCache(row.user_id);
  await appendAdminRouteAudit(sb, req, {
    actorId: input.actorId,
    targetType: "member",
    targetId: row.user_id,
    action: CHAT_ADMIN_AUDIT_CHAT_BAN_LIFT,
    before: { sanction_id: row.id, end_at: row.end_at, revoked_at: null },
    after: {
      sanction_id: row.id,
      revoked_sanction_ids: (updated as Array<{ id: string }>).map((u) => u.id),
      revoked_at: nowIso,
      reason: input.reason,
    },
  });
  return { ok: true };
}
