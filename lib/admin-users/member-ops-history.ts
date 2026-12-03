/**
 * Member Control Center — operations history from existing audit sources.
 * DO NOT invent a new audit system or infer missing before/after.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingRelation } from "@/lib/admin-users/member-tab-query";
import { translateBy } from "@/lib/i18n/translate-by";
import type { AppLanguageCode } from "@/lib/i18n/config";
import type { MessageKey } from "@/lib/i18n/messages";

export type MemberOpsHistorySource =
  | "user_moderation_events"
  | "audit_logs"
  | "trust_events"
  | "account_deletion_requests";

export type MemberOpsHistoryItem = {
  id: string;
  source: MemberOpsHistorySource;
  /** 기계용 액션 키 (예: user_purge, promote_to_admin) */
  action: string;
  /** 화면용 짧은 설명 */
  actionLabel: string;
  actorId: string | null;
  /** profiles.username 또는 이메일 로컬파트 — 없으면 null */
  actorLoginId: string | null;
  actorDisplayName: string | null;
  targetId: string;
  reason: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  /** ISO-8601 (DB 원본) */
  createdAt: string;
};

export type MemberOpsHistoryPayload = {
  page: number;
  pageSize: number;
  items: MemberOpsHistoryItem[];
  nextCursor: string | null;
  sources: {
    moderation: { ok: true } | { ok: false; error: string };
    audit: { ok: true } | { ok: false; error: string };
    trust: { ok: true } | { ok: false; error: string };
    deletionRequests: { ok: true } | { ok: false; error: string };
  };
};

function str(row: Record<string, unknown>, key: string): string {
  return String(row[key] ?? "").trim();
}

function asJson(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** 화면용 짧은 설명 — 문구 키 (어드민 감사 7단계 S7 · 코드 안 한국어 금지). 서버가 요청 언어로 채운다. */
const ACTION_LABEL_KEY: Record<string, MessageKey> = {
  soft_delete: "admin_s7m_ops_withdraw_anonymize",
  purge: "admin_s7m_ops_purge",
  user_withdraw: "admin_s7m_ops_withdraw_anonymize",
  user_purge: "admin_s7m_ops_purge",
  "my.account.leave_request": "admin_s7m_ops_leave_request",
  "admin.account_deletion.reject": "admin_s7m_ops_deletion_reject",
  promote_to_admin: "admin_s7m_ops_promote_admin",
  revoke_admin_privilege: "admin_s7m_ops_revoke_admin",
  create_admin: "admin_s7m_ops_create_admin",
  warn: "admin_s7m_ops_warn",
  suspend: "admin_s7m_ops_suspend",
  ban: "admin_s7m_ops_ban",
  restore: "admin_s7m_ops_restore",
  "content_filter.blocked": "admin_s7m_ops_content_filter_blocked",
  "content_filter.repeat_review": "admin_s7m_ops_content_filter_repeat_review",
  deletion_request_open: "admin_s7m_ops_deletion_open",
  deletion_request_processing: "admin_s7m_ops_deletion_processing",
  deletion_request_completed: "admin_s7m_ops_deletion_completed",
  deletion_request_rejected: "admin_s7m_ops_deletion_rejected",
  deletion_request_cancelled: "admin_s7m_ops_deletion_cancelled",
  user_purge_failed: "admin_member_ops_user_purge_failed",
};

export function labelForAction(
  action: string,
  source: MemberOpsHistorySource,
  language: AppLanguageCode = "ko",
): string {
  const key = ACTION_LABEL_KEY[action];
  if (key) return translateBy(language, key);
  if (source === "account_deletion_requests") {
    return translateBy(language, "admin_s7m_ops_deletion_request_action", { action });
  }
  return action;
}

function reasonFromAudit(after: Record<string, unknown> | null, before: Record<string, unknown> | null): string | null {
  const candidates = [after?.reason, after?.adminNote, after?.admin_note, before?.reason];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return null;
}

type ActorProfile = { loginId: string | null; displayName: string | null };

async function loadActorProfiles(
  sb: SupabaseClient,
  actorIds: string[]
): Promise<Map<string, ActorProfile>> {
  const out = new Map<string, ActorProfile>();
  const ids = [...new Set(actorIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return out;

  const { data, error } = await sb
    .from("profiles")
    .select("id, username, email, nickname, display_name")
    .in("id", ids);
  if (error || !data) return out;

  for (const raw of data as Array<Record<string, unknown>>) {
    const id = str(raw, "id");
    if (!id) continue;
    const username = str(raw, "username");
    const email = str(raw, "email");
    const loginId = username || (email.includes("@") ? email.split("@")[0] : email) || null;
    const displayName = str(raw, "nickname") || str(raw, "display_name") || loginId;
    out.set(id, { loginId, displayName: displayName || null });
  }
  return out;
}

export async function loadMemberOpsHistory(
  sb: SupabaseClient,
  userId: string,
  opts: { page: number; pageSize: number; cursor: string | null; language?: AppLanguageCode }
): Promise<MemberOpsHistoryPayload> {
  const uid = userId.trim();
  const language = opts.language ?? "ko";
  const pageSize = opts.pageSize;
  const cursor = opts.cursor?.trim() || null;
  const take = pageSize + 1;

  let moderationQ = sb
    .from("user_moderation_events")
    .select("id, user_id, actor_id, action, from_status, to_status, reason, created_at")
    .eq("user_id", uid)
    .order("created_at", { ascending: false })
    .limit(take);
  let auditQ = sb
    .from("audit_logs")
    .select("id, actor_id, target_type, target_id, action, before_json, after_json, created_at")
    .eq("target_id", uid)
    .order("created_at", { ascending: false })
    .limit(take);
  let trustQ = sb
    .from("trust_events")
    .select("id, member_id, event_type, source_type, direction, occurred_at")
    .eq("member_id", uid)
    .order("occurred_at", { ascending: false })
    .limit(take);
  let deletionQ = sb
    .from("account_deletion_requests")
    .select("id, user_id, status, reason, requested_at, processed_at, processed_by, admin_note")
    .eq("user_id", uid)
    .order("requested_at", { ascending: false })
    .limit(take);

  if (cursor) {
    moderationQ = moderationQ.lt("created_at", cursor);
    auditQ = auditQ.lt("created_at", cursor);
    trustQ = trustQ.lt("occurred_at", cursor);
    deletionQ = deletionQ.lt("requested_at", cursor);
  }

  const [moderationRes, auditRes, trustRes, deletionRes] = await Promise.all([
    moderationQ,
    auditQ,
    trustQ,
    deletionQ,
  ]);

  const sources: MemberOpsHistoryPayload["sources"] = {
    moderation: moderationRes.error
      ? isMissingRelation(moderationRes.error.message, "user_moderation_events")
        ? { ok: true }
        : { ok: false, error: moderationRes.error.message }
      : { ok: true },
    audit: auditRes.error
      ? isMissingRelation(auditRes.error.message, "audit_logs")
        ? { ok: true }
        : { ok: false, error: auditRes.error.message }
      : { ok: true },
    trust: trustRes.error
      ? isMissingRelation(trustRes.error.message, "trust_events")
        ? { ok: true }
        : { ok: false, error: trustRes.error.message }
      : { ok: true },
    deletionRequests: deletionRes.error
      ? isMissingRelation(deletionRes.error.message, "account_deletion_requests")
        ? { ok: true }
        : { ok: false, error: deletionRes.error.message }
      : { ok: true },
  };

  const items: MemberOpsHistoryItem[] = [];

  if (!moderationRes.error) {
    for (const raw of (moderationRes.data ?? []) as Record<string, unknown>[]) {
      const action = str(raw, "action");
      items.push({
        id: `moderation:${str(raw, "id")}`,
        source: "user_moderation_events",
        action,
        actionLabel: labelForAction(action, "user_moderation_events", language),
        actorId: str(raw, "actor_id") || null,
        actorLoginId: null,
        actorDisplayName: null,
        targetId: str(raw, "user_id") || uid,
        reason: str(raw, "reason") || null,
        before: str(raw, "from_status") ? { status: str(raw, "from_status") } : null,
        after: str(raw, "to_status") ? { status: str(raw, "to_status") } : null,
        createdAt: str(raw, "created_at"),
      });
    }
  }

  if (!auditRes.error) {
    for (const raw of (auditRes.data ?? []) as Record<string, unknown>[]) {
      const action = str(raw, "action");
      const before = asJson(raw.before_json);
      const after = asJson(raw.after_json);
      items.push({
        id: `audit:${str(raw, "id")}`,
        source: "audit_logs",
        action,
        actionLabel: labelForAction(action, "audit_logs", language),
        actorId: str(raw, "actor_id") || null,
        actorLoginId: null,
        actorDisplayName: null,
        targetId: str(raw, "target_id") || uid,
        reason: reasonFromAudit(after, before),
        before,
        after,
        createdAt: str(raw, "created_at"),
      });
    }
  }

  if (!trustRes.error) {
    for (const raw of (trustRes.data ?? []) as Record<string, unknown>[]) {
      const action = str(raw, "event_type") || str(raw, "source_type");
      items.push({
        id: `trust:${str(raw, "id")}`,
        source: "trust_events",
        action,
        actionLabel: labelForAction(action, "trust_events", language),
        actorId: null,
        actorLoginId: null,
        actorDisplayName: null,
        targetId: str(raw, "member_id") || uid,
        reason: str(raw, "source_type") || null,
        before: null,
        after: str(raw, "direction") ? { direction: str(raw, "direction") } : null,
        createdAt: str(raw, "occurred_at"),
      });
    }
  }

  if (!deletionRes.error) {
    for (const raw of (deletionRes.data ?? []) as Record<string, unknown>[]) {
      const status = str(raw, "status") || "requested";
      const action = `deletion_request_${status}`;
      const processedAt = str(raw, "processed_at");
      const requestedAt = str(raw, "requested_at");
      items.push({
        id: `deletion:${str(raw, "id")}`,
        source: "account_deletion_requests",
        action,
        actionLabel: labelForAction(action, "account_deletion_requests", language),
        actorId: str(raw, "processed_by") || null,
        actorLoginId: null,
        actorDisplayName: null,
        targetId: str(raw, "user_id") || uid,
        reason: str(raw, "admin_note") || str(raw, "reason") || null,
        before: { status: "requested", requestedAt },
        after: {
          status,
          processedAt: processedAt || null,
          reason: str(raw, "reason") || null,
          adminNote: str(raw, "admin_note") || null,
        },
        createdAt: processedAt || requestedAt,
      });
    }
  }

  const actorMap = await loadActorProfiles(
    sb,
    items.map((item) => item.actorId ?? "").filter(Boolean)
  );
  for (const item of items) {
    if (!item.actorId) continue;
    const profile = actorMap.get(item.actorId);
    if (!profile) continue;
    item.actorLoginId = profile.loginId;
    item.actorDisplayName = profile.displayName;
  }

  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const pageItems = items.slice(0, pageSize);
  const nextCursor = items.length > pageSize ? pageItems[pageItems.length - 1]?.createdAt ?? null : null;

  return {
    page: opts.page,
    pageSize,
    items: pageItems,
    nextCursor,
    sources,
  };
}
