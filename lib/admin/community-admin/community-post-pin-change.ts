/**
 * 이미 있는 글의 상단 고정 범위·마감 변경 / 새로 고정 / 해제 — 공지 편집기(`notices/[postId]` PATCH `pin`)와
 * 게시글 상세 「고정 수정」(`engine/posts/[postId]/pin` PATCH)이 **같은 함수**를 쓴다
 * (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C8 · §5-3 S3 「상세에서 고정 범위·마감 수정」 · 3단계 재감사 5·13).
 *
 * - `precheckCommunityPinChange`: 저장 **전** 검증(범위·마감·활성·주제·한도). 공지 PATCH 는 본문 저장 전에 불러
 *   실패면 아무것도 저장하지 않는다(반만 저장 방지). 한도는 고정 DB 함수와 같은 조건으로 센다.
 * - `applyCommunityPinChange`: 화면이 읽은 글 버전(updated_at)일 때만 바꾼다.
 *   고정 = DB 함수 `admin_set_community_post_pin_checked`(잠금 + 버전 확인 + 한도 + 버전 전진, 한 트랜잭션).
 *   함수가 아직 없으면(마이그레이션 적용 전) 버전을 다시 읽어 확인한 뒤 기존 `admin_set_community_post_pin` 으로 폴백.
 *   해제 = 조건부 UPDATE(`updated_at` = 읽은 값) + 버전 전진. 0행이면 `stale`.
 * - 순서(pin_rank)는 같은 범위에서 바꾸면 그대로 둔다.
 * 서버 전용.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { isMissingRpcError } from "@/lib/admin/community-admin/community-admin-read-server";
import { sameUpdatedAtInstant } from "@/lib/admin/community-admin/community-post-admin-patch";
import {
  COMMUNITY_POST_PIN_CLEAR_PATCH,
  parseCommunityPinScope,
  setCommunityPostPin,
  type CommunityPinScope,
} from "@/lib/admin/community-admin/community-post-pin";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export type CommunityPinChange = { scope: CommunityPinScope; until: string | null } | null;

/** 고정 한도 — DB 함수 `admin_set_community_post_pin` 과 같은 값 (피드 3 · 주제 2) */
export const COMMUNITY_PIN_LIMIT: Record<CommunityPinScope, number> = { feed: 3, topic: 2 };

const PIN_STATE_SELECT = "id, status, topic_id, pinned_at, pinned_until, pin_scope, pin_rank, pin_reason, updated_at";

export type CommunityPinState = {
  status?: string | null;
  topic_id?: string | null;
  pinned_at?: string | null;
  pinned_until?: string | null;
  pin_scope?: string | null;
  pin_rank?: number | null;
  pin_reason?: string | null;
  updated_at?: string | null;
};

/** body.pin → 변경 요청. `undefined` = 고정 안 바꿈 */
export function parseCommunityPinChange(
  raw: unknown,
  present: boolean
): { ok: true; pin: CommunityPinChange | undefined } | { ok: false; error: string } {
  if (!present) return { ok: true, pin: undefined };
  if (raw === null) return { ok: true, pin: null };
  if (!raw || typeof raw !== "object") return { ok: false, error: "invalid_pin" };
  const pin = raw as Record<string, unknown>;
  const scope = parseCommunityPinScope(pin.scope);
  if (!scope) return { ok: false, error: "invalid_scope" };
  let until: string | null = null;
  if (typeof pin.until === "string" && pin.until.trim()) {
    const t = Date.parse(pin.until);
    if (Number.isNaN(t)) return { ok: false, error: "invalid_until" };
    until = new Date(t).toISOString();
  }
  return { ok: true, pin: { scope, until } };
}

function pinnedNow(c: CommunityPinState, nowMs: number): boolean {
  return Boolean(c.pinned_at) && (!c.pinned_until || Date.parse(String(c.pinned_until)) > nowMs);
}

/** 지금 고정 상태와 요청이 같은가 (범위·마감 모두 같음) */
export function isCommunityPinUnchanged(c: CommunityPinState, pin: CommunityPinChange, nowMs = Date.now()): boolean {
  if (pin === null) return !c.pinned_at;
  if (!pinnedNow(c, nowMs) || c.pin_scope !== pin.scope) return false;
  if (c.pinned_until == null || pin.until == null) return (c.pinned_until ?? null) === pin.until;
  return Date.parse(String(c.pinned_until)) === Date.parse(pin.until);
}

export type PinPrecheck =
  | { ok: true; unchanged: boolean }
  | { ok: false; status: number; error: string; limit?: number };

/**
 * 저장 전 검증 — `next` 는 같은 요청으로 바뀔 상태·주제(공지 PATCH 가 본문과 같이 바꾸는 값).
 * 한도 = DB 함수와 같은 조건(활성 · 같은 범위 · 만료 전 · 주제면 같은 주제 · 이 글 제외).
 */
export async function precheckCommunityPinChange(
  sb: SupabaseClient,
  input: {
    postId: string;
    cur: CommunityPinState;
    pin: CommunityPinChange;
    next?: { status?: string | null; topicId?: string | null };
  }
): Promise<PinPrecheck> {
  const nowMs = Date.now();
  if (isCommunityPinUnchanged(input.cur, input.pin, nowMs)) return { ok: true, unchanged: true };
  if (input.pin === null) return { ok: true, unchanged: false };
  const status = input.next?.status ?? input.cur.status ?? null;
  if (status !== "active") return { ok: false, status: 409, error: "not_active" };
  if (input.pin.until && Date.parse(input.pin.until) <= nowMs) return { ok: false, status: 400, error: "invalid_until" };
  const topicId = input.next?.topicId !== undefined ? input.next.topicId : input.cur.topic_id ?? null;
  if (input.pin.scope === "topic" && !topicId) return { ok: false, status: 400, error: "no_topic" };

  const nowIso = new Date(nowMs).toISOString();
  let q = sb
    .from("community_posts")
    .select("id", { count: "exact", head: true })
    .not("pinned_at", "is", null)
    .neq("id", input.postId)
    .eq("status", "active")
    .eq("pin_scope", input.pin.scope)
    .or(`pinned_until.is.null,pinned_until.gt."${nowIso}"`);
  if (input.pin.scope === "topic") q = q.eq("topic_id", String(topicId));
  const { count, error } = await q;
  if (error) return { ok: false, status: 500, error: "pin_check_failed" };
  const limit = COMMUNITY_PIN_LIMIT[input.pin.scope];
  if ((count ?? 0) >= limit) return { ok: false, status: 409, error: "pin_limit", limit };
  return { ok: true, unchanged: false };
}

export async function loadCommunityPinState(sb: SupabaseClient, postId: string): Promise<CommunityPinState | null> {
  const { data } = await sb.from("community_posts").select(PIN_STATE_SELECT).eq("id", postId).maybeSingle();
  return (data as CommunityPinState | null) ?? null;
}

export type PinApplyResult =
  | { ok: true; unchanged?: boolean; limit?: number; count?: number; updatedAt?: string | null }
  | { ok: false; status: number; error: string; limit?: number };

const PIN_ERROR_STATUS: Record<string, number> = {
  stale: 409,
  pin_limit: 409,
  not_active: 409,
  no_topic: 400,
  invalid_until: 400,
  invalid_scope: 400,
  not_found: 404,
};

/**
 * 고정 변경 — 화면(또는 같은 요청의 본문 저장)이 남긴 글 버전 `expectedUpdatedAt` 일 때만.
 * 감사 기록·캐시 무효화까지 한다.
 */
export async function applyCommunityPinChange(
  sb: SupabaseClient,
  req: Request | null,
  input: { actorId: string; postId: string; pin: CommunityPinChange; reason: string | null; expectedUpdatedAt: string }
): Promise<PinApplyResult> {
  const cur = await loadCommunityPinState(sb, input.postId);
  if (!cur) return { ok: false, status: 404, error: "not_found" };
  const auditBefore = {
    pinned_at: cur.pinned_at ?? null,
    pinned_until: cur.pinned_until ?? null,
    pin_scope: cur.pin_scope ?? null,
    pin_rank: cur.pin_rank ?? 0,
  };
  if (isCommunityPinUnchanged(cur, input.pin)) return { ok: true, unchanged: true, updatedAt: cur.updated_at ?? null };

  if (input.pin === null) {
    const { data, error } = await sb
      .from("community_posts")
      .update({ ...COMMUNITY_POST_PIN_CLEAR_PATCH, updated_at: new Date().toISOString() })
      .eq("id", input.postId)
      .eq("updated_at", input.expectedUpdatedAt)
      .select("id, updated_at")
      .maybeSingle();
    if (error) return { ok: false, status: 500, error: "unpin_failed" };
    if (!data) return { ok: false, status: 409, error: "stale" };
    invalidateCommunityFeedTopCandidatesCache();
    invalidateCommunityPostDetailSharedCache([input.postId]);
    await appendCommunityAdminAudit(sb, req, {
      actorId: input.actorId,
      targetType: "community_post",
      targetId: input.postId,
      action: "community_post.unpin",
      reason: input.reason,
      before: auditBefore,
      after: { ...COMMUNITY_POST_PIN_CLEAR_PATCH },
    });
    return { ok: true, updatedAt: (data as { updated_at?: string | null }).updated_at ?? null };
  }

  const rank = pinnedNow(cur, Date.now()) && cur.pin_scope === input.pin.scope ? Number(cur.pin_rank ?? 0) || 0 : 0;
  const pinReason = input.reason ?? String(cur.pin_reason ?? "");
  let limit = 0;
  let count = 0;
  let updatedAt: string | null = null;
  const { data: rpcData, error: rpcErr } = await sb.rpc("admin_set_community_post_pin_checked", {
    p_post_id: input.postId,
    p_actor_id: input.actorId,
    p_scope: input.pin.scope,
    p_until: input.pin.until,
    p_rank: rank,
    p_reason: pinReason,
    p_expected_updated_at: input.expectedUpdatedAt,
  });
  if (rpcErr && isMissingRpcError(rpcErr)) {
    // 마이그레이션 적용 전 폴백 — 버전을 다시 확인한 뒤 기존 고정 함수(잠금·한도 검사)
    if (!sameUpdatedAtInstant(cur.updated_at, input.expectedUpdatedAt)) return { ok: false, status: 409, error: "stale" };
    const r = await setCommunityPostPin(sb, {
      postId: input.postId,
      actorId: input.actorId,
      scope: input.pin.scope,
      until: input.pin.until,
      rank,
      reason: pinReason,
    });
    if (!r.ok) return { ok: false, status: r.httpStatus, error: r.error, ...(r.limit != null ? { limit: r.limit } : {}) };
    limit = r.limit;
    count = r.count;
    updatedAt = cur.updated_at ?? null;
  } else if (rpcErr) {
    return { ok: false, status: 500, error: "pin_failed" };
  } else {
    const r = (rpcData ?? {}) as Record<string, unknown>;
    if (r.ok !== true) {
      const code = String(r.error ?? "pin_failed");
      return { ok: false, status: PIN_ERROR_STATUS[code] ?? 400, error: code, ...(r.limit != null ? { limit: Number(r.limit) } : {}) };
    }
    limit = Number(r.limit ?? 0);
    count = Number(r.count ?? 0);
    updatedAt = typeof r.updated_at === "string" ? r.updated_at : null;
    invalidateCommunityFeedTopCandidatesCache();
    invalidateCommunityPostDetailSharedCache([input.postId]);
  }
  await appendCommunityAdminAudit(sb, req, {
    actorId: input.actorId,
    targetType: "community_post",
    targetId: input.postId,
    action: "community_post.pin",
    reason: input.reason,
    before: auditBefore,
    after: { scope: input.pin.scope, until: input.pin.until, rank, limit, count },
  });
  return { ok: true, limit, count, updatedAt };
}
