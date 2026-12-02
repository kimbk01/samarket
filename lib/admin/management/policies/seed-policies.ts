import type { EntityActionPolicy } from "../entity-action-policy";

/**
 * Trade listing (posts-management) policy adapter.
 * Soft moderation via confirmAndApplyBulkAdminPostStatus (ONE confirm for N).
 * Hard DB delete via POST /api/admin/posts/bulk-delete with row eligibility.
 */
export const TRADE_POST_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "trade_post",
  canDelete: true,
  deleteMode: "HARD_DELETE",
  canHide: true,
  canRestore: true,
  canSoftDelete: true,
  canChangeStatus: true,
  allowedBulkActions: ["restore", "hide", "soft_delete", "hard_delete"],
  hardDeleteAvailable: true,
  softMutationOwner: "confirmAndApplyBulkAdminPostStatus→updatePostStatusAdmin(status=deleted)",
  hardMutationOwner: "POST /api/admin/posts/bulk-delete (eligibility-gated)",
  softConfirmMode: "danger_confirm",
  hardConfirmMode: "strong_danger_confirm",
};

/**
 * Member list bulk — Owner FULL SSOT (2026-10).
 * Mutations go through existing /moderation and /delete APIs via AdminMemberListBulkBar
 * (not a generic wipe). Hard purge requires strong confirm + per-id results.
 */
export const MEMBER_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "member",
  canDelete: true,
  deleteMode: "HARD_DELETE",
  canHide: false,
  canRestore: true,
  canSoftDelete: true,
  canChangeStatus: true,
  allowedBulkActions: ["change_status", "restore", "soft_delete", "hard_delete"],
  hardDeleteAvailable: true,
  softMutationOwner: "POST /api/admin/users/:id/delete?mode=withdraw",
  hardMutationOwner: "POST /api/admin/users/:id/delete?mode=purge",
  softConfirmMode: "danger_confirm",
  hardConfirmMode: "strong_danger_confirm",
};

/** Store — finance/order dependency; no list hard wipe. */
export const STORE_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "store",
  canDelete: false,
  deleteMode: "BLOCKED",
  canHide: false,
  canRestore: false,
  canSoftDelete: false,
  canChangeStatus: true,
  allowedBulkActions: [],
  hardDeleteAvailable: false,
  softMutationOwner: null,
  hardMutationOwner: null,
  softConfirmMode: "blocked",
  hardConfirmMode: "blocked",
};

export const ORDER_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "store_order",
  canDelete: false,
  deleteMode: "STATUS_ONLY",
  canHide: false,
  canRestore: false,
  canSoftDelete: false,
  canChangeStatus: true,
  allowedBulkActions: ["cancel"],
  hardDeleteAvailable: false,
  softMutationOwner: null,
  /** B2: POST /api/admin/store-orders/bulk-delete returns 410 — finance/gift boundary. */
  hardMutationOwner: null,
  softConfirmMode: "blocked",
  hardConfirmMode: "blocked",
};

export const SETTLEMENT_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "settlement",
  canDelete: false,
  deleteMode: "BLOCKED",
  canHide: false,
  canRestore: false,
  canSoftDelete: false,
  canChangeStatus: false,
  allowedBulkActions: [],
  hardDeleteAvailable: false,
  softMutationOwner: null,
  hardMutationOwner: null,
  softConfirmMode: "blocked",
  hardConfirmMode: "blocked",
};

/**
 * Community post — soft status via PATCH; hard DB delete via engine bulk-delete.
 * status=deleted is soft (not hard wipe).
 */
export const COMMUNITY_POST_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "community_post",
  canDelete: true,
  deleteMode: "HARD_DELETE",
  canHide: true,
  canRestore: true,
  canSoftDelete: true,
  canChangeStatus: true,
  allowedBulkActions: ["hide", "restore", "soft_delete", "hard_delete"],
  hardDeleteAvailable: true,
  softMutationOwner: "PATCH /api/admin/community/engine/posts/:id {status}",
  hardMutationOwner: "POST /api/admin/community/engine/posts/bulk-delete",
  softConfirmMode: "danger_confirm",
  hardConfirmMode: "strong_danger_confirm",
};

/**
 * Community comment — 목록·일괄 「삭제」는 상태 변경(soft, 복구 가능). 일괄 = 서버 1회 POST …/comments/bulk.
 * 영구 삭제(hard)는 상세 시트에서 1건씩만(최고 관리자 · L3) — 일괄 영구 삭제 없음:
 * `allowedBulkActions` 에 hard_delete 를 넣지 않아 `isBulkActionAllowed(…, "hard_delete")` 는 false.
 * (정보 공유 어드민 3단계 설계 §4-3 C4 · §5-4 「댓글」 시트 영구 삭제(위험 L3))
 */
export const COMMUNITY_COMMENT_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "community_comment",
  canDelete: true,
  deleteMode: "SOFT_DELETE",
  canHide: true,
  canRestore: true,
  canSoftDelete: true,
  canChangeStatus: true,
  allowedBulkActions: ["hide", "restore", "soft_delete"],
  hardDeleteAvailable: true,
  softMutationOwner: "PATCH /api/admin/community/engine/comments/:id {status} · POST /api/admin/community/engine/comments/bulk",
  hardMutationOwner: "POST /api/admin/community/engine/comments/:id/hard-delete",
  softConfirmMode: "danger_confirm",
  hardConfirmMode: "strong_danger_confirm",
};

/**
 * Chat room list — hide is Admin personal/session list filter only (not room lifecycle).
 * Legacy trade storage: POST /api/admin/chat/rooms/bulk-delete (chat_rooms|product_chats).
 * CM (community_messenger_rooms): B4 soft tombstone via Data Reset SSOT (chat-reset-policy);
 * Prelaunch Reset redirects to /admin/system/data-reset (not a separate CM hard-wipe owner).
 */
export const CHAT_ROOM_ENTITY_ACTION_POLICY: EntityActionPolicy = {
  entityKind: "chat_room",
  canDelete: true,
  deleteMode: "HARD_DELETE",
  canHide: true,
  canRestore: false,
  canSoftDelete: false,
  canChangeStatus: true,
  allowedBulkActions: ["hide", "hard_delete"],
  hardDeleteAvailable: true,
  softMutationOwner: "AdminChatListPage listHiddenIds (session UI filter only)",
  hardMutationOwner:
    "POST /api/admin/chat/rooms/bulk-delete (legacy chat_rooms|product_chats) · CM = soft tombstone (lib/admin/data-reset/chat-reset-policy)",
  softConfirmMode: "danger_confirm",
  hardConfirmMode: "strong_danger_confirm",
};
