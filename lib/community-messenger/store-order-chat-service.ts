import type { SupabaseClient } from "@supabase/supabase-js";
import type { HubBadgeStoreOrderUnreadTiming } from "@/lib/chats/hub-badge-wave2-perf";
import {
  hubStoreOrderUnreadMemoryTtlMs,
  invalidateHubStoreOrderUnreadMemory,
  readHubStoreOrderUnreadMemory,
  writeHubStoreOrderUnreadMemory,
} from "@/lib/community-messenger/hub-store-order-unread-memory-cache";
import {
  hubStoreOrderRoomIdsMemoryTtlMs,
  readHubStoreOrderRoomIdsMemory,
  writeHubStoreOrderRoomIdsMemory,
} from "@/lib/community-messenger/hub-store-order-roomids-memory-cache";
import { devPerfNow } from "@/lib/dev/dev-api-perf-log";

export { invalidateHubStoreOrderUnreadMemory };
import { serializeCommunityMessengerRoomContextMeta } from "@/lib/community-messenger/room-context-meta";
import { listPreviewFromMessengerMessageRow } from "@/lib/community-messenger/home/patch-bootstrap-room-list-from-realtime-message";
import { resolveDeletedMessagePlaceholder } from "@/lib/community-messenger/message-actions/message-reply-policy";
import type { CommunityMessengerRoomContextMetaV1 } from "@/lib/community-messenger/types";
import {
  buildMessengerContextInputFromStoreOrderSnapshot,
  buildMessengerContextMetaFromStoreOrder,
} from "@/lib/community-messenger/store-order-messenger-context";
import {
  plannedColumnsForStoreOrderRoom,
  roomDomainInsertColumns,
} from "@/lib/chat-domain/domain-identity-legacy-map";
import type { OrderChatFlow } from "@/lib/shared-order-chat/chat-message-builder";
import type { SharedOrderStatus } from "@/lib/shared-orders/types";
import { storeOrderStatusToShared } from "@/lib/store-commerce/map-order-status";
import { isStoreOrderSummarySystemContent } from "@/lib/store-order-chat/collapse-duplicate-order-summaries";
import {
  formatStoreOrderSummaryForChatMessage,
  type ChatSummaryItemFields,
  type ChatSummaryOrderFields,
} from "@/lib/stores/format-store-order-chat-summary";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { DEFAULT_APP_LANGUAGE } from "@/lib/i18n/config";
import type { StoreOrderStatusActor } from "@/lib/stores/order-status-transitions";
import { storeOrderMessengerEventLine } from "@/lib/store-order-chat/store-order-ops-i18n";
import {
  adminChatMessageKey,
  chatMessageKeyWithPrep,
  normalizeStoreOrderCancelKind,
  storeOrderCancelKindFromEvent,
  type StoreOrderCancelKind,
} from "@/lib/stores/store-order-process-model";
import { buildStoreOrderSummaryTimelineSteps } from "@/lib/store-order-chat/store-order-summary-timeline";
import { buyerOrderStatusLabel } from "@/lib/stores/buyer-order-status-labels";
import {
  storeOrderChatParticipantsNeedingUpsert,
  storeOrderSummaryMessageNeedsUpdate,
  type StoreOrderChatExistingParticipant,
} from "@/lib/community-messenger/store-order-chat-ensure-diff";

function trimText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nowIso(): string {
  return new Date().toISOString();
}

function flowFromFulfillment(value: unknown): OrderChatFlow {
  return trimText(value).toLowerCase() === "local_delivery" ? "delivery" : "pickup";
}

function moneyLabel(value: unknown): string | undefined {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return `₱${n.toLocaleString("en-US")}`;
}

function isUniqueViolationError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

type StoreOrderMessengerOrderRow = {
  id?: unknown;
  order_no?: unknown;
  store_id?: unknown;
  buyer_user_id?: unknown;
  order_status?: unknown;
  fulfillment_type?: unknown;
  payment_amount?: unknown;
  total_amount?: unknown;
  discount_amount?: unknown;
  amount_before_gift?: unknown;
  gift_redemption_amount?: unknown;
  platform_funded_amount?: unknown;
  community_messenger_room_id?: unknown;
  stores?:
    | {
        store_name?: unknown;
        owner_user_id?: unknown;
        profile_image_url?: unknown;
        messenger_voice_messages_enabled?: unknown;
        messenger_voice_calls_enabled?: unknown;
        messenger_video_calls_enabled?: unknown;
      }
    | Array<{
        store_name?: unknown;
        owner_user_id?: unknown;
        profile_image_url?: unknown;
        messenger_voice_messages_enabled?: unknown;
        messenger_voice_calls_enabled?: unknown;
        messenger_video_calls_enabled?: unknown;
      }>
    | null;
};

export type StoreOrderMessengerEnsureResult =
  | {
      ok: true;
      roomId: string;
      buyerUserId: string;
      ownerUserId: string;
      storeId: string;
      orderStatus: SharedOrderStatus;
      orderFlow: OrderChatFlow;
      storeName: string;
      orderNo: string;
    }
  | { ok: false; error: string; status?: number };

function storeRowFromOrder(row: StoreOrderMessengerOrderRow) {
  return Array.isArray(row.stores) ? row.stores[0] : row.stores;
}

function contextMetaFromOrder(row: StoreOrderMessengerOrderRow): CommunityMessengerRoomContextMetaV1 {
  const store = storeRowFromOrder(row);
  /** 매장명 없으면 빈 값 — 화면이 매장 대체 키로 그림(한 언어 고정 「매장」 저장 금지) */
  const storeName = trimText(store?.store_name);
  const orderId = trimText(row.id);
  const orderNo = trimText(row.order_no);
  const fulfillmentType = trimText(row.fulfillment_type);
  const orderStatus = trimText(row.order_status);
  const payment = Math.max(0, Math.round(Number(row.payment_amount) || 0));
  const gift = Math.max(0, Math.round(Number(row.gift_redemption_amount) || 0));
  const platform = Math.max(0, Math.round(Number(row.platform_funded_amount) || 0));
  const paymentAmount = payment + gift + platform || Math.max(0, Math.round(Number(row.total_amount) || 0));
  const profileRaw = store?.profile_image_url;
  const thumbnailUrl =
    typeof profileRaw === "string" && profileRaw.trim() ? profileRaw.trim() : null;
  return buildMessengerContextMetaFromStoreOrder(
    buildMessengerContextInputFromStoreOrderSnapshot({
      orderId,
      storeName,
      orderNo,
      storeId: trimText(row.store_id),
      storeVoiceMessagesEnabled: store?.messenger_voice_messages_enabled !== false,
      storeVoiceCallsEnabled: store?.messenger_voice_calls_enabled !== false,
      storeVideoCallsEnabled: store?.messenger_video_calls_enabled !== false,
      fulfillmentType,
      orderStatus,
      paymentAmount,
      thumbnailUrl,
    })
  );
}

type StoreOrderSummaryRow = StoreOrderMessengerOrderRow & {
  created_at?: unknown;
  delivery_address_summary?: unknown;
  delivery_address_detail?: unknown;
  delivery_street?: unknown;
  delivery_place_name?: unknown;
  delivery_barangay?: unknown;
  delivery_barangay_code?: unknown;
  delivery_city_name?: unknown;
  delivery_lgu_id?: unknown;
  delivery_detail_address?: unknown;
  buyer_phone?: unknown;
  buyer_note?: unknown;
  delivery_fee_amount?: unknown;
  discount_amount?: unknown;
  buyer_payment_method?: unknown;
  buyer_payment_method_detail?: unknown;
  accepted_at?: unknown;
  estimated_prep_minutes?: unknown;
  estimated_ready_at?: unknown;
};

async function loadStoreOrderSummaryFields(
  sb: SupabaseClient<any>,
  orderId: string
): Promise<{ order: ChatSummaryOrderFields; items: ChatSummaryItemFields[] } | null> {
  const { data, error } = await sb
    .from("store_orders")
    .select(
      "id, order_no, order_status, cancel_kind, fulfillment_type, payment_amount, total_amount, discount_amount, created_at, accepted_at, estimated_prep_minutes, estimated_ready_at, delivery_address_summary, delivery_address_detail, delivery_detail_address, delivery_street, delivery_place_name, delivery_barangay, delivery_barangay_code, delivery_city_name, delivery_lgu_id, buyer_phone, buyer_note, delivery_fee_amount, buyer_payment_method, buyer_payment_method_detail, stores(store_name)"
    )
    .eq("id", orderId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as StoreOrderSummaryRow;
  const store = storeRowFromOrder(row);
  const status = trimText(row.order_status);
  const fulfillmentType = trimText(row.fulfillment_type);
  const order: ChatSummaryOrderFields = {
    /** 빈 값이면 화면(`build-store-order-chat-card-view`)이 키로 그림 */
    store_name: trimText(store?.store_name),
    order_no: trimText(row.order_no),
    order_status: buyerOrderStatusLabel(
      status,
      DEFAULT_APP_LANGUAGE,
      fulfillmentType,
      (row as { cancel_kind?: unknown }).cancel_kind
    ),
    fulfillment_type: fulfillmentType,
    delivery_address_summary:
      typeof row.delivery_address_summary === "string" ? row.delivery_address_summary : null,
    delivery_address_detail:
      typeof row.delivery_address_detail === "string" ? row.delivery_address_detail : null,
    /** 주소 단일 정의 — 주문 배달 주소 칸별 사본 */
    delivery_street: trimText(row.delivery_street) || null,
    delivery_place_name: trimText(row.delivery_place_name) || null,
    delivery_barangay: trimText(row.delivery_barangay) || null,
    delivery_barangay_code: trimText(row.delivery_barangay_code) || null,
    delivery_city_name: trimText(row.delivery_city_name) || null,
    delivery_lgu_id: trimText(row.delivery_lgu_id) || null,
    delivery_detail_address: trimText(row.delivery_detail_address) || null,
    buyer_phone: typeof row.buyer_phone === "string" ? row.buyer_phone : null,
    buyer_note: typeof row.buyer_note === "string" ? row.buyer_note : null,
    payment_amount: Number(row.payment_amount ?? row.total_amount ?? 0) || 0,
    discount_amount:
      row.discount_amount != null ? Number(row.discount_amount) : null,
    delivery_fee_amount:
      row.delivery_fee_amount != null ? Number(row.delivery_fee_amount) : null,
    buyer_payment_method:
      typeof row.buyer_payment_method === "string" ? row.buyer_payment_method : null,
    buyer_payment_method_detail:
      typeof row.buyer_payment_method_detail === "string" ? row.buyer_payment_method_detail : null,
    created_at: typeof row.created_at === "string" ? row.created_at : null,
    accepted_at: typeof row.accepted_at === "string" ? row.accepted_at : null,
    estimated_prep_minutes:
      row.estimated_prep_minutes != null ? Number(row.estimated_prep_minutes) : null,
    estimated_ready_at:
      typeof row.estimated_ready_at === "string" ? row.estimated_ready_at : null,
  };
  const { data: itemRows } = await sb
    .from("store_order_items")
    .select("product_title_snapshot, price_snapshot, qty, subtotal, options_snapshot_json")
    .eq("order_id", orderId);
  const items = ((itemRows ?? []) as ChatSummaryItemFields[]).map((it) => ({
    /** 빈 값이면 화면(`build-store-order-chat-card-view`)이 키로 그림 */
    product_title_snapshot: trimText(it.product_title_snapshot),
    price_snapshot: Number(it.price_snapshot) || 0,
    qty: Math.max(1, Math.floor(Number(it.qty) || 1)),
    subtotal: Number((it as { subtotal?: unknown }).subtotal ?? 0) || undefined,
    options_snapshot_json: it.options_snapshot_json,
  }));
  return { order, items };
}

/** 상태·결제 변경 후 방 `summary` 의 stepLabel·headline 을 주문 스냅샷과 맞춘다. */
export async function syncStoreOrderMessengerRoomContextMeta(
  sb: SupabaseClient<any>,
  orderId: string
): Promise<void> {
  const oid = orderId.trim();
  if (!oid) return;
  const { data: orderRow, error } = await sb
    .from("store_orders")
    .select(
      "id, order_no, store_id, order_status, fulfillment_type, payment_amount, total_amount, discount_amount, amount_before_gift, gift_redemption_amount, platform_funded_amount, community_messenger_room_id, stores(store_name, messenger_voice_messages_enabled, messenger_voice_calls_enabled, messenger_video_calls_enabled)"
    )
    .eq("id", oid)
    .maybeSingle();
  if (error || !orderRow) return;
  const roomId = trimText((orderRow as StoreOrderMessengerOrderRow).community_messenger_room_id);
  if (!roomId) return;
  const meta = contextMetaFromOrder(orderRow as StoreOrderMessengerOrderRow);
  const payload = serializeCommunityMessengerRoomContextMeta(meta);
  await sb
    .from("community_messenger_rooms")
    .update({ summary: payload, updated_at: nowIso() })
    .eq("id", roomId);
}

async function loadStoreOrderSummaryMessageState(
  sb: SupabaseClient<any>,
  roomId: string,
  orderId: string
): Promise<{
  metadataSummaryId: string;
  legacySystemSummaryId: string;
  /** S1: 찾은 요약 메시지의 현재 본문·메타 — 같은 값이면 다시 쓰지 않는다 */
  existingContent: unknown;
  existingMetadata: unknown;
}> {
  const { data: byMeta, error: metaErr } = await sb
    .from("community_messenger_messages")
    .select("id, content, metadata")
    .eq("room_id", roomId)
    .eq("message_type", "system")
    .filter("metadata->>kind", "eq", "store_order_summary")
    .filter("metadata->>storeOrderId", "eq", orderId)
    .limit(1)
    .maybeSingle();
  const metaRow = !metaErr ? (byMeta as { id?: unknown; content?: unknown; metadata?: unknown } | null) : null;
  const metadataSummaryId = trimText(metaRow?.id);
  if (metadataSummaryId) {
    return {
      metadataSummaryId,
      legacySystemSummaryId: "",
      existingContent: metaRow?.content,
      existingMetadata: metaRow?.metadata,
    };
  }

  const { data: rows } = await sb
    .from("community_messenger_messages")
    .select("id, content, metadata")
    .eq("room_id", roomId)
    .eq("message_type", "system")
    .order("created_at", { ascending: true })
    .limit(40);
  for (const row of (rows ?? []) as Array<{ id?: unknown; content?: unknown; metadata?: unknown }>) {
    if (isStoreOrderSummarySystemContent(String(row.content ?? ""))) {
      return {
        metadataSummaryId,
        legacySystemSummaryId: trimText(row.id),
        existingContent: row.content,
        existingMetadata: row.metadata,
      };
    }
  }
  return { metadataSummaryId, legacySystemSummaryId: "", existingContent: null, existingMetadata: null };
}

async function loadStoreOrderStatusEvents(
  sb: SupabaseClient<any>,
  orderId: string
): Promise<Array<{ to_status?: string | null; created_at?: string | null }>> {
  const { data, error } = await sb
    .from("store_order_events")
    .select("to_status, created_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });
  if (error) return [];
  return (data ?? []) as Array<{ to_status?: string | null; created_at?: string | null }>;
}

/** 방 최초 연결 시 주문 요약 system 메시지 1회 (idempotent). */
export async function appendStoreOrderMessengerOrderSummaryIfNeeded(
  sb: SupabaseClient<any>,
  orderId: string,
  ensuredRoom?: Extract<StoreOrderMessengerEnsureResult, { ok: true }>
): Promise<void> {
  const ensured =
    ensuredRoom ?? (await ensureStoreOrderMessengerRoom(sb, { orderId, participantsMode: "keep_left" }));
  if (!ensured.ok) return;
  const summaryState = await loadStoreOrderSummaryMessageState(sb, ensured.roomId, orderId.trim());
  const loaded = await loadStoreOrderSummaryFields(sb, orderId.trim());
  if (!loaded) return;
  const content = formatStoreOrderSummaryForChatMessage(loaded.order, loaded.items, "buyer");
  if (!content.trim()) return;

  const { data: orderRow } = await sb
    .from("store_orders")
    .select("created_at, fulfillment_type, order_status, accepted_at, cancel_kind")
    .eq("id", orderId.trim())
    .maybeSingle();
  const fulfillmentType = trimText((orderRow as { fulfillment_type?: unknown } | null)?.fulfillment_type) || loaded.order.fulfillment_type || "pickup";
  const orderStatus = trimText((orderRow as { order_status?: unknown } | null)?.order_status) || loaded.order.order_status || "pending";
  const orderCreatedAt = trimText((orderRow as { created_at?: unknown } | null)?.created_at);
  const statusEvents = await loadStoreOrderStatusEvents(sb, orderId.trim());
  const timeline = buildStoreOrderSummaryTimelineSteps({
    fulfillmentType,
    orderStatus,
    orderCreatedAt: orderCreatedAt || null,
    acceptedAt: trimText((orderRow as { accepted_at?: unknown } | null)?.accepted_at) || null,
    statusEvents,
    cancelKind: normalizeStoreOrderCancelKind((orderRow as { cancel_kind?: unknown } | null)?.cancel_kind),
    /** 서버 저장본 = 기본 언어 (화면은 다시 그림) */
    lang: DEFAULT_APP_LANGUAGE,
  });

  const createdAt = nowIso();
  const metadata = {
    domain: "store_order",
    kind: "store_order_summary",
    lineKind: "summary",
    actorRole: "system",
    storeOrderId: orderId.trim(),
    orderNo: loaded.order.order_no ?? null,
    fulfillmentType,
    orderStatus,
    timeline,
    order: {
      id: orderId.trim(),
      ...loaded.order,
      order_status: orderStatus,
      cancel_kind: trimText((orderRow as { cancel_kind?: unknown } | null)?.cancel_kind) || null,
    },
    items: loaded.items,
  };
  const updateSummaryId = summaryState.metadataSummaryId || summaryState.legacySystemSummaryId;
  if (updateSummaryId) {
    /**
     * S1 (2026-11-09): 본문·메타가 이미 같으면 쓰지 않는다 — 채팅 열기마다 같은 값 UPDATE →
     * Realtime 전파·방 미리보기 재계산(아래 rooms UPDATE)이 생기던 결함. 값이 다를 때(상태 변경 등)만 기존대로 갱신.
     */
    if (
      !storeOrderSummaryMessageNeedsUpdate({
        existingContent: summaryState.existingContent,
        existingMetadata: summaryState.existingMetadata,
        nextContent: content,
        nextMetadata: metadata,
      })
    ) {
      return;
    }
    await sb
      .from("community_messenger_messages")
      .update({
        message_type: "system",
        content,
        metadata,
      })
      .eq("id", updateSummaryId)
      .eq("room_id", ensured.roomId);
    // CHAT-06: 주문 요약 갱신은 새 메시지가 아니다. last_message_at 을 now 로 덮어
    // 방을 목록 맨 위로 올리지 않고, 실제 최신 메시지로 방 미리보기를 재계산한다.
    const { data: latestRow } = await sb
      .from("community_messenger_messages")
      .select("content, message_type, metadata, created_at, deleted_for_everyone_at")
      .eq("room_id", ensured.roomId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    /** A-17: 모두에게서 삭제된 최신 메시지는 방 화면·`recomputeCommunityMessengerRoomLastMessage`(A-6)와 같은 문구 */
    const latestDeletedAt = (latestRow as { deleted_for_everyone_at?: string | null } | null)?.deleted_for_everyone_at;
    const recomputed = !latestRow
      ? null
      : latestDeletedAt
        ? {
            lastMessage: resolveDeletedMessagePlaceholder(),
            lastMessageType: "text" as const,
            lastMessageAt: trimText((latestRow as { created_at?: unknown }).created_at),
          }
        : listPreviewFromMessengerMessageRow(latestRow as Record<string, unknown>);
    if (recomputed) {
      await sb
        .from("community_messenger_rooms")
        .update({
          last_message: recomputed.lastMessage.slice(0, 200),
          last_message_type: recomputed.lastMessageType,
          last_message_at: recomputed.lastMessageAt,
          updated_at: nowIso(),
        })
        .eq("id", ensured.roomId);
    }
    // CONTRACT — summary refresh (UPDATE only): room/message sync; no notification_targets bump.
    // Re-bump Prevention A: ensure-chat reentry must not re-UPSERT buyer_order via system bump.
    // DO NOT: publishStoreOrderMessengerSystemMessageBump on this branch.
    return;
  }
  const actor = ensured.buyerUserId;
  const identity = `store_order:${orderId.trim()}`;
  const { appendRoomMessageAtomic } = await import(
    "@/lib/community-messenger/room-unread-authority-rpc"
  );
  const appended = await appendRoomMessageAtomic(sb, {
    idempotencyKey: `so_system:${ensured.roomId}:${createdAt}:${content.slice(0, 40)}`,
    roomId: ensured.roomId,
    chatDomain: "store_order",
    domainIdentityKey: identity,
    senderId: actor,
    messageType: "system",
    content,
    metadata,
    createdAt,
    countsAsUnread: true,
    forceNullMessageSender: true,
  });
  if (appended.ok) {
    const messageId = trimText(String(appended.message.id ?? ""));
    if (messageId) {
      await publishStoreOrderMessengerSystemMessageBump(ensured, messageId, createdAt, content, metadata);
    }
    return;
  }
  console.error("[room_unread_v1] store_order_system_append_failed", {
    error: appended.error,
    rpcMissing: appended.rpcMissing === true,
    fallbackUsed: false,
  });
}

/**
 * C-19 — 참가자 보정 모드.
 * - `rejoin` (기본): 진입 경로(채팅 화면·ensure-chat·주문 생성). 나간 참가자도 다시 넣는다 (사용자 의도 = 재진입).
 * - `keep_left`: 진입이 아닌 경로(상태 전이·시스템/요약 메시지). 이미 있던 방이면 참가자 upsert 를 하지 않아
 *   나가기(참가자 행 삭제)를 되살리지 않는다. 방을 새로 만든 경우에만 두 참가자를 넣는다.
 */
export type StoreOrderMessengerParticipantsMode = "rejoin" | "keep_left";

/** Pure (unit-tested): 이번 ensure 에서 참가자 upsert 를 할지. */
export function shouldUpsertStoreOrderParticipants(input: {
  mode: StoreOrderMessengerParticipantsMode;
  roomCreated: boolean;
}): boolean {
  return input.mode === "rejoin" || input.roomCreated;
}

/**
 * Mutation-only — do not call from read-only GET order detail.
 * Use `POST .../ensure-chat`, order create, status transition, or chat entry RSC.
 * @see docs/store-order-detail-perf-lock.md
 */
export async function ensureStoreOrderMessengerRoom(
  sb: SupabaseClient<any>,
  input: { orderId: string; userId?: string | null; participantsMode?: StoreOrderMessengerParticipantsMode }
): Promise<StoreOrderMessengerEnsureResult> {
  const orderId = input.orderId.trim();
  if (!orderId) return { ok: false, error: "missing_order_id", status: 400 };
  const { data, error } = await sb
    .from("store_orders")
    .select(
      "id, order_no, store_id, buyer_user_id, order_status, fulfillment_type, payment_amount, total_amount, discount_amount, amount_before_gift, gift_redemption_amount, platform_funded_amount, community_messenger_room_id, stores(store_name, owner_user_id, profile_image_url, messenger_voice_messages_enabled, messenger_voice_calls_enabled, messenger_video_calls_enabled)"
    )
    .eq("id", orderId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message, status: 500 };
  if (!data) return { ok: false, error: "order_not_found", status: 404 };

  const row = data as StoreOrderMessengerOrderRow;
  const store = storeRowFromOrder(row);
  const buyerUserId = trimText(row.buyer_user_id);
  const ownerUserId = trimText(store?.owner_user_id);
  if (!buyerUserId || !ownerUserId) return { ok: false, error: "participants_missing", status: 500 };
  const viewer = trimText(input.userId);
  if (viewer && viewer !== buyerUserId && viewer !== ownerUserId) {
    return { ok: false, error: "forbidden", status: 403 };
  }

  const existingLinked = trimText(row.community_messenger_room_id);
  const directKeys = [`store_order:${orderId}`, `trade_order:${orderId}`];
  const soDomainCols = roomDomainInsertColumns(plannedColumnsForStoreOrderRoom(orderId));
  let roomId = existingLinked;
  if (!roomId) {
    const { data: byIdentity } = await sb
      .from("community_messenger_rooms")
      .select("id")
      .eq("chat_domain", "store_order")
      .eq("domain_identity_key", soDomainCols.domain_identity_key)
      .maybeSingle();
    roomId = trimText((byIdentity as { id?: unknown } | null)?.id);
  }
  if (!roomId) {
    const { data: existingRoom } = await sb
      .from("community_messenger_rooms")
      .select("id")
      .eq("room_type", "direct")
      .in("direct_key", directKeys)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    roomId = trimText((existingRoom as { id?: unknown } | null)?.id);
  }

  const createdAt = nowIso();
  const meta = contextMetaFromOrder(row);
  let roomCreated = false;
  if (!roomId) {
    /**
     * Prod NOT NULL: chat_domain + domain_identity_key must be atomic with insert.
     * Canonical identity: store_order:{orderId} (never buyer×owner pair).
     */
    const { data: inserted, error: insertErr } = await sb
      .from("community_messenger_rooms")
      .insert({
        room_type: "direct",
        room_status: "active",
        is_readonly: false,
        created_by: viewer || buyerUserId,
        direct_key: directKeys[0],
        title: "",
        summary: serializeCommunityMessengerRoomContextMeta(meta),
        last_message: "",
        last_message_type: "system",
        last_message_at: createdAt,
        chat_domain: soDomainCols.chat_domain,
        domain_identity: soDomainCols.domain_identity,
        domain_identity_key: soDomainCols.domain_identity_key,
      })
      .select("id")
      .single();
    if (insertErr) {
      if (!isUniqueViolationError(insertErr)) return { ok: false, error: insertErr.message, status: 500 };
      const { data: racedByKey } = await sb
        .from("community_messenger_rooms")
        .select("id")
        .eq("domain_identity_key", soDomainCols.domain_identity_key)
        .maybeSingle();
      roomId = trimText((racedByKey as { id?: unknown } | null)?.id);
      if (!roomId) {
        const { data: raced } = await sb
          .from("community_messenger_rooms")
          .select("id")
          .eq("room_type", "direct")
          .in("direct_key", directKeys)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        roomId = trimText((raced as { id?: unknown } | null)?.id);
      }
    } else {
      roomId = trimText((inserted as { id?: unknown } | null)?.id);
      roomCreated = Boolean(roomId);
    }
  } else {
    /**
     * S1 (2026-11-09): 방 `summary`(text JSON)가 이미 같으면 쓰지 않는다 — 열기마다 `updated_at` 만 바뀌는
     * UPDATE 가 Realtime 으로 양쪽 목록·방에 전파되던 결함. 다를 때(상태·금액·매장 설정 변경)만 기존대로 갱신.
     */
    const nextSummary = serializeCommunityMessengerRoomContextMeta(meta);
    const { data: roomRow } = await sb
      .from("community_messenger_rooms")
      .select("summary")
      .eq("id", roomId)
      .maybeSingle();
    const currentSummary = (roomRow as { summary?: unknown } | null)?.summary;
    if (currentSummary !== nextSummary) {
      await sb
        .from("community_messenger_rooms")
        .update({ summary: nextSummary, updated_at: createdAt })
        .eq("id", roomId);
    }
  }
  if (!roomId) return { ok: false, error: "room_create_failed", status: 500 };

  if (
    shouldUpsertStoreOrderParticipants({
      mode: input.participantsMode ?? "rejoin",
      roomCreated,
    })
  ) {
    const planned = [
      { room_id: roomId, user_id: buyerUserId, role: "member", store_order_role: "customer" },
      { room_id: roomId, user_id: ownerUserId, role: "owner", store_order_role: "owner" },
    ];
    /**
     * S1 (2026-11-09): 행이 이미 있고 `role`·`store_order_role` 이 같으면 upsert 생략 — 이 upsert 는 두 열만 바꾸므로
     * 같은 값이면 데이터가 같다. 방을 새로 만든 경우는 조회 없이 둘 다 넣는다(기존 동작 그대로).
     * 행이 없으면(삭제된 참가자 재진입) 기존대로 넣는다. 동시 요청은 upsert onConflict 로 기존과 같이 안전.
     */
    let participants = planned;
    if (!roomCreated) {
      const { data: existingParts, error: existingErr } = await sb
        .from("community_messenger_participants")
        .select("user_id, role, store_order_role")
        .eq("room_id", roomId)
        .in("user_id", [buyerUserId, ownerUserId]);
      if (!existingErr) {
        participants = storeOrderChatParticipantsNeedingUpsert(
          planned,
          (existingParts ?? []) as StoreOrderChatExistingParticipant[]
        );
      }
    }
    const partResults = await Promise.all(
      participants.map((participant) =>
        sb.from("community_messenger_participants").upsert(participant, {
          onConflict: "room_id,user_id",
          ignoreDuplicates: false,
        })
      )
    );
    for (const { error: partErr } of partResults) {
      if (partErr) return { ok: false, error: partErr.message, status: 500 };
    }
  }
  /**
   * S1 (2026-11-09): 이미 같은 방이 연결돼 있으면 쓰지 않는다 — 같은 값 UPDATE 도 `store_orders_updated_at`
   * 트리거로 `updated_at` 이 바뀌고 Realtime(주문 목록·사장님 화면)으로 전파됐다. 연결이 없거나 다를 때만 쓴다.
   */
  if (existingLinked !== roomId) {
    await sb.from("store_orders").update({ community_messenger_room_id: roomId }).eq("id", orderId);
  }

  const ensured: Extract<StoreOrderMessengerEnsureResult, { ok: true }> = {
    ok: true,
    roomId,
    buyerUserId,
    ownerUserId,
    storeId: trimText(row.store_id),
    orderStatus: storeOrderStatusToShared(trimText(row.order_status)) ?? "pending",
    orderFlow: flowFromFulfillment(row.fulfillment_type),
    storeName: trimText(store?.store_name),
    orderNo: trimText(row.order_no),
  };

  try {
    await appendStoreOrderMessengerOrderSummaryIfNeeded(sb, orderId, ensured);
  } catch {
    /* ignore */
  }

  return ensured;
}

/** 사건 줄 1개 — 정본 문장(키·값 + 기본 언어 본문). 배달 「도착」(arrived)은 줄 없음 (설계안 v2 §3-3) */
function storeOrderMessengerOwnerStatusLine(
  next: SharedOrderStatus,
  flow: OrderChatFlow,
  opts?: { cancelKind?: StoreOrderCancelKind | null; reason?: string | null; autoCancelMinutes?: number | null }
) {
  if (next === "arrived") return null;
  return storeOrderMessengerEventLine(next, flow, opts);
}

/** 마지막 취소 이벤트 → 취소 구분·사유 (거절·매장 취소·손님 취소·자동 취소·운영팀) */
async function loadStoreOrderLatestCancelEvent(
  sb: SupabaseClient<any>,
  orderId: string
): Promise<{ cancelKind: StoreOrderCancelKind | null; reason: string | null }> {
  const { data } = await sb
    .from("store_order_events")
    .select("from_status, actor_role, message")
    .eq("order_id", orderId)
    .eq("to_status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = (data ?? null) as { from_status?: string | null; actor_role?: string | null; message?: string | null } | null;
  if (!row) return { cancelKind: null, reason: null };
  const reason = typeof row.message === "string" && row.message.trim() ? row.message.trim() : null;
  return { cancelKind: storeOrderCancelKindFromEvent(row.from_status, row.actor_role), reason };
}

function storeOrderSystemLineKind(status: SharedOrderStatus | null | undefined): "status" | "summary" | "warning" | "delivery" {
  return status === "delivering" || status === "arrived" || status === "completed" ? "delivery" : "status";
}

async function publishStoreOrderMessengerSystemMessageBump(
  ensured: Extract<StoreOrderMessengerEnsureResult, { ok: true }>,
  messageId: string,
  createdAt: string,
  content: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  const fromUserId = trimText(ensured.ownerUserId);
  if (!fromUserId) return;
  try {
    const { publishMessengerRoomBumpAfterMutation } = await import(
      "@/lib/community-messenger/server/publish-messenger-room-bump"
    );
    await publishMessengerRoomBumpAfterMutation({
      rawRouteRoomId: ensured.roomId,
      canonicalRoomId: ensured.roomId,
      fromUserId,
      messageId,
      messageCreatedAt: createdAt,
      messageForBump: {
        id: messageId,
        roomId: ensured.roomId,
        senderId: fromUserId,
        senderLabel: "시스템",
        messageType: "system",
        content,
        createdAt,
        metadata: metadata ?? null,
        isMine: false,
        clientMessageId: null,
        callKind: null,
        callStatus: null,
        callSessionId: null,
      },
    });
  } catch (err) {
    console.error("[store-order-chat] publish bump", err);
  }
}

async function appendStoreOrderMessengerSystemMessage(
  sb: SupabaseClient<any>,
  input: {
    orderId: string;
    actorUserId?: string | null;
    content: string;
    relatedOrderStatus?: SharedOrderStatus | null;
    messageKey?: MessageKey | null;
    messageVars?: Record<string, string | number>;
    prepMinutes?: number;
    /** 취소 줄 — 화면 재번역용 (거절/매장/손님/자동/운영팀 · 사유) */
    cancelKind?: StoreOrderCancelKind | null;
    cancelReason?: string | null;
    /** Attribution only (metadata) — default: `store` when actorUserId is set, else `system`. */
    actorRole?: "store" | "system" | "admin";
  },
  ensuredRoom?: Extract<StoreOrderMessengerEnsureResult, { ok: true }>
): Promise<void> {
  const ensured =
    ensuredRoom ??
    (await ensureStoreOrderMessengerRoom(sb, {
      orderId: input.orderId,
      userId: input.actorUserId ?? null,
      participantsMode: "keep_left",
    }));
  if (!ensured.ok) return;
  const content = input.content.trim();
  if (!content) return;
  const createdAt = nowIso();
  const fulfillment = ensured.orderFlow === "delivery" ? "local_delivery" : "pickup";
  const relatedStatus = input.relatedOrderStatus ?? null;
  const resolvedMessageKey =
    input.messageKey ??
    (relatedStatus
      ? chatMessageKeyWithPrep(relatedStatus, fulfillment, input.prepMinutes)
      : null);
  const metadata = {
    domain: "store_order",
    lineKind: storeOrderSystemLineKind(input.relatedOrderStatus),
    orderFlow: ensured.orderFlow,
    actorRole: input.actorRole ?? (input.actorUserId ? "store" : "system"),
    storeOrderId: input.orderId,
    orderStatus: relatedStatus,
    message_key: resolvedMessageKey,
    message_vars: input.messageVars ?? null,
    cancel_kind: input.cancelKind ?? null,
    cancel_reason: input.cancelReason ?? null,
    deliveryStatus:
      input.relatedOrderStatus === "delivering"
        ? "delivering"
        : input.relatedOrderStatus === "arrived"
          ? "rider_near_customer"
          : input.relatedOrderStatus === "completed" && ensured.orderFlow === "delivery"
            ? "delivered"
            : null,
    audience: "buyer_seller",
  };
  const actor = trimText(input.actorUserId) || ensured.buyerUserId;
  const identity = `store_order:${input.orderId}`;
  const { appendRoomMessageAtomic } = await import(
    "@/lib/community-messenger/room-unread-authority-rpc"
  );
  const appended = await appendRoomMessageAtomic(sb, {
    idempotencyKey: `so_sys_line:${ensured.roomId}:${createdAt}:${content.slice(0, 40)}`,
    roomId: ensured.roomId,
    chatDomain: "store_order",
    domainIdentityKey: identity,
    senderId: actor,
    messageType: "system",
    content,
    metadata,
    createdAt,
    countsAsUnread: true,
    forceNullMessageSender: true,
  });
  if (appended.ok) {
    const messageId = trimText(String(appended.message.id ?? ""));
    if (messageId) {
      await publishStoreOrderMessengerSystemMessageBump(ensured, messageId, createdAt, content, metadata);
    }
    return;
  }
  console.error("[room_unread_v1] store_order_sys_line_append_failed", {
    error: appended.error,
    rpcMissing: appended.rpcMissing === true,
    fallbackUsed: false,
  });
}

export async function appendStoreOrderMessengerPaymentCompletedLine(
  sb: SupabaseClient<any>,
  orderId: string
): Promise<void> {
  /** 저장 본문은 호환용 기본 언어 문장, 화면은 `messageKey` 로 보는 사람 언어로 다시 그린다 */
  const messageKey: MessageKey = "cm_ui_store_order_payment_confirmed_line";
  await appendStoreOrderMessengerSystemMessage(sb, {
    orderId,
    content: translate(DEFAULT_APP_LANGUAGE, messageKey),
    messageKey,
  });
}

export async function appendStoreOrderMessengerStatusTransition(
  sb: SupabaseClient<any>,
  orderId: string,
  previousDbStatus: string,
  nextDbStatus: string,
  /**
   * DEF-72 — who applied the transition. `ADMIN` posts DIBAY 운영팀 wording
   * (`adminChatMessageKey`) instead of the store-voice status line.
   * Wording/metadata only: the row keeps the owner as `actorUserId` (system rows already force a
   * null visible sender; owner stays the unread-exclusion actor so room unread/bump contracts and the
   * server-only bump path are unchanged) and `metadata.actorRole` becomes `admin`.
   */
  actor?: StoreOrderStatusActor
): Promise<void> {
  const next = storeOrderStatusToShared(nextDbStatus);
  if (!next) return;
  const ensured = await ensureStoreOrderMessengerRoom(sb, { orderId, participantsMode: "keep_left" });
  if (!ensured.ok) return;
  if (actor === "ADMIN") {
    const messageKey = adminChatMessageKey(previousDbStatus, nextDbStatus);
    await appendStoreOrderMessengerSystemMessage(
      sb,
      {
        orderId,
        actorUserId: ensured.ownerUserId,
        content: translate(DEFAULT_APP_LANGUAGE, messageKey),
        relatedOrderStatus: next,
        messageKey,
        actorRole: "admin",
      },
      ensured
    );
    await appendStoreOrderMessengerOrderSummaryIfNeeded(sb, orderId.trim(), ensured);
    return;
  }
  if (next === "accepted") {
    await appendStoreOrderMessengerOrderSummaryIfNeeded(sb, orderId.trim(), ensured);
    const { data: orderRow } = await sb
      .from("store_orders")
      .select("estimated_prep_minutes")
      .eq("id", orderId.trim())
      .maybeSingle();
    const mins = Math.floor(Number((orderRow as { estimated_prep_minutes?: unknown } | null)?.estimated_prep_minutes ?? 0));
    const prep = Number.isFinite(mins) && mins > 0 ? mins : undefined;
    const line = storeOrderMessengerEventLine("accepted", ensured.orderFlow, { prepMinutes: prep });
    if (!line) return;
    await appendStoreOrderMessengerSystemMessage(
      sb,
      {
        orderId,
        actorUserId: ensured.ownerUserId,
        content: line.content,
        relatedOrderStatus: "accepted",
        messageKey: line.message.key,
        messageVars: line.message.params,
        prepMinutes: prep,
      },
      ensured
    );
    return;
  }

  const cancelInfo =
    next === "cancelled" ? await loadStoreOrderLatestCancelEvent(sb, orderId.trim()) : { cancelKind: null, reason: null };
  const line = storeOrderMessengerOwnerStatusLine(next, ensured.orderFlow, {
    cancelKind: cancelInfo.cancelKind,
    reason: cancelInfo.reason,
  });
  if (!line) {
    await appendStoreOrderMessengerOrderSummaryIfNeeded(sb, orderId.trim(), ensured);
    return;
  }
  await appendStoreOrderMessengerSystemMessage(
    sb,
    {
      orderId,
      actorUserId: ensured.ownerUserId,
      content: line.content,
      relatedOrderStatus: next,
      messageKey: line.message.key,
      messageVars: line.message.params,
      cancelKind: cancelInfo.cancelKind,
      cancelReason: cancelInfo.reason,
    },
    ensured
  );
  /** 요약 카드(metadata.order·timeline)를 최신 `order_status` 로 맞춘다 — 완료·배달 단계 포함 */
  await appendStoreOrderMessengerOrderSummaryIfNeeded(sb, orderId.trim(), ensured);
}

function deliveryStatusToMessengerStatus(deliveryStatus: string): SharedOrderStatus | null {
  switch (deliveryStatus.trim()) {
    case "pickup_in_progress":
      return "ready_for_pickup";
    case "delivering":
      return "delivering";
    case "delivered":
      return "completed";
    default:
      return null;
  }
}

export async function appendStoreOrderMessengerDeliveryStatusTransition(
  sb: SupabaseClient<any>,
  orderId: string,
  nextDeliveryStatus: string
): Promise<void> {
  const next = deliveryStatusToMessengerStatus(nextDeliveryStatus);
  if (!next) return;
  const ensured = await ensureStoreOrderMessengerRoom(sb, { orderId, participantsMode: "keep_left" });
  if (!ensured.ok) return;
  const line = storeOrderMessengerOwnerStatusLine(next, "delivery");
  if (!line) return;
  await appendStoreOrderMessengerSystemMessage(
    sb,
    {
      orderId,
      actorUserId: ensured.ownerUserId,
      content: line.content,
      relatedOrderStatus: next,
      messageKey: line.message.key,
      messageVars: line.message.params,
    },
    ensured
  );
  await appendStoreOrderMessengerOrderSummaryIfNeeded(sb, orderId.trim(), ensured);
}

export async function getBuyerStoreOrderMessengerUnreadMap(
  sb: SupabaseClient<any>,
  buyerUserId: string,
  orderIds: string[]
): Promise<Record<string, number>> {
  const uid = buyerUserId.trim();
  const ids = orderIds.map((id) => id.trim()).filter(Boolean);
  if (!uid || !ids.length) return {};
  const { data: orders } = await sb
    .from("store_orders")
    .select("id, community_messenger_room_id")
    .eq("buyer_user_id", uid)
    .in("id", ids);
  const roomToOrder = new Map<string, string>();
  for (const row of (orders ?? []) as Array<{ id?: unknown; community_messenger_room_id?: unknown }>) {
    const oid = trimText(row.id);
    const rid = trimText(row.community_messenger_room_id);
    if (oid && rid) roomToOrder.set(rid, oid);
  }
  if (!roomToOrder.size) return {};
  const { data: parts } = await sb
    .from("community_messenger_participants")
    .select("room_id, unread_count")
    .eq("user_id", uid)
    .in("room_id", [...roomToOrder.keys()]);
  const out: Record<string, number> = {};
  for (const p of (parts ?? []) as Array<{ room_id?: unknown; unread_count?: unknown }>) {
    const oid = roomToOrder.get(trimText(p.room_id));
    if (oid) out[oid] = Math.max(0, Math.floor(Number(p.unread_count ?? 0) || 0));
  }
  return out;
}

export async function sumBuyerStoreOrderMessengerUnread(
  sb: SupabaseClient<any>,
  buyerUserId: string,
  hiddenOrderIds: Set<string> = new Set()
): Promise<number> {
  const uid = buyerUserId.trim();
  if (!uid) return 0;
  let q = sb
    .from("store_orders")
    .select("id, community_messenger_room_id")
    .eq("buyer_user_id", uid)
    .not("community_messenger_room_id", "is", null);
  const hidden = [...hiddenOrderIds].map((id) => id.trim()).filter(Boolean);
  if (hidden.length) {
    // supabase PostgrestFilterBuilder 제네릭 깊이 폭주(TS2589) — 런타임 필터 유지
    q = (q as any).not("id", "in", `(${hidden.join(",")})`);
  }
  const { data: orders } = await q;
  const roomIds = ((orders ?? []) as Array<{ community_messenger_room_id?: unknown }>)
    .map((row) => trimText(row.community_messenger_room_id))
    .filter(Boolean);
  return sumBuyerStoreOrderMessengerUnreadFromRoomIds(sb, uid, roomIds);
}

/** Hub summary path — room ids already known from orders pass (no second store_orders scan). */
export async function sumBuyerStoreOrderMessengerUnreadFromRoomIds(
  sb: SupabaseClient<any>,
  buyerUserId: string,
  roomIds: string[]
): Promise<number> {
  const uid = buyerUserId.trim();
  if (!uid) return 0;
  const ids = [...new Set(roomIds.map((id) => trimText(id)).filter(Boolean))];
  if (!ids.length) return 0;
  const { data: parts } = await sb
    .from("community_messenger_participants")
    .select("unread_count")
    .eq("user_id", uid)
    .in("room_id", ids);
  return (parts ?? []).reduce(
    (sum, row) => sum + Math.max(0, Math.floor(Number(row.unread_count ?? 0) || 0)),
    0
  );
}

function applyStoreOrderUnreadMemoryHitTiming(
  timingOut: HubBadgeStoreOrderUnreadTiming,
  totalMs: number,
  unreadTotal: number,
  ageMs: number
): void {
  timingOut.store_order_unread_ms = Math.round(totalMs);
  timingOut.store_order_unread_query_ms = 0;
  timingOut.store_order_unread_via = "memory";
  timingOut.store_order_unread_rows = 0;
  timingOut.store_order_unread_memory_hit = 1;
  timingOut.store_order_unread_memory_age_ms = Math.round(ageMs);
  timingOut.store_order_unread_orders_ms = 0;
  timingOut.store_order_unread_parts_ms = 0;
  timingOut.store_order_unread_parts_rows = 0;
}

/**
 * Hub store scoped owner order-chat unread — Slice 2-4 B_store room count.
 * DO NOT scan all stores. DO NOT return message-sum as FAB digit.
 */
export type CountOwnerStoreOrderMessengerUnreadOpts = {
  onRoomIdsCacheHit?: () => void;
};

export async function countOwnerStoreOrderMessengerUnreadForHubStore(
  sb: SupabaseClient<any>,
  ownerUserId: string,
  hubStoreId: string,
  timingOut?: HubBadgeStoreOrderUnreadTiming,
  opts?: CountOwnerStoreOrderMessengerUnreadOpts
): Promise<number> {
  const uid = ownerUserId.trim();
  const sid = hubStoreId.trim();
  if (!uid || !sid) {
    if (timingOut) timingOut.store_order_unread_via = "skipped_no_hub";
    return 0;
  }

  const total0 = devPerfNow();
  const mem = readHubStoreOrderUnreadMemory(uid, sid);
  if (mem.hit) {
    const totalMs = devPerfNow() - total0;
    if (timingOut) {
      applyStoreOrderUnreadMemoryHitTiming(timingOut, totalMs, mem.unreadTotal, mem.ageMs);
    }
    if (process.env.NODE_ENV === "development") {
      // eslint-disable-next-line no-console -- TTL 내 store_orders+parts 생략
      console.info("[store-order-unread-memory-hit]", {
        user_id_short: uid.slice(0, 8),
        hub_store_id_short: sid.slice(0, 8),
        store_order_unread_memory_age_ms: Math.round(mem.ageMs),
        ttl_ms: hubStoreOrderUnreadMemoryTtlMs(),
        unread_total: mem.unreadTotal,
        stale_snapshot_within_ttl: true,
      });
    }
    return mem.unreadTotal;
  }

  const orders0 = devPerfNow();
  let roomIds: string[] = [];
  let ordersMs = 0;
  let ordersErr: { message?: string } | null = null;

  const roomIdsMem = readHubStoreOrderRoomIdsMemory(sid);
  if (roomIdsMem.hit) {
    roomIds = roomIdsMem.roomIds;
    ordersMs = 0;
    opts?.onRoomIdsCacheHit?.();
    if (process.env.NODE_ENV === "development") {
      // eslint-disable-next-line no-console -- TTL 내 store_orders RTT 생략
      console.info("[store-order-roomids-memory-hit]", {
        hub_store_id_short: sid.slice(0, 8),
        room_ids_count: roomIds.length,
        ttl_ms: hubStoreOrderRoomIdsMemoryTtlMs(),
        store_order_roomids_age_ms: Math.round(roomIdsMem.ageMs),
      });
    }
  } else {
    const { data: orders, error } = await sb
      .from("store_orders")
      .select("community_messenger_room_id")
      .eq("store_id", sid)
      .not("community_messenger_room_id", "is", null)
      .limit(80);
    ordersMs = devPerfNow() - orders0;
    ordersErr = error;
    roomIds = ((orders ?? []) as Array<{ community_messenger_room_id?: unknown }>)
      .map((row) => trimText(row.community_messenger_room_id))
      .filter(Boolean);
    if (!ordersErr) {
      writeHubStoreOrderRoomIdsMemory(sid, roomIds);
    }
  }
  if (!roomIds.length) {
    const totalMs = devPerfNow() - total0;
    const result = 0;
    if (!ordersErr) {
      writeHubStoreOrderUnreadMemory(uid, sid, result);
    }
    if (timingOut) {
      timingOut.store_order_unread_ms = Math.round(totalMs);
      timingOut.store_order_unread_query_ms = Math.round(totalMs);
      timingOut.store_order_unread_via = ordersErr ? "error" : "empty_orders";
      timingOut.store_order_unread_rows = 0;
      timingOut.store_order_unread_orders_ms = Math.round(ordersMs);
      timingOut.store_order_unread_memory_hit = 0;
      if (ordersErr?.message) timingOut.store_order_unread_error = ordersErr.message.slice(0, 120);
    }
    return result;
  }
  const parts0 = devPerfNow();
  const { data: parts, error: partsErr } = await sb
    .from("community_messenger_participants")
    .select("room_id, unread_count")
    .eq("user_id", uid)
    .in("room_id", roomIds)
    .gt("unread_count", 0);
  const partsMs = devPerfNow() - parts0;
  const totalMs = devPerfNow() - total0;
  const err = ordersErr ?? partsErr;
  /**
   * Slice 2-4 B_store — Hub/FAB = unread **room** count for this store only.
   * DO NOT sum participant unread_count (message units) into the FAB digit.
   */
  const unreadRoomIds = new Set<string>();
  for (const row of parts ?? []) {
    const rid = trimText((row as { room_id?: unknown }).room_id);
    const unread = Math.max(0, Math.floor(Number((row as { unread_count?: unknown }).unread_count ?? 0) || 0));
    if (rid && unread > 0) unreadRoomIds.add(rid);
  }
  const roomCount = unreadRoomIds.size;
  if (!err) {
    writeHubStoreOrderUnreadMemory(uid, sid, roomCount);
  }
  if (timingOut) {
    timingOut.store_order_unread_ms = Math.round(totalMs);
    timingOut.store_order_unread_query_ms = Math.round(totalMs);
    timingOut.store_order_unread_via = err ? "error" : "query";
    timingOut.store_order_unread_rows = roomIds.length;
    timingOut.store_order_unread_orders_ms = Math.round(ordersMs);
    timingOut.store_order_unread_parts_ms = Math.round(partsMs);
    timingOut.store_order_unread_parts_rows = Array.isArray(parts) ? parts.length : 0;
    timingOut.store_order_unread_memory_hit = 0;
    if (err?.message) timingOut.store_order_unread_error = err.message.slice(0, 120);
  }
  if (err) return 0;
  return roomCount;
}

/** @deprecated 배지·허브는 `countOwnerStoreOrderMessengerUnreadForHubStore` 우선 */
export async function countOwnerStoreOrderMessengerUnread(
  sb: SupabaseClient<any>,
  ownerUserId: string
): Promise<number> {
  const uid = ownerUserId.trim();
  if (!uid) return 0;
  const { data: storeRow } = await sb.from("stores").select("id").eq("owner_user_id", uid).limit(1).maybeSingle();
  const hubStoreId = trimText((storeRow as { id?: unknown } | null)?.id);
  if (!hubStoreId) return 0;
  return countOwnerStoreOrderMessengerUnreadForHubStore(sb, uid, hubStoreId);
}

