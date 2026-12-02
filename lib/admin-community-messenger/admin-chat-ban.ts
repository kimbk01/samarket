/**
 * telRING 채팅 이용 제한 저장·해제 (Owner 2026-12-02 · 설계 §5·§6-4 S9) — 서버 전용.
 * 저장소 = `sanctions` (`sanction_type='chat_ban'`, `scope='platform'`) · 감사 = `audit_logs`.
 * 같은 회원에게 유효한 제한이 있으면 새로 만들지 않는다(400 `already_restricted` + 안내 문구).
 * 읽고 쓰기 사이 잠금은 없다 — 두 관리자가 동시에 걸면 2행이 생길 수 있으나, 전송 검사는 유효한 1행만 보면 되므로 결과는 같다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  CHAT_BAN_SANCTION_TYPE,
  CHAT_BAN_SCOPE,
  chatBanEndAt,
  loadActiveChatBan,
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
  const existing = await loadActiveChatBan(sb, input.userId);
  if (existing) return { ok: false, error: "already_restricted", status: 400 };
  const now = new Date();
  const endAt = chatBanEndAt(input.period, now);
  const { data, error } = await sb
    .from("sanctions")
    .insert({
      user_id: input.userId,
      sanction_type: CHAT_BAN_SANCTION_TYPE,
      scope: CHAT_BAN_SCOPE,
      start_at: now.toISOString(),
      end_at: endAt,
      reason: input.reason,
      created_by: input.actorId,
      source_report_id: input.sourceReport?.id ?? null,
      source_report_kind: input.sourceReport?.kind ?? null,
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[admin-chat-ban] insert failed", error?.message ?? "no row");
    return { ok: false, error: "save_failed", status: 500 };
  }
  const id = String((data as { id: string }).id);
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
  const { data: updated, error } = await sb
    .from("sanctions")
    .update({ revoked_at: nowIso, revoked_by: input.actorId, revoke_reason: input.reason })
    .eq("id", input.sanctionId)
    .is("revoked_at", null)
    .select("id");
  if (error) {
    console.error("[admin-chat-ban] lift failed", error.message);
    return { ok: false, error: "save_failed", status: 500 };
  }
  if (!Array.isArray(updated) || updated.length === 0) return { ok: false, error: "stale_state", status: 409 };
  await appendAdminRouteAudit(sb, req, {
    actorId: input.actorId,
    targetType: "member",
    targetId: row.user_id,
    action: CHAT_ADMIN_AUDIT_CHAT_BAN_LIFT,
    before: { sanction_id: row.id, end_at: row.end_at, revoked_at: null },
    after: { sanction_id: row.id, revoked_at: nowIso, reason: input.reason },
  });
  return { ok: true };
}
