import type { SupabaseClient } from "@supabase/supabase-js";
import type { ModerationAction } from "@/lib/admin/admin-user-server";
import {
  invalidateTradePostDetailSharedCache,
  invalidateTradeSellerPublicSharedCache,
} from "@/lib/posts/post-detail-shared-cache.server";
import { internalErrorCode } from "@/lib/security/internal-error-code";

/** 어드민 회원 삭제 모드 — 제품 용어 */
export type AdminUserDeleteMode = "withdraw" | "purge";

const MODE_ALIASES: Record<string, AdminUserDeleteMode> = {
  withdraw: "withdraw",
  purge: "purge",
  soft: "withdraw",
  hard: "purge",
};

export function normalizeAdminUserDeleteMode(raw: string | null | undefined): AdminUserDeleteMode | null {
  const key = String(raw ?? "").trim().toLowerCase();
  return MODE_ALIASES[key] ?? null;
}

export function moderationActionForDeleteMode(mode: AdminUserDeleteMode): ModerationAction {
  return mode === "purge" ? "purge" : "soft_delete";
}

export const WITHDRAWN_MEMBER_NICKNAME = "탈퇴회원";

/** 일반 삭제(탈퇴) — profiles 유지·개인정보 익명화. auth.users 는 유지(재가입은 purge 필요). */
export function buildWithdrawProfilePatch(nowIso: string): Record<string, unknown> {
  return {
    status: "deleted",
    deleted_at: nowIso,
    deletion_requested_at: nowIso,
    nickname: WITHDRAWN_MEMBER_NICKNAME,
    display_name: WITHDRAWN_MEMBER_NICKNAME,
    email: null,
    auth_login_email: null,
    phone: null,
    phone_number: null,
    phone_country_code: null,
    phone_verified: false,
    phone_verified_at: null,
    phone_verification_status: "unverified",
    avatar_url: null,
    active_session_id: null,
    username: null,
    username_confirmed: false,
    dibay_id: null,
    dibay_id_locked: false,
    onboarding_status: "pending",
    onboarding_completed_at: null,
    terms_accepted_at: null,
    terms_version: null,
    privacy_accepted_at: null,
    privacy_version: null,
    member_status: null,
    provider_user_id: null,
    updated_at: nowIso,
  };
}

export type AuthUserPurgeBlockerResult = {
  ok: boolean;
  blockers: string[];
};

export async function fetchAuthUserPurgeBlockers(
  sb: SupabaseClient,
  userId: string
): Promise<AuthUserPurgeBlockerResult> {
  const uid = String(userId ?? "").trim();
  if (!uid) return { ok: false, blockers: ["invalid_user_id"] };

  const { data, error } = await sb.rpc("admin_can_purge_auth_user", { p_user_id: uid });
  if (error) {
    if (error.message?.includes("admin_can_purge_auth_user") && error.message.includes("does not exist")) {
      return fetchAuthUserPurgeBlockersFallback(sb, uid);
    }
    // 원문은 로그로만 — 막힌 이유 목록은 화면에 그대로 나간다 (재감사 v2 §4-9)
    return { ok: false, blockers: [internalErrorCode("purge_blocker_check_failed", "[admin-user-deletion] blockers", error)] };
  }

  const payload = data as { ok?: boolean; blockers?: unknown } | null;
  const blockers = Array.isArray(payload?.blockers)
    ? payload!.blockers.map((b) => String(b)).filter(Boolean)
    : [];
  return { ok: payload?.ok === true, blockers };
}

async function fetchAuthUserPurgeBlockersFallback(
  sb: SupabaseClient,
  userId: string
): Promise<AuthUserPurgeBlockerResult> {
  const blockers: string[] = [];
  const checks: Array<{ table: string; column: string; label: string }> = [
    { table: "group_rooms", column: "created_by", label: "group_rooms.created_by" },
    { table: "group_messages", column: "sender_id", label: "group_messages.sender_id" },
    { table: "group_audit_log", column: "actor_id", label: "group_audit_log.actor_id" },
    { table: "stores", column: "owner_user_id", label: "stores.owner_user_id" },
  ];
  for (const check of checks) {
    const { count, error } = await sb
      .from(check.table)
      .select("id", { count: "exact", head: true })
      .eq(check.column, userId);
    if (error) continue;
    if ((count ?? 0) > 0) blockers.push(check.label);
  }
  return { ok: blockers.length === 0, blockers };
}

/** 시스템 계정(커뮤니티 가져오기 글 작성자) — DB 가 삭제를 막는다(ON DELETE RESTRICT) */
export const PURGE_BLOCKER_SYSTEM_ACCOUNT = "community_import_principal";

/**
 * 영구 삭제 직전 준비 — 기기 행이 지워질 때 캠페인 발송 기록이 고유키에서 겹치지 않게 겹칠 행만 지운다.
 * 운영 DB 에 함수가 아직 없으면(마이그레이션 적용 전) 건너뛴다 — 지금과 같은 동작.
 * 설계 docs/audit/admin-user-purge-failures-2026-11-27/design.md D2·C1
 */
export async function prepareAuthUserPurge(
  sb: SupabaseClient,
  userId: string
): Promise<{ ok: true; deliveriesDeleted: number | null } | { ok: false; error: string }> {
  const uid = String(userId ?? "").trim();
  if (!uid) return { ok: false, error: "invalid_user_id" };
  const { data, error } = await sb.rpc("admin_prepare_auth_user_purge", { p_user_id: uid });
  if (error) {
    const message = error.message ?? "";
    if (message.includes("admin_prepare_auth_user_purge") && (message.includes("does not exist") || message.includes("Could not find"))) {
      return { ok: true, deliveriesDeleted: null };
    }
    return { ok: false, error: message || "purge_prepare_failed" };
  }
  const payload = data as { ok?: boolean; deliveries_deleted?: unknown; error?: unknown } | null;
  if (payload?.ok !== true) return { ok: false, error: String(payload?.error ?? "purge_prepare_failed") };
  const n = Number(payload.deliveries_deleted);
  return { ok: true, deliveriesDeleted: Number.isFinite(n) ? n : 0 };
}

function isAuthUserNotFoundError(message: string): boolean {
  const normalized = String(message ?? "").trim().toLowerCase();
  return (
    normalized.includes("user not found") ||
    normalized.includes("not found") ||
    normalized.includes("users_not_found")
  );
}

export async function purgeAuthUserById(
  sb: SupabaseClient,
  userId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const uid = String(userId ?? "").trim();
  if (!uid) return { ok: false, error: "invalid_user_id" };

  /** 지우기 전에 — 삭제 뒤에는 이 회원 글 id 를 찾을 수 없다 (DB 트리거가 노출 글을 숨긴다) */
  const tradePostIds = await loadMemberVisibleTradePostIds(sb, uid);

  const { error } = await sb.auth.admin.deleteUser(uid);
  if (!error) {
    expireMemberTradePostSharedCaches(uid, tradePostIds);
    return { ok: true };
  }

  const message = error.message || "auth_user_delete_failed";
  if (!isAuthUserNotFoundError(message)) {
    return { ok: false, error: internalErrorCode("auth_user_delete_failed", "[admin-user-deletion] auth delete", error) };
  }

  /** auth.users 는 없고 profiles 만 남은 orphan — profiles 행 제거로 purge 완료 처리 */
  const { error: profileDeleteError } = await sb.from("profiles").delete().eq("id", uid);
  if (profileDeleteError) {
    return { ok: false, error: internalErrorCode("profile_delete_failed", "[admin-user-deletion] orphan profile delete", profileDeleteError) };
  }
  expireMemberTradePostSharedCaches(uid, tradePostIds);
  return { ok: true };
}

/**
 * 탈퇴·영구 삭제 회원의 노출 중 거래 글 id — 트리거(`trade_posts_hide_on_member_withdraw`)가 숨길 글과 같은 조건.
 * 트리거는 DB 안에서 숨기므로 앱 글 상세 공유 캐시(60초)는 모른다 → 바꾸기 **전에** 읽어 두고 성공 뒤 지운다.
 * 읽기 실패는 탈퇴를 막지 않는다(60초 자연 만료가 안전망).
 */
export async function loadMemberVisibleTradePostIds(sb: SupabaseClient, userId: string): Promise<string[]> {
  const uid = String(userId ?? "").trim();
  if (!uid) return [];
  try {
    const { data, error } = await sb
      .from("posts")
      .select("id")
      .eq("user_id", uid)
      .is("community_topic_id", null)
      .eq("moderation_state", "visible");
    if (error) {
      console.warn("[admin-user-deletion] visible trade post ids read failed", { code: error.code });
      return [];
    }
    return ((data ?? []) as { id?: unknown }[]).map((r) => String(r.id ?? "")).filter(Boolean);
  } catch {
    return [];
  }
}

/** 탈퇴·영구 삭제 성공 뒤 — 자동 숨김된 글 상세·판매자 공개 정보 공유 캐시를 지워 앱에 바로 반영 (관리자 숨김과 같은 경로) */
export function expireMemberTradePostSharedCaches(userId: string, tradePostIds: string[]): void {
  if (tradePostIds.length > 0) invalidateTradePostDetailSharedCache(tradePostIds);
  invalidateTradeSellerPublicSharedCache([userId]);
}

/** 레거시 삭제 API(100년 ban)로 막힌 auth.users — 탈퇴 처리 시 ban 해제 */
export async function clearLegacyAuthBanForWithdraw(
  sb: SupabaseClient,
  userId: string
): Promise<void> {
  try {
    await sb.auth.admin.updateUserById(userId, { ban_duration: "none" } as never);
  } catch {
    /* best-effort */
  }
}
