/**
 * notification_targets — badge SSOT write/read helpers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  BadgeTargetSurface,
  NotificationTargetScope,
  NotificationTargetType,
} from "@/lib/notifications/badge-target-policy";
import { invalidateNotificationUnreadCountCache } from "@/lib/notifications/notification-unread-count-cache";
import { invalidateUserChatUnreadCache } from "@/lib/chat/user-chat-unread-parts";
import { invalidateCommunityMessengerUnreadTotalCache } from "@/lib/community-messenger/community-messenger-unread-total";
import { invalidateOwnerHubBadgeCache } from "@/lib/chats/owner-hub-badge-cache";
import { getBlockedRelation } from "@/lib/community-messenger/social-relations";
import { isNotificationSuppressedForActor } from "@/lib/social/user-block-ssot";

export const UPSERT_NOTIFICATION_TARGET_RPC = "upsert_notification_target_unread";
export const CLEAR_NOTIFICATION_TARGET_RPC = "clear_notification_target";
export const COUNT_NOTIFICATION_TARGETS_RPC = "count_notification_targets";
export const COUNT_NOTIFICATION_TARGETS_HUB_BUNDLE_RPC = "count_notification_targets_hub_bundle";
export const BACKFILL_NOTIFICATION_TARGETS_RPC = "backfill_notification_targets";

export type NotificationTargetHubBundle = {
  bottom_nav_chat: number;
  bottom_nav_community: number;
  bottom_nav_delivery: number;
  fab_owner_orders: number;
  fab_owner_store: number;
  fab_owner_order_chat: number;
  owner_commerce_inbox: number;
};

const EMPTY_HUB_BUNDLE: NotificationTargetHubBundle = {
  bottom_nav_chat: 0,
  bottom_nav_community: 0,
  bottom_nav_delivery: 0,
  fab_owner_orders: 0,
  fab_owner_store: 0,
  fab_owner_order_chat: 0,
  owner_commerce_inbox: 0,
};

function isTargetRpcMissing(err: { message?: string } | null): boolean {
  return /notification_target|schema cache|function|does not exist/i.test(String(err?.message ?? ""));
}

export function invalidateBadgeTargetCaches(
  userId: string,
  storeId?: string | null,
  opts?: { lazySnapshot?: boolean; source?: "messenger" }
): void {
  const uid = userId.trim();
  if (!uid) return;
  invalidateNotificationUnreadCountCache(uid, storeId ?? null);
  invalidateUserChatUnreadCache(uid);
  invalidateCommunityMessengerUnreadTotalCache(uid);
  const hubOpts = {
    ...(opts?.lazySnapshot === true ? { lazySnapshot: true } : {}),
    ...(opts?.source === "messenger" ? { source: "messenger" as const } : {}),
  };
  invalidateOwnerHubBadgeCache(uid, Object.keys(hubOpts).length > 0 ? hubOpts : undefined);
}

export const UPSERT_NOTIFICATION_TARGET_MANY_RPC = "upsert_notification_target_unread_many";

/**
 * 2026-11-21 보내기 2단계 — 채팅방 대상 「안 읽음」 표시를 받는 사람 전원 DB 1번으로.
 * DB 함수가 기존 `upsert_notification_target_unread`(같은 인자)를 사람마다 그대로 부른다.
 * 처음 안 읽음이 된 사람만 기존처럼 캐시 무효화(사본은 「바뀜 표시」 — 보내기 경로 전용).
 * 반환: null = 함수 없음·오류(호출부가 기존 사람별 경로) · failed = 그 사람들만 호출부가 기존처럼 다시.
 */
export async function bumpChatRoomTargetsForRecipientsBatch(
  sb: SupabaseClient<any>,
  opts: { userIds: string[]; roomId: string }
): Promise<{ failed: string[] } | null> {
  const roomId = opts.roomId.trim();
  const ids = [...new Set(opts.userIds.map((id) => id.trim()).filter(Boolean))];
  if (!roomId || ids.length === 0) return { failed: [] };
  try {
    const { data, error } = await sb.rpc(UPSERT_NOTIFICATION_TARGET_MANY_RPC, {
      p_user_ids: ids,
      p_target_type: "chat_room",
      p_target_id: roomId,
      p_scope: "consumer",
      p_store_id: null,
      p_meta: null,
      p_room_id: roomId,
    });
    if (error) return null;
    const p = data && typeof data === "object" ? (data as { ok?: unknown; changed?: unknown; failed?: unknown }) : null;
    if (!p || p.ok !== true) return null;
    const changed = Array.isArray(p.changed) ? p.changed.map((x) => String(x)) : [];
    const failed = Array.isArray(p.failed) ? p.failed.map((x) => String(x)) : [];
    /**
     * 3c-1 (2026-12-01 · `message-send-stage3c-duplicate-reads-design-2026-12-01.md`): 이 함수는 메신저 방 보내기에서만 쓴다
     * (`notification-target-messenger-bridge` 의 거래·배달이 아닌 분기). 메신저 보내기는 거래 표를 쓰지 않으므로
     * 거래 채팅 목록 사본을 다시 만들지 않는다 — `invalidateOwnerHubBadgeCache` `source:"messenger"` 계약(D2 2-d-2).
     */
    for (const uid of changed) invalidateBadgeTargetCaches(uid, null, { lazySnapshot: true, source: "messenger" });
    return { failed };
  } catch {
    return null;
  }
}

export async function bumpNotificationTarget(
  sb: SupabaseClient<any>,
  opts: {
    userId: string;
    targetType: NotificationTargetType;
    targetId: string;
    scope?: NotificationTargetScope;
    storeId?: string | null;
    meta?: Record<string, unknown> | null;
    /** 차단 관계면 badge bump 생략 */
    actorUserId?: string | null;
    /**
     * Canonical CM room id for Domain snapshot (RPC loads rooms.* authority).
     * Required for trade/buyer_order; chat_room/owner_order_chat may omit (target_id = room).
     * DO NOT pass invented domains — RPC never trusts client domain strings.
     */
    roomId?: string | null;
    /**
     * 호출처가 이 요청 안에서 방금(기억 없이) 「받는 사람 ↔ 이 행위자」 두 방향 차단 없음을 확인했을 때만 행위자 id 를 넣는다
     * → 같은 두 사람 차단 조회를 다시 하지 않는다 (2026-12-06 4번 · 댓글 라우트). 행위자와 다르면 무시하고 지금처럼 조회.
     * 생략 = 지금과 같음(다른 호출처 영향 없음).
     */
    blockCheckedActorId?: string | null;
    /** Opt-in T5 spans (`x-samarket-t5-trace`). */
    _t5?: import("@/lib/community-messenger/monitoring/t5-send-stage-trace").T5SendTrace;
  }
): Promise<void> {
  const uid = opts.userId.trim();
  const tid = opts.targetId.trim();
  if (!uid || !tid) return;

  let addSpanT5:
    | ((
        trace: import("@/lib/community-messenger/monitoring/t5-send-stage-trace").T5SendTrace,
        name: string,
        startedAtWall: number
      ) => number)
    | null = null;
  if (opts._t5) {
    addSpanT5 = (await import("@/lib/community-messenger/monitoring/t5-send-stage-trace")).addSpanT5;
  }

  const actor = opts.actorUserId?.trim() ?? "";
  const blockAlreadyChecked = Boolean(actor && opts.blockCheckedActorId?.trim() === actor);
  if (actor && actor !== uid && !blockAlreadyChecked) {
    const blockT0 = performance.now();
    const relation = await getBlockedRelation(uid, actor);
    if (opts._t5 && addSpanT5) addSpanT5(opts._t5, "TB_write_actor_block_ms", blockT0);
    if (isNotificationSuppressedForActor(relation)) return;
  }

  const roomId = opts.roomId?.trim() || null;

  const rpcT0 = performance.now();
  const { data, error } = await sb.rpc(UPSERT_NOTIFICATION_TARGET_RPC, {
    p_user_id: uid,
    p_target_type: opts.targetType,
    p_target_id: tid,
    p_scope: opts.scope ?? "consumer",
    p_store_id: opts.storeId?.trim() || null,
    p_meta: opts.meta ?? null,
    p_room_id: roomId,
  });
  if (opts._t5 && addSpanT5) addSpanT5(opts._t5, "TB_write_upsert_rpc_ms", rpcT0);

  if (error && !isTargetRpcMissing(error)) {
    console.warn("[bumpNotificationTarget]", error.message);
    return;
  }
  if (!error) {
    // Idempotent RPC: `false` = no-op (already unread, nothing changed) → skip cache
    // invalidation + downstream recount. Legacy `void` RPC returns null → treat as changed.
    if (data === false) return;
    invalidateBadgeTargetCaches(uid, opts.storeId);
  }
}

export async function clearNotificationTarget(
  sb: SupabaseClient<any>,
  opts: {
    userId: string;
    targetType: NotificationTargetType;
    targetId: string;
    storeId?: string | null;
  }
): Promise<void> {
  const uid = opts.userId.trim();
  const tid = opts.targetId.trim();
  if (!uid || !tid) return;

  const { error } = await sb.rpc(CLEAR_NOTIFICATION_TARGET_RPC, {
    p_user_id: uid,
    p_target_type: opts.targetType,
    p_target_id: tid,
  });

  if (error && !isTargetRpcMissing(error)) {
    console.warn("[clearNotificationTarget]", error.message);
    return;
  }
  if (!error) {
    invalidateBadgeTargetCaches(uid, opts.storeId);
  }
}

export async function countNotificationTargets(
  sb: SupabaseClient<any>,
  userId: string,
  surface: BadgeTargetSurface,
  storeId?: string | null
): Promise<number> {
  const uid = userId.trim();
  if (!uid) return 0;

  const { data, error } = await sb.rpc(COUNT_NOTIFICATION_TARGETS_RPC, {
    p_user_id: uid,
    p_surface: surface,
    p_store_id: storeId?.trim() || null,
  });

  if (!error) {
    return Math.max(0, Math.floor(Number(data) || 0));
  }
  if (!isTargetRpcMissing(error)) {
    throw error;
  }
  return 0;
}

export async function countNotificationTargetsHubBundle(
  sb: SupabaseClient<any>,
  userId: string,
  storeId?: string | null
): Promise<NotificationTargetHubBundle> {
  const uid = userId.trim();
  if (!uid) return { ...EMPTY_HUB_BUNDLE };

  const { data, error } = await sb.rpc(COUNT_NOTIFICATION_TARGETS_HUB_BUNDLE_RPC, {
    p_user_id: uid,
    p_store_id: storeId?.trim() || null,
  });

  if (error) {
    if (!isTargetRpcMissing(error)) {
      console.warn("[countNotificationTargetsHubBundle]", error.message);
    }
    return { ...EMPTY_HUB_BUNDLE };
  }

  const d = (data ?? {}) as Record<string, unknown>;
  return {
    bottom_nav_chat: Math.max(0, Math.floor(Number(d.bottom_nav_chat) || 0)),
    bottom_nav_community: Math.max(0, Math.floor(Number(d.bottom_nav_community) || 0)),
    bottom_nav_delivery: Math.max(0, Math.floor(Number(d.bottom_nav_delivery) || 0)),
    fab_owner_orders: Math.max(0, Math.floor(Number(d.fab_owner_orders) || 0)),
    fab_owner_store: Math.max(0, Math.floor(Number(d.fab_owner_store) || 0)),
    fab_owner_order_chat: Math.max(0, Math.floor(Number(d.fab_owner_order_chat) || 0)),
    owner_commerce_inbox: Math.max(0, Math.floor(Number(d.owner_commerce_inbox) || 0)),
  };
}

export async function backfillNotificationTargets(
  sb: SupabaseClient<any>,
  userId?: string | null
): Promise<number> {
  const { data, error } = await sb.rpc(BACKFILL_NOTIFICATION_TARGETS_RPC, {
    p_user_id: userId?.trim() || null,
  });
  if (error && !isTargetRpcMissing(error)) {
    console.warn("[backfillNotificationTargets]", error.message);
    return 0;
  }
  return Math.max(0, Math.floor(Number(data) || 0));
}

/** CM participant unread bump — chat_room vs owner_order_chat (+ Domain snapshot via roomId). */
export async function bumpChatRoomTargetFromMessengerParticipant(
  sb: SupabaseClient<any>,
  opts: {
    userId: string;
    roomId: string;
    isOwnerOrderChat?: boolean;
    storeId?: string | null;
    _t5?: import("@/lib/community-messenger/monitoring/t5-send-stage-trace").T5SendTrace;
  }
): Promise<void> {
  const roomId = opts.roomId.trim();
  await bumpNotificationTarget(sb, {
    userId: opts.userId,
    targetType: opts.isOwnerOrderChat ? "owner_order_chat" : "chat_room",
    targetId: roomId,
    scope: opts.isOwnerOrderChat ? "owner_store" : "consumer",
    storeId: opts.storeId,
    roomId,
    _t5: opts._t5,
  });
}

export async function clearChatRoomTargetFromMessengerRead(
  sb: SupabaseClient<any>,
  opts: {
    userId: string;
    roomId: string;
    isOwnerOrderChat?: boolean;
    storeId?: string | null;
  }
): Promise<void> {
  await clearNotificationTarget(sb, {
    userId: opts.userId,
    targetType: opts.isOwnerOrderChat ? "owner_order_chat" : "chat_room",
    targetId: opts.roomId,
    storeId: opts.storeId,
  });
}
