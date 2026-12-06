import type { SupabaseClient } from "@supabase/supabase-js";
import type { NotificationDomain } from "@/lib/notifications/notification-domains";
import { invalidateNotificationUnreadCountCache } from "@/lib/notifications/notification-unread-count-cache";
import {
  applyOwnerCommerceNotificationInvalidate,
  resolveOwnerCommerceNotificationStoreId,
} from "@/lib/delivery/owner/apply-owner-commerce-notification-invalidate";
import { bumpNotificationTargetFromInboxRow } from "@/lib/notifications/notification-target-from-inbox-row";
import { getBlockedRelation } from "@/lib/community-messenger/social-relations";
import { isNotificationSuppressedForActor } from "@/lib/social/user-block-ssot";
import { createAndDispatchNotificationEvent } from "@/lib/notifications/pipeline/notification-event-dispatcher";
import { dispatchNotificationEvent } from "@/lib/notifications/pipeline/notification-event-dispatcher";
import { evaluateNotificationDeliverySafety } from "@/lib/push/dispatch/notification-delivery-safety-gate";
import type { PushTarget } from "@/lib/push/dispatch/push-payload-types";
import type { PreloadedNotificationPreferences } from "@/lib/notifications/web-push-user-settings-gate";
import {
  claimCommercePushHandoffEventById,
  markCommercePushHandoffPending,
  processClaimedCommercePushHandoff,
} from "@/lib/notifications/commerce-notification-push-handoff";
import { keepAliveAfterResponse } from "@/lib/push/keep-alive-after-response";
import { categoryForEventType } from "@/lib/notifications/core/notification-policy";
import type { NotificationEventType } from "@/lib/notifications/core/notification-event-types";

function afterOwnerCommerceNotificationInserted(
  userId: string,
  meta: Record<string, unknown> | null | undefined
): void {
  const uid = userId.trim();
  const storeId = resolveOwnerCommerceNotificationStoreId(meta);
  invalidateNotificationUnreadCountCache(uid, storeId);
  applyOwnerCommerceNotificationInvalidate({
    ownerUserId: uid,
    storeId,
    meta,
    route: "append-user-notification",
    reason: "owner_commerce_notification",
  });
}

export type AppNotificationType =
  | "chat"
  | "status"
  | "review"
  | "report"
  | "system"
  | "commerce";

function toNotificationEventType(row: {
  notification_type: AppNotificationType;
  push_kind?: "chat" | "trade" | "delivery" | "community" | "notice" | "marketing" | "system" | null;
  meta?: Record<string, unknown> | null;
}): NotificationEventType {
  const pushKind = String(row.push_kind ?? "").trim();
  const metaKind = String(row.meta?.kind ?? "").trim();
  if (pushKind === "marketing") return "admin_marketing_banner";
  if (pushKind === "notice" || pushKind === "system") return "admin_notice";
  if (pushKind === "delivery") return "order_status";
  if (pushKind === "trade") return "trade_status";
  if (pushKind === "community") return "community_activity";
  if (metaKind === "trade_offer" || metaKind === "trade_reserved" || metaKind === "trade_completed") {
    return "trade_status";
  }
  if (metaKind === "group_chat" || metaKind === "community_group_invite") return "group_message";
  if (metaKind === "trade_chat") return "trade_message";
  if (metaKind === "community_chat") return "chat_message";
  if (row.notification_type === "chat") return "chat_message";
  if (row.notification_type === "commerce") return "order_status";
  if (row.notification_type === "status" || row.notification_type === "review" || row.notification_type === "report") {
    return "community_activity";
  }
  return "admin_notice";
}

function buildLegacyNotificationEventDedupeKey(row: {
  user_id: string;
  notification_type: AppNotificationType;
  dedupe_key?: string | null;
  ref_id?: string | null;
  link_url?: string | null;
  title: string;
  body?: string | null;
}): string {
  const explicit = typeof row.dedupe_key === "string" ? row.dedupe_key.trim() : "";
  if (explicit) return explicit;
  const refId = typeof row.ref_id === "string" ? row.ref_id.trim() : "";
  if (refId) return `legacy:${row.user_id}:${row.notification_type}:${refId}`;
  const link = typeof row.link_url === "string" ? row.link_url.trim() : "";
  const t = row.title.trim();
  const b = String(row.body ?? "").trim();
  return `legacy:${row.user_id}:${row.notification_type}:${link}:${t}:${b}`.slice(0, 200);
}

function extractActorUserIdFromNotificationRow(row: {
  sender_id?: string | null;
  meta?: Record<string, unknown> | null;
}): string | null {
  const sender = typeof row.sender_id === "string" ? row.sender_id.trim() : "";
  if (sender) return sender;
  const meta = row.meta;
  if (!meta || typeof meta !== "object") return null;
  for (const key of ["sender_id", "commenter_id", "liker_id", "actor_id"] as const) {
    const v = meta[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

async function shouldSuppressNotificationForBlock(
  recipientUserId: string,
  actorUserId: string | null
): Promise<boolean> {
  const recipient = recipientUserId.trim();
  const actor = actorUserId?.trim() ?? "";
  if (!recipient || !actor || recipient === actor) return false;
  const relation = await getBlockedRelation(recipient, actor);
  return isNotificationSuppressedForActor(relation);
}

/**
 * 인앱 알림 1건 저장 (서비스 롤 클라이언트 권장).
 * 테이블/컬럼/체크 제약 불일치 시 로그만 남기고 무시 — 본 비즈니스 플로우는 계속.
 */
export async function appendUserNotification(
  sb: SupabaseClient,
  row: {
    user_id: string;
    notification_type: AppNotificationType;
    title: string;
    body?: string | null;
    link_url?: string | null;
    meta?: Record<string, unknown> | null;
    /** v1 도메인 — trade_chat / community_chat / order / store */
    domain?: NotificationDomain | null;
    ref_id?: string | null;
    /** 인박스·푸시 라우팅 (컬럼 없으면 meta.push_kind 로만 전달) */
    push_kind?: "chat" | "trade" | "delivery" | "community" | "notice" | "marketing" | "system" | null;
    image_url?: string | null;
    sender_id?: string | null;
    /** 동일 수신자·키 알림 중복 삽입 방지 — 마이그레이션 미적용 시 재시도에서 생략 */
    dedupe_key?: string | null;
    /** store_order_events.id — 알림·원장 1:1 (마이그레이션 미적용 시 재시도에서 생략) */
    store_order_event_id?: string | null;
    /**
     * Message-domain identity (e.g. `groupRoomIdentity(roomId)`) — required by the DB for
     * message types such as `group_message`. Omitted → unchanged legacy behavior.
     */
    room_identity?: { roomId: string; chatDomain: string; domainIdentityKey: string } | null;
    /**
     * true = 알림함(벨)에만 저장 — 푸시·소리 없음(`item_policy`). 알림 항목 계약이 「푸시 X」인 경우만.
     * 생략 = 지금과 같음(다른 호출처 영향 없음).
     */
    bell_only?: boolean;
    /**
     * 호출처가 이 요청 안에서 방금(기억 없이) 「받는 사람 ↔ 이 행위자」 두 방향 차단 없음을 확인했을 때만
     * 그 행위자 id 를 넣는다 → 같은 두 사람 차단 조회를 다시 하지 않는다 (라운지 호출 줄이기 설계 2026-12-06 ④).
     * 행에서 찾은 행위자와 다르면 무시하고 지금처럼 조회한다. 푸시 직전 안전 확인은 그대로다.
     * 생략 = 지금과 같음(다른 호출처 영향 없음).
     */
    block_checked_actor_id?: string | null;
    /**
     * 2026-12-06 4번 — 호출처가 받는 사람의 알림 설정·푸시 대상을 방금 한 번에 읽었을 때만 넣는다
     * (`loadNotificationRecipientPushFacts`, 라운지 공감·댓글). 있으면 저장만 한 뒤(`deferPush`) 저장 결과 행·
     * 지금 실행한 안전 확인·이 값으로 발송한다(기존 `preloadedChatFacts` 갈래 — 부재중 통화·통화 푸시는 버림).
     * 생략 = 지금과 같음(다른 호출처 영향 없음). 상거래 알림에는 쓰지 않는다(무시).
     */
    preloaded_push_facts?: { preferences: PreloadedNotificationPreferences; targets: PushTarget[] } | null;
  }
): Promise<boolean> {
  const uid = row.user_id.trim();
  if (!uid) return false;

  const actorId = extractActorUserIdFromNotificationRow(row);
  const checkedActor = typeof row.block_checked_actor_id === "string" ? row.block_checked_actor_id.trim() : "";
  const blockAlreadyChecked = Boolean(checkedActor && actorId && checkedActor === actorId);
  if (!blockAlreadyChecked && (await shouldSuppressNotificationForBlock(uid, actorId))) {
    return false;
  }

  const metaMerged =
    row.meta && typeof row.meta === "object"
      ? {
          ...row.meta,
          ...(row.push_kind ? { push_kind: row.push_kind } : {}),
        }
      : row.push_kind
        ? { push_kind: row.push_kind }
        : row.meta ?? null;

  // P0 SSOT: legacy caller라도 notification_events 단일 경로로 수렴.
  const eventType = toNotificationEventType(row);
  const category = categoryForEventType(eventType);
  const dedupeKey = buildLegacyNotificationEventDedupeKey(row);
  // SR-1 P2: commerce intent is durable accept; push handoff is recoverable via cron.
  const commerceDurablePush =
    row.notification_type === "commerce" ||
    row.push_kind === "delivery" ||
    eventType === "order_status" ||
    eventType === "delivery_status";
  const preloadedPush = !commerceDurablePush ? (row.preloaded_push_facts ?? null) : null;
  try {
    const created = await createAndDispatchNotificationEvent(
      sb,
      {
        userId: uid,
        type: eventType,
        category,
        title: row.title,
        body: row.body ?? "",
        dedupeKey,
        actorUserId: actorId,
        displayPayload: {
          routeUrl: row.link_url ?? null,
          imageUrl: row.image_url ?? null,
          legacyNotificationType: row.notification_type,
          legacyPushKind: row.push_kind ?? null,
          legacyMeta: row.meta ?? null,
          legacyRefId: row.ref_id ?? null,
          legacyDomain: row.domain ?? null,
        },
        unread: true,
        appState: "background",
        ...(row.bell_only ? { pushSuppressedReason: "item_policy" as const, soundSuppressedReason: "item_policy" as const } : {}),
        ...(row.room_identity
          ? {
              roomId: row.room_identity.roomId,
              chatDomain: row.room_identity.chatDomain,
              domainIdentityKey: row.room_identity.domainIdentityKey,
            }
          : {}),
      },
      commerceDurablePush || preloadedPush ? { deferPush: true } : undefined
    );
    if (preloadedPush && created.ok && "row" in created && created.row) {
      // 저장이 돌려준 행 = 발송 함수가 다시 읽던 같은 행(notification_events 에 INSERT 뒤 바꾸는 트리거 없음, 12-06 운영 확인).
      // 안전 확인(만료·차단 등)은 저장 뒤 지금처럼 실행한다.
      const safety = await evaluateNotificationDeliverySafety(sb, created.row);
      await dispatchNotificationEvent(sb, created.row, {
        appState: "background",
        preloadedChatFacts: {
          eventRow: created.row,
          safety,
          preferences: preloadedPush.preferences,
          targets: preloadedPush.targets,
        },
      });
    }
    if (created.ok || created.duplicate) {
      if (created.ok && commerceDurablePush && "row" in created && created.row?.id) {
        const marked = await markCommercePushHandoffPending(sb, created.row.id).catch(() => false);
        // Schema/RPC not applied yet: keep inbox durable, fall back to inline push (pre-P2).
        if (!marked) {
          await dispatchNotificationEvent(sb, created.row, { appState: "background" }).catch(
            () => {}
          );
        } else {
          // B-01: 2분 크론만 기다리지 않고 저장 직후 1회 즉시 발송. 실패·중단 시 크론이 복구한다.
          const eventId = created.row.id;
          keepAliveAfterResponse(
            claimCommercePushHandoffEventById(sb, eventId)
              .then((claimed) => (claimed ? processClaimedCommercePushHandoff(sb, claimed) : null))
              .catch(() => {})
          );
        }
      }
      // notification_events 전환 중에도 기존 허브/캐시 경로가 깨지지 않도록 최소 side-effect 유지.
      afterOwnerCommerceNotificationInserted(uid, metaMerged ?? undefined);
      void bumpNotificationTargetFromInboxRow(sb, {
        user_id: uid,
        notification_type: row.notification_type,
        ref_id: row.ref_id ?? null,
        meta: metaMerged,
      }).catch(() => {});
      return true;
    }
  } catch (error) {
    console.error("[appendUserNotification] notification_events failed", {
      userId: uid,
      eventType,
      reason: error instanceof Error ? error.message : "unknown_error",
    });
  }
  return false;
}
