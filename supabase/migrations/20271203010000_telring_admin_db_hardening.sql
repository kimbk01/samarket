-- telRING 최종 감사 4단계 — DB 보강 (Owner 「4단계 DB 보강 진행해라」 2026-12-03)
-- docs/audit/telring-final-audit-2026-12-02.md §2 4단계 · A8 · A9 · A10 · B8
--
-- A8  admin_apply_chat_ban      : 같은 회원 잠금 → 유효 제한 확인 → 넣기 (동시 요청에도 유효 제한 1건)
-- A9  admin_cm_report_settle    : 신고 처리 + 메시지 숨김 + 방 정지 + 채팅 이용 제한을 한 트랜잭션 (전부 성공 또는 전부 취소)
-- A10 admin_cm_delete_private_group : 관리자 방 삭제 = 앱 방장 삭제와 같은 처리 (초대 링크 닫기 · 대기 참여 요청 거절)
-- A10′ admin_cm_restore_private_group : 삭제 복구 = 삭제 때 닫은 초대 링크·거절한 대기 요청을 되돌림
-- B8  색인 2개는 쓰기 잠금이 없도록 트랜잭션 밖 CONCURRENTLY 로 — 20271203010100 파일
-- 모두 service_role 전용. 감사 기록·방 갱신 신호·알림은 커밋 뒤 앱이 남긴다 (기존과 같음).

-- ── A8 ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_apply_chat_ban(
  p_user_id uuid,
  p_end_at timestamptz,
  p_reason text,
  p_actor_id uuid,
  p_source_report_id uuid DEFAULT NULL,
  p_source_report_kind text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'member_not_found');
  END IF;
  -- 같은 회원에 대한 동시 제한을 한 줄로 세운다 (트랜잭션 끝에 풀림)
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_ban:' || p_user_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.sanctions s
    WHERE s.user_id = p_user_id
      AND s.sanction_type = 'chat_ban'
      AND s.scope = 'platform'
      AND s.revoked_at IS NULL
      AND (s.end_at IS NULL OR s.end_at > now())
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_restricted');
  END IF;
  INSERT INTO public.sanctions (
    user_id, sanction_type, scope, start_at, end_at, reason, created_by, source_report_id, source_report_kind
  ) VALUES (
    p_user_id, 'chat_ban', 'platform', now(), p_end_at, p_reason, p_actor_id, p_source_report_id, p_source_report_kind
  )
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'end_at', p_end_at);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_apply_chat_ban(uuid, timestamptz, text, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_apply_chat_ban(uuid, timestamptz, text, uuid, uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_apply_chat_ban(uuid, timestamptz, text, uuid, uuid, text) TO service_role;

-- ── A9 ─────────────────────────────────────────────────────────────
-- 앱이 사전 검사(전이 규칙·모임 방·대상 회원)를 끝낸 뒤 부른다. 여기서는 잠금 + 쓰기만, 하나라도 실패하면 전부 되돌린다.
CREATE OR REPLACE FUNCTION public.admin_cm_report_settle(
  p_report_id uuid,
  p_expected_status text,
  p_next_status text,
  p_admin_id uuid,
  p_reason text,
  p_hide_message boolean DEFAULT false,
  p_block_room boolean DEFAULT false,
  p_ban_user_id uuid DEFAULT NULL,
  p_ban_end_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_report public.community_messenger_reports%rowtype;
  v_room record;
  v_now timestamptz := now();
  v_hidden boolean := false;
  v_blocked boolean := false;
  v_room_before jsonb := NULL;
  v_ban jsonb := NULL;
  v_ban_id uuid := NULL;
  v_ban_already boolean := false;
BEGIN
  SELECT * INTO v_report FROM public.community_messenger_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'report_not_found');
  END IF;
  IF v_report.status IS DISTINCT FROM p_expected_status THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_state');
  END IF;

  BEGIN
    UPDATE public.community_messenger_reports
    SET status = p_next_status,
        admin_note = p_reason,
        assigned_admin_id = p_admin_id,
        handled_at = v_now,
        updated_at = v_now
    WHERE id = p_report_id;

    IF p_hide_message THEN
      IF v_report.message_id IS NULL OR v_report.room_id IS NULL THEN
        RAISE EXCEPTION 'report_has_no_message';
      END IF;
      UPDATE public.community_messenger_messages
      SET is_hidden_by_admin = true
      WHERE id = v_report.message_id AND room_id = v_report.room_id AND is_hidden_by_admin = false;
      v_hidden := FOUND;
      IF NOT v_hidden AND NOT EXISTS (
        SELECT 1 FROM public.community_messenger_messages WHERE id = v_report.message_id AND room_id = v_report.room_id
      ) THEN
        RAISE EXCEPTION 'message_not_found';
      END IF;
    END IF;

    IF p_block_room THEN
      IF v_report.room_id IS NULL THEN
        RAISE EXCEPTION 'report_has_no_room';
      END IF;
      SELECT id, room_status, is_readonly, owner_domain, deleted_at, moderated_by, moderated_at, admin_note
      INTO v_room
      FROM public.community_messenger_rooms WHERE id = v_report.room_id FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'room_not_found';
      END IF;
      IF v_room.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'room_deleted';
      END IF;
      IF v_room.owner_domain = 'moim' THEN
        RAISE EXCEPTION 'moim_room_managed_by_moim';
      END IF;
      v_room_before := jsonb_build_object(
        'room_status', v_room.room_status, 'is_readonly', v_room.is_readonly, 'admin_note', v_room.admin_note,
        'moderated_by', v_room.moderated_by, 'moderated_at', v_room.moderated_at
      );
      IF v_room.room_status IS DISTINCT FROM 'blocked' THEN
        UPDATE public.community_messenger_rooms
        SET room_status = 'blocked', moderated_by = p_admin_id, moderated_at = v_now, updated_at = v_now
        WHERE id = v_report.room_id;
        v_blocked := true;
      END IF;
    END IF;

    IF p_ban_user_id IS NOT NULL THEN
      v_ban := public.admin_apply_chat_ban(p_ban_user_id, p_ban_end_at, p_reason, p_admin_id, p_report_id, 'messenger');
      IF coalesce((v_ban->>'ok')::boolean, false) THEN
        v_ban_id := (v_ban->>'id')::uuid;
      ELSIF v_ban->>'error' = 'already_restricted' THEN
        v_ban_already := true;
      ELSE
        RAISE EXCEPTION '%', coalesce(v_ban->>'error', 'chat_ban_failed');
      END IF;
    END IF;
  EXCEPTION WHEN raise_exception THEN
    -- 이 블록의 쓰기(신고 상태 포함)는 모두 되돌려진다
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'before', jsonb_build_object(
      'status', v_report.status, 'admin_note', v_report.admin_note,
      'assigned_admin_id', v_report.assigned_admin_id, 'handled_at', v_report.handled_at,
      'room_id', v_report.room_id, 'message_id', v_report.message_id
    ),
    'handled_at', v_now,
    'message_hidden', v_hidden,
    'room_blocked', v_blocked,
    'room_before', v_room_before,
    'chat_ban_id', v_ban_id,
    'chat_ban_already', v_ban_already
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_cm_report_settle(uuid, text, text, uuid, text, boolean, boolean, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_cm_report_settle(uuid, text, text, uuid, text, boolean, boolean, uuid, timestamptz) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cm_report_settle(uuid, text, text, uuid, text, boolean, boolean, uuid, timestamptz) TO service_role;

-- ── A10 ────────────────────────────────────────────────────────────
-- 앱 방장 삭제(community_messenger_delete_private_group)와 같은 처리 — 방장 확인 대신 관리자(앱이 권한 확인), 모임 방 제외.
CREATE OR REPLACE FUNCTION public.admin_cm_delete_private_group(
  p_room_id uuid,
  p_admin_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_room record;
  v_now timestamptz := now();
BEGIN
  SELECT id, room_type, chat_domain, owner_domain, deleted_at
  INTO v_room
  FROM public.community_messenger_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_not_found');
  END IF;
  IF v_room.owner_domain = 'moim' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'moim_room_managed_by_moim');
  END IF;
  IF v_room.room_type IS DISTINCT FROM 'private_group' OR coalesce(nullif(v_room.chat_domain, ''), 'group') <> 'group' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_delete_not_allowed');
  END IF;
  IF v_room.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_state');
  END IF;
  -- 미처리 신고가 있으면 삭제하지 않는다 (확인과 삭제를 같은 잠금 안에서)
  IF EXISTS (
    SELECT 1 FROM public.community_messenger_reports
    WHERE room_id = p_room_id AND status IN ('received', 'reviewing')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_has_open_reports');
  END IF;

  UPDATE public.community_messenger_rooms
  SET deleted_at = v_now, deleted_by = p_admin_id, updated_at = v_now
  WHERE id = p_room_id AND deleted_at IS NULL;

  UPDATE public.community_messenger_group_invite_links
  SET revoked_at = coalesce(revoked_at, v_now), updated_at = v_now
  WHERE room_id = p_room_id AND revoked_at IS NULL;

  UPDATE public.community_messenger_group_join_requests
  SET status = 'rejected', decided_at = coalesce(decided_at, v_now), decided_by = coalesce(decided_by, p_admin_id), updated_at = v_now
  WHERE room_id = p_room_id AND status = 'pending';

  RETURN jsonb_build_object('ok', true, 'deleted_at', v_now);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_cm_delete_private_group(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_cm_delete_private_group(uuid, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cm_delete_private_group(uuid, uuid) TO service_role;

-- ── A10′ ───────────────────────────────────────────────────────────
-- 삭제 복구: 삭제 시각(deleted_at)과 같은 시각에 닫힌 초대 링크·거절된 대기 요청만 되돌린다 (그 전에 닫힌 것은 그대로).
CREATE OR REPLACE FUNCTION public.admin_cm_restore_private_group(
  p_room_id uuid,
  p_expected_deleted_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_room record;
  v_links int := 0;
  v_requests int := 0;
BEGIN
  SELECT id, owner_domain, deleted_at, deleted_by INTO v_room
  FROM public.community_messenger_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_not_found');
  END IF;
  IF v_room.owner_domain = 'moim' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'moim_room_managed_by_moim');
  END IF;
  IF v_room.deleted_at IS NULL OR v_room.deleted_at IS DISTINCT FROM p_expected_deleted_at THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_state');
  END IF;

  UPDATE public.community_messenger_rooms
  SET deleted_at = NULL, deleted_by = NULL, updated_at = now()
  WHERE id = p_room_id;

  UPDATE public.community_messenger_group_invite_links
  SET revoked_at = NULL, updated_at = now()
  WHERE room_id = p_room_id AND revoked_at = v_room.deleted_at;
  GET DIAGNOSTICS v_links = ROW_COUNT;

  UPDATE public.community_messenger_group_join_requests
  SET status = 'pending', decided_at = NULL, decided_by = NULL, updated_at = now()
  WHERE room_id = p_room_id AND status = 'rejected' AND decided_at = v_room.deleted_at
    AND decided_by IS NOT DISTINCT FROM v_room.deleted_by;
  GET DIAGNOSTICS v_requests = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'links_reopened', v_links, 'requests_reopened', v_requests);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_cm_restore_private_group(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_cm_restore_private_group(uuid, timestamptz) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cm_restore_private_group(uuid, timestamptz) TO service_role;
