import type { MessageKey } from "@/lib/i18n/messages";
import {
  MESSENGER_VIDEO_MAX_BYTES,
  MESSENGER_VIDEO_MAX_DURATION_MS,
} from "@/lib/community-messenger/upload/messenger-video-upload-policy";

export type MessengerRoomActionTranslate = (
  key: MessageKey,
  vars?: Record<string, string | number>
) => string;

/**
 * `jsonError("한글…", status, { code: "not_found" })` 처럼 내려올 때 클라이언트가 기계용 `code` 를 우선 쓰도록 한다.
 * (`json.error` 만 넘기면 `getMessengerRoomActionErrorMessage` 가 전부 기본 문구로 떨어짐)
 */
export function pickMessengerApiErrorField(json: { error?: unknown; code?: unknown }): string | undefined {
  const code = typeof json.code === "string" ? json.code.trim() : "";
  if (code) return code;
  const err = typeof json.error === "string" ? json.error.trim() : "";
  return err || undefined;
}

export function getMessengerRoomActionErrorMessage(
  error: string | undefined,
  t: MessengerRoomActionTranslate
): string {
  switch (error) {
    case "room_not_found":
      return t("nav_messenger_room_not_found");
    case "content_required":
      return t("nav_messenger_message_required");
    case "sticker_asset_invalid":
      return t("cm_ui_sticker_assets_missing");
    case "composer_busy":
      return t("nav_messenger_action_failed");
    case "room_blocked":
      return t("nav_messenger_room_blocked_error");
    case "room_archived":
      return t("nav_messenger_room_archived_error");
    case "room_readonly":
      return t("nav_messenger_room_readonly_error");
    case "friend_required":
      return t("nav_messenger_friend_required");
    case "blocked_target":
      return t("cm_social_blocked_message_denied");
    case "rejected_by_peer":
      return t("cm_social_rejected_message_denied");
    case "PHONE_VERIFICATION_REQUIRED":
      return t("auth_phone_gate_unverified_title");
    case "invalid_target":
      return t("nav_messenger_invalid_target");
    case "members_required":
      return t("nav_messenger_members_required");
    case "target_not_found":
      return t("nav_messenger_target_not_found");
    case "invalid_role":
      return t("nav_messenger_invalid_role");
    case "owner_immutable":
      return t("nav_messenger_owner_immutable");
    case "same_owner":
      return t("nav_messenger_same_owner");
    case "cannot_kick_admin":
      return t("nav_messenger_cannot_kick_admin");
    /** 모임 방은 모임이 멤버·설정을 관리 — 일반 실패 문구 대신 이유 안내 (모임 R3 U-14) */
    case "moim_room_membership_managed_by_moim":
      return t("moim_err_moim_room_membership_managed_by_moim");
    case "moim_room_settings_managed_by_moim":
      return t("moim_err_moim_room_settings_managed_by_moim");
    case "moim_room_owner_immutable":
      return t("moim_err_moim_room_owner_immutable");
    case "moim_room_create_requires_moim":
      return t("moim_err_moim_room_create_requires_moim");
    case "self_kick_forbidden":
      return t("nav_messenger_self_kick_forbidden");
    case "not_group_room":
      return t("nav_messenger_group_only");
    case "not_open_group_room":
      return t("nav_messenger_open_group_feature_only");
    case "password_required":
      return t("nav_messenger_password_required");
    case "alias_name_required":
      return t("nav_messenger_alias_name_required");
    case "password_too_short":
      return t("nav_messenger_password_too_short");
    case "password_too_long":
      return t("nav_messenger_password_too_long");
    case "password_locked":
      return t("nav_messenger_password_locked");
    case "invalid_password":
      return t("nav_messenger_invalid_password");
    case "room_full":
      return t("nav_messenger_room_full");
    case "owner_cannot_leave":
      return t("nav_messenger_owner_cannot_leave");
    case "store_owner_cannot_leave":
      return t("nav_messenger_store_owner_cannot_leave");
    case "room_unavailable":
      return t("nav_messenger_room_unavailable");
    case "trade_product_chat_unlinked":
      return t("nav_messenger_product_trade_bridge_not_found");
    case "trade_not_counterpart":
      return t("nav_messenger_trade_not_counterpart");
    case "trade_viewer_left_as_seller":
    case "trade_viewer_left_as_buyer":
      return t("nav_messenger_trade_viewer_left");
    case "trade_seller_closed_buyer_blocked":
      return t("nav_messenger_trade_seller_closed");
    case "trade_chat_mode_locked":
      return t("nav_messenger_trade_chat_locked");
    case "trade_flow_not_chatting":
      return t("nav_messenger_trade_flow_not_chatting");
    // NEW-12: 서버가 코드 그대로 반환 → 매퍼가 정확한 문구로 변환.
    case "trade_seller_closed":
      return t("nav_messenger_trade_seller_closed");
    case "trade_sender_left":
      return t("nav_messenger_trade_viewer_left");
    // 거래 활동 제한(채팅) — 관리자 조치 (거래 Admin 설계 v2 §C-5)
    case "trade_restricted":
      return t("nav_messenger_trade_restricted");
    // telRING 채팅 이용 제한 — 관리자 조치 (Owner 2026-12-02)
    case "chat_restricted":
      return t("nav_messenger_chat_restricted");
    // CHAT-01: 완료/취소 주문 채팅 전송 차단 문구.
    case "store_order_chat_closed":
      return t("nav_messenger_store_order_chat_closed");
    case "peer_not_found":
      return t("nav_messenger_peer_not_found");
    case "forbidden":
      return t("nav_messenger_forbidden");
    /** 재감사 R5: 그룹 프로필 저장 검증(G7) 거절 사유 — 일반 문구 대신 이유 안내 */
    case "title_required":
      return t("nav_messenger_title_required");
    case "invalid_avatar_url":
      return t("cm_ui_group_photo_invalid");
    case "user_banned":
      return t("cm_ui_group_user_banned");
    case "room_deleted":
      return t("nav_messenger_room_deleted_error");
    case "group_deleted":
      return t("cm_ui_group_deleted_unavailable");
    case "delete_failed":
      return t("cm_ui_group_delete_failed");
    case "not_owner":
      return t("cm_ui_group_delete_owner_only");
    case "call_provider_not_configured":
      return t("nav_messenger_call_provider_not_ready");
    case "trade_chat_calls_disabled":
      return t("cm_ui_trade_post_calls_disabled");
    case "trade_chat_video_not_allowed":
      return t("cm_ui_trade_post_voice_only");
    case "trade_chat_call_friend_required_after_complete":
      return t("nav_messenger_friend_required");
    case "store_order_voice_messages_disabled":
      return t("cm_ui_store_order_voice_messages_disabled");
    case "store_order_voice_calls_disabled":
      return t("cm_ui_store_order_voice_calls_disabled");
    case "store_order_video_calls_disabled":
      return t("cm_ui_store_order_video_calls_disabled");
    case "call_session_start_failed":
    case "call_session_participants_insert_failed":
      return t("nav_messenger_call_start_failed");
    case "messenger_storage_unavailable":
      return t("nav_messenger_storage_unavailable");
    case "messenger_migration_required":
    case "migration_required":
      return t("nav_messenger_migration_required");
    case "file_too_large":
      return t("nav_messenger_file_too_large");
    case "file_too_small":
      return t("nav_messenger_file_too_small");
    case "unsupported_audio":
      return t("nav_messenger_voice_unsupported");
    case "unsupported_image":
      return t("nav_messenger_unsupported_image");
    case "too_many_images":
      return t("nav_messenger_too_many_images");
    case "video_too_long":
      return t("cm_ui_video_too_long", { minutes: Math.round(MESSENGER_VIDEO_MAX_DURATION_MS / 60_000) });
    case "video_too_large":
      return t("cm_ui_video_too_large", { mb: Math.round(MESSENGER_VIDEO_MAX_BYTES / (1024 * 1024)) });
    case "unsupported_video":
      return t("cm_ui_video_unsupported");
    case "video_read_failed":
    case "video_prepare_failed":
      return t("cm_ui_video_load_failed");
    case "video_unavailable":
      return t("cm_ui_video_unavailable");
    case "unsupported_file":
    case "blocked_file_type":
    case "file_type_mismatch":
      return t("nav_messenger_unsupported_file");
    case "file_required":
    case "multipart_required":
      return t("nav_messenger_file_required");
    case "upload_failed":
    case "server_config":
      return t("nav_messenger_voice_upload_failed");
    case "message_send_unavailable":
      return t("nav_messenger_send_unavailable");
    /** 감사 D-7: 일시 오류가 아닌 RPC 거절(권한·제약 위반 등, 400) — 「잠시 후 다시 시도」가 아니라 보낼 수 없음 */
    case "message_send_rejected":
      return t("nav_trade_cannot_send_message");
    case "message_send_failed":
    case "unread_update_failed":
    case "community_messenger_sticker_rate_limited":
      return t("nav_messenger_action_failed");
    case "not_found":
      return t("nav_messenger_message_not_found");
    case "reply_target_not_found":
      return t("nav_messenger_reply_target_not_found");
    case "reply_target_invalid":
      return t("nav_messenger_reply_target_invalid");
    case "bad_request":
      return t("nav_messenger_bad_request");
    case "reaction_failed":
      return t("nav_messenger_reaction_failed");
    case "unsupported_type":
      return t("nav_messenger_message_type_delete_unsupported");
    case "delete_failed":
      return t("nav_messenger_message_delete_failed");
    case "edit_failed":
      return t("nav_messenger_message_edit_failed");
    default:
      return t("nav_messenger_action_failed");
  }
}
