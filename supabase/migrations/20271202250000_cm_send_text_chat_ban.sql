-- telRING 채팅 이용 제한 — 글 메시지 전송 RPC 에도 같은 검사 (2026-12-02 실기 FAIL 수정 · Owner 「수정·적용 진행」)
--
-- 원인: 글 메시지는 `community_messenger_send_text_message` RPC 로 바로 저장되어, 앱 서버 공통 전송 검사
--       (`assert-messenger-room-send-allowed.ts` 3-b) 의 채팅 이용 제한 검사를 거치지 않았다 (사진·파일 등만 막힘).
-- 수정: RPC 안에서 같은 조건으로 거절 — `sanctions` 의 sanction_type='chat_ban'·scope='platform'·revoked_at null·
--       (end_at null 또는 지금 이후). 배달 주문 방(chat_domain='store_order' 또는 store_orders 연결)은 제외.
--       오류 코드 `chat_restricted` (앱 문구 키 nav_messenger_chat_restricted 매퍼 기존).
--       같은 트랜잭션 안 조회라 Supabase 요청 수는 늘지 않는다 (요청 예산 6.0 유지).
-- 나머지 본문은 운영 현재 정의(2026-12-02 pg_get_functiondef)와 같다.

CREATE OR REPLACE FUNCTION public.community_messenger_send_text_message(p_room_id uuid, p_sender_id uuid, p_content text, p_client_message_id text DEFAULT NULL::text, p_created_at timestamp with time zone DEFAULT now(), p_reply_to_message_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_room public.community_messenger_rooms%rowtype;
  v_msg public.community_messenger_messages%rowtype;
  v_existing_id uuid;
  v_trim_client text;
  v_meta jsonb;
  v_recipients jsonb;
  v_pc_seller uuid;
  v_pc_buyer uuid;
  v_seller_left timestamptz;
  v_buyer_left timestamptz;
  v_pc_flow text;
  v_pc_mode text;
  v_reply_row public.community_messenger_messages%rowtype;
  v_reply_preview text;
  v_reply_type text;
  v_reply_label text;
  v_reply_sender uuid;
  v_is_group boolean;
BEGIN
  IF (SELECT auth.role()) <> 'service_role' THEN
    IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_sender_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
  END IF;

  IF p_content IS NULL OR length(trim(p_content)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'content_required');
  END IF;

  SELECT r.*
    INTO v_room
  FROM public.community_messenger_rooms r
  INNER JOIN public.community_messenger_participants p
    ON p.room_id = r.id AND p.user_id = p_sender_id
  WHERE r.id = p_room_id
    AND (
      (
        r.room_type IN ('private_group', 'open_group')
        AND p.left_at IS NULL
        AND NOT COALESCE(public.cm_group_is_user_banned(r.id, p_sender_id), false)
      )
      OR r.room_type IS DISTINCT FROM 'private_group'
         AND r.room_type IS DISTINCT FROM 'open_group'
    );

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_not_found');
  END IF;

  v_is_group := v_room.room_type IN ('private_group', 'open_group');

  IF v_room.room_status = 'blocked' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_blocked');
  END IF;
  IF v_room.room_status = 'archived' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_archived');
  END IF;
  IF v_room.is_readonly THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_readonly');
  END IF;

  IF public.cm_store_order_room_is_terminal(p_room_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'store_order_chat_closed');
  END IF;

  IF to_regclass('public.product_chats') IS NOT NULL THEN
    SELECT
      pc.seller_id,
      pc.buyer_id,
      pc.seller_left_at,
      pc.buyer_left_at,
      lower(coalesce(nullif(trim(pc.trade_flow_status::text), ''), 'chatting')),
      lower(coalesce(nullif(trim(pc.chat_mode::text), ''), 'open'))
    INTO v_pc_seller, v_pc_buyer, v_seller_left, v_buyer_left, v_pc_flow, v_pc_mode
    FROM public.product_chats pc
    WHERE pc.community_messenger_room_id = p_room_id
    LIMIT 1;

    IF v_pc_seller IS NOT NULL THEN
      IF v_pc_mode IN ('limited', 'readonly') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'trade_chat_mode_locked');
      END IF;
      IF coalesce(v_pc_flow, 'chatting') <> 'chatting' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'trade_flow_not_chatting');
      END IF;
      IF p_sender_id = v_pc_seller AND v_seller_left IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'trade_sender_left');
      END IF;
      IF p_sender_id = v_pc_buyer AND v_buyer_left IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'trade_sender_left');
      END IF;
      IF p_sender_id = v_pc_buyer AND v_seller_left IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'trade_seller_closed');
      END IF;
    END IF;
  END IF;

  v_reply_preview := '';
  v_reply_type := '';
  v_reply_label := '';
  IF p_reply_to_message_id IS NOT NULL THEN
    SELECT m.* INTO v_reply_row
    FROM public.community_messenger_messages m
    WHERE m.id = p_reply_to_message_id
      AND m.room_id = p_room_id
      AND m.deleted_at IS NULL
    LIMIT 1;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'reply_target_not_found');
    END IF;
    IF v_reply_row.message_type = 'system' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'reply_target_invalid');
    END IF;
    v_reply_type := coalesce(nullif(trim(v_reply_row.message_type), ''), 'text');
    v_reply_sender := v_reply_row.sender_id;
    IF v_reply_sender IS NOT NULL THEN
      SELECT coalesce(nullif(trim(pr.nickname), ''), nullif(trim(pr.username), ''), '사용자')
        INTO v_reply_label
      FROM public.profiles pr
      WHERE pr.id = v_reply_sender;
    ELSE
      v_reply_label := '시스템';
    END IF;
    IF v_reply_label IS NULL THEN
      v_reply_label := '사용자';
    END IF;
    IF v_reply_row.deleted_for_everyone_at IS NOT NULL THEN
      v_reply_preview := '삭제된 메시지';
    ELSIF v_reply_type = 'text' THEN
      v_reply_preview := left(trim(coalesce(v_reply_row.content, '')), 280);
    ELSE
      v_reply_preview := '(' || v_reply_type || ')';
    END IF;
  END IF;

  v_trim_client := nullif(trim(p_client_message_id), '');

  IF v_trim_client IS NOT NULL THEN
    SELECT m.id
      INTO v_existing_id
    FROM public.community_messenger_messages m
    WHERE m.room_id = p_room_id
      AND m.sender_id = p_sender_id
      AND m.metadata->>'client_message_id' = v_trim_client
    ORDER BY m.created_at DESC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      SELECT * INTO v_msg FROM public.community_messenger_messages WHERE id = v_existing_id;

      IF v_is_group THEN
        SELECT coalesce(
          to_jsonb(coalesce(array_agg(user_id::text ORDER BY user_id), array[]::text[])),
          '[]'::jsonb
        )
          INTO v_recipients
        FROM public.community_messenger_participants
        WHERE room_id = p_room_id
          AND user_id <> p_sender_id
          AND left_at IS NULL
          AND NOT COALESCE(public.cm_group_is_user_banned(p_room_id, user_id), false);
      ELSE
        SELECT coalesce(
          to_jsonb(coalesce(array_agg(user_id::text ORDER BY user_id), array[]::text[])),
          '[]'::jsonb
        )
          INTO v_recipients
        FROM public.community_messenger_participants
        WHERE room_id = p_room_id AND user_id <> p_sender_id AND left_at IS NULL;
      END IF;

      RETURN jsonb_build_object(
        'ok', true,
        'deduped', true,
        'message', to_jsonb(v_msg),
        'recipient_user_ids', coalesce(v_recipients, '[]'::jsonb),
        'room_direct_key', to_jsonb(v_room.direct_key),
    'room_type', to_jsonb(v_room.room_type),
    'chat_domain', to_jsonb(v_room.chat_domain),
    'domain_identity', to_jsonb(v_room.domain_identity)
      );
    END IF;
  END IF;

  -- telRING 채팅 이용 제한 (관리자 제재) — 배달 주문 방 제외. 앱 서버 공통 검사 3-b 와 같은 조건.
  -- 같은 메시지 재전송(이미 저장된 client_message_id) 확인 뒤·새 저장 직전에 둔다 — 제한 전 저장된 메시지 재전송은 「이미 저장됨」으로 응답.
  IF EXISTS (
    SELECT 1
    FROM public.sanctions s
    WHERE s.user_id = p_sender_id
      AND s.sanction_type = 'chat_ban'
      AND s.scope = 'platform'
      AND s.revoked_at IS NULL
      AND (s.end_at IS NULL OR s.end_at > now())
  )
  AND v_room.chat_domain IS DISTINCT FROM 'store_order'
  AND NOT EXISTS (
    SELECT 1 FROM public.store_orders so WHERE so.community_messenger_room_id = p_room_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'chat_restricted');
  END IF;

  v_meta := CASE
    WHEN v_trim_client IS NOT NULL THEN jsonb_build_object('client_message_id', v_trim_client)
    ELSE '{}'::jsonb
  END;

  INSERT INTO public.community_messenger_messages (
    room_id,
    sender_id,
    message_type,
    content,
    metadata,
    created_at,
    reply_to_message_id,
    reply_preview_text,
    reply_preview_type,
    reply_sender_label_snapshot
  ) VALUES (
    p_room_id,
    p_sender_id,
    'text',
    trim(p_content),
    v_meta,
    p_created_at,
    CASE WHEN p_reply_to_message_id IS NOT NULL THEN p_reply_to_message_id ELSE NULL END,
    coalesce(v_reply_preview, ''),
    coalesce(v_reply_type, ''),
    coalesce(v_reply_label, '')
  )
  RETURNING * INTO v_msg;

  UPDATE public.community_messenger_rooms
  SET
    last_message = CASE WHEN p_created_at >= COALESCE(last_message_at, p_created_at) THEN trim(p_content) ELSE last_message END,
    last_message_at = GREATEST(COALESCE(last_message_at, p_created_at), p_created_at),
    last_message_type = CASE WHEN p_created_at >= COALESCE(last_message_at, p_created_at) THEN 'text' ELSE last_message_type END,
    updated_at = p_created_at
  WHERE id = p_room_id;

  UPDATE public.community_messenger_participants p
  SET
    unread_count = CASE
      WHEN p.user_id = p_sender_id THEN 0
      WHEN NOT COALESCE(public.cm_group_is_user_banned(p_room_id, p.user_id), false) THEN coalesce(p.unread_count, 0) + 1
      ELSE p.unread_count
    END,
    last_read_at = CASE
      WHEN p.user_id = p_sender_id THEN p_created_at
      ELSE p.last_read_at
    END,
    last_read_message_id = CASE
      WHEN p.user_id = p_sender_id THEN v_msg.id
      ELSE p.last_read_message_id
    END,
    is_archived = CASE
      WHEN p.user_id <> p_sender_id
        AND NOT coalesce(p.is_muted, false)
        AND p.blocked_hidden_at IS NULL
        AND p.declined_hidden_at IS NULL
        AND NOT COALESCE(public.cm_group_is_user_banned(p_room_id, p.user_id), false)
      THEN false
      ELSE p.is_archived
    END
  WHERE p.room_id = p_room_id
    AND (p.left_at IS NULL);

  IF v_is_group THEN
    SELECT coalesce(
      to_jsonb(coalesce(array_agg(user_id::text ORDER BY user_id), array[]::text[])),
      '[]'::jsonb
    )
      INTO v_recipients
    FROM public.community_messenger_participants
    WHERE room_id = p_room_id
      AND user_id <> p_sender_id
      AND left_at IS NULL
      AND NOT COALESCE(public.cm_group_is_user_banned(p_room_id, user_id), false);
  ELSE
    SELECT coalesce(
      to_jsonb(coalesce(array_agg(user_id::text ORDER BY user_id), array[]::text[])),
      '[]'::jsonb
    )
      INTO v_recipients
    FROM public.community_messenger_participants
    WHERE room_id = p_room_id AND user_id <> p_sender_id AND left_at IS NULL;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'deduped', false,
    'message', to_jsonb(v_msg),
    'recipient_user_ids', coalesce(v_recipients, '[]'::jsonb),
    'room_direct_key', to_jsonb(v_room.direct_key),
    'room_type', to_jsonb(v_room.room_type),
    'chat_domain', to_jsonb(v_room.chat_domain),
    'domain_identity', to_jsonb(v_room.domain_identity)
  );
EXCEPTION
  WHEN unique_violation THEN
    IF v_trim_client IS NOT NULL THEN
      SELECT * INTO v_msg
      FROM public.community_messenger_messages m
      WHERE m.room_id = p_room_id
        AND m.sender_id = p_sender_id
        AND m.metadata->>'client_message_id' = v_trim_client
      ORDER BY m.created_at DESC
      LIMIT 1;
      IF FOUND THEN
        IF v_is_group THEN
          SELECT coalesce(
            to_jsonb(coalesce(array_agg(user_id::text ORDER BY user_id), array[]::text[])),
            '[]'::jsonb
          )
            INTO v_recipients
          FROM public.community_messenger_participants
          WHERE room_id = p_room_id
            AND user_id <> p_sender_id
            AND left_at IS NULL
            AND NOT COALESCE(public.cm_group_is_user_banned(p_room_id, user_id), false);
        ELSE
          SELECT coalesce(
            to_jsonb(coalesce(array_agg(user_id::text ORDER BY user_id), array[]::text[])),
            '[]'::jsonb
          )
            INTO v_recipients
          FROM public.community_messenger_participants
          WHERE room_id = p_room_id AND user_id <> p_sender_id AND left_at IS NULL;
        END IF;
        RETURN jsonb_build_object(
          'ok', true,
          'deduped', true,
          'message', to_jsonb(v_msg),
          'recipient_user_ids', coalesce(v_recipients, '[]'::jsonb),
          'room_direct_key', to_jsonb(v_room.direct_key),
    'room_type', to_jsonb(v_room.room_type),
    'chat_domain', to_jsonb(v_room.chat_domain),
    'domain_identity', to_jsonb(v_room.domain_identity)
        );
      END IF;
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'unique_violation');
END;
$function$;
