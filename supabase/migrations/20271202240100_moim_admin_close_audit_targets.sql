-- 정보 공유 단독 운영 4단계 (설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C12·C14·C15 · §5-4 「모임 목록·상세」)
-- 1) 어드민 「모임 종료」 (위험 L2 · 사유 필수 · 낙관적 잠금 409)
--    모임장 종료 `moim_close` 는 `moim_actor_can(…,'close')` 로 모임 역할을 요구해 관리자가 쓸 수 없다(운영 정의 2026-12-02 확인).
--    상태 전이는 `moim_close` 와 같다: status active → closed · closed_at = now() · 함께 취소되는 일정 정리(`moim__close_cleanup`) ·
--    모임 방 읽기 전용(`moim__rooms_set_locked`, `moim_admin_delete` 와 같은 함수) · 받을 사람 = 지금 활동 멤버 전원.
--    기록은 다른 어드민 조치와 같은 `moim__admin_log` (moim_events actor_kind admin + audit_logs `moim.admin_closed`).
-- 2) 운영 기록 대상 유형 helper 에 모임(`moim`)·포인트 정책(`community_point_policy`·`point_event_policy`·`point_probability_rule`) 추가
--    (lib/admin/community-admin/community-admin-read-contract.ts `COMMUNITY_AUDIT_TARGET_TYPES` 와 같은 목록 — 운영 통계 「관리자 조치」 수).
-- 3) 관리자 수동 포인트 지급·회수 회원 알림 항목 소리 키 시드 (아래 3절).

create or replace function public.moim_admin_close(p_admin uuid, p_moim uuid, p_reason text, p_expected_updated_at timestamptz)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_reason text := public.moim__admin_reason(p_reason);
  v_m record;
  v_cancelled jsonb;
  v_updated timestamptz;
begin
  select * into v_m from public.moims where id = p_moim for update;
  if not found then perform public.moim__fail('moim_not_found'); end if;
  -- another admin (or the host) changed the group after the screen read it → 409
  if p_expected_updated_at is null or v_m.updated_at <> p_expected_updated_at then perform public.moim__fail('moim_conflict'); end if;
  if v_m.status = 'deleted' then perform public.moim__fail('moim_deleted'); end if;
  if v_m.status = 'closed' then perform public.moim__fail('moim_closed'); end if;
  update public.moims set status = 'closed', closed_at = now(), updated_at = now() where id = p_moim
  returning updated_at into v_updated;
  v_cancelled := public.moim__close_cleanup(p_moim);
  perform public.moim__rooms_set_locked(p_moim, true);
  perform public.moim__admin_log(p_moim, p_admin, 'admin_closed', p_moim, v_reason,
    jsonb_build_object('status', v_m.status), jsonb_build_object('status', 'closed'));
  return jsonb_build_object('ok', true, 'name', v_m.name, 'updated_at', v_updated, 'moim_status', 'closed',
    'notify_user_ids', public.moim__active_member_ids(p_moim), 'cancelled_schedules', v_cancelled);
end
$function$;

revoke all on function public.moim_admin_close(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.moim_admin_close(uuid, uuid, text, timestamptz) to service_role;

create or replace function public.admin_community_is_audit_target(p_target_type text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_target_type, '') in (
           'community_post', 'community_comment', 'community_report',
           'community_sanction', 'sanction', 'community_topic', 'community_section',
           'community_settings', 'point_promotion_order', 'community_promotion_order',
           'user_points', 'point_charge_request', 'community_notice',
           'moim', 'community_point_policy', 'point_event_policy', 'point_probability_rule'
         )
      or coalesce(p_target_type, '') like 'community\_import%';
$$;

revoke all on function public.admin_community_is_audit_target(text) from public, anon, authenticated;
grant execute on function public.admin_community_is_audit_target(text) to service_role;

-- 3) 정보 공유 4단계 C15 — 관리자 수동 포인트 지급·회수 회원 알림(kind user_point_admin_credit·user_point_admin_debit) 항목 소리 키.
--    20271104160000 과 같은 방식: 채널·음원·볼륨·반복·간격·진동 = 회원 포인트 충전 승인(settlement_charge_approved) 운영 값 복사.
--    이미 있으면 건드리지 않는다(재실행 안전). TS 짝: notification-item-sound-seeds.ts · notification-item-registry.ts (user_point_admin_adjusted)
--    롤백: DELETE FROM public.notification_sound_mappings WHERE event_key = 'item_user_point_admin_adjusted';
--          DELETE FROM public.notification_sound_events WHERE event_key = 'item_user_point_admin_adjusted';
WITH seeds(event_key, label_ko, label_en, domain, audience, channel_from, mapping_from) AS (
  VALUES
  ('item_user_point_admin_adjusted', '관리자 포인트 지급·회수', 'Points by admin', 'settlement', 'user', 'settlement_charge_approved', 'settlement_charge_approved')
)
INSERT INTO public.notification_sound_events (
  event_key, label_ko, label_en, domain, audience, direction, default_asset_id, fallback_event_key,
  android_channel_id, ios_sound_name, vibration_enabled, priority, can_room_mute, enabled, legacy_source
)
SELECT
  s.event_key, s.label_ko, s.label_en, s.domain, s.audience, 'inbound', m.default_asset_id, s.mapping_from,
  c.android_channel_id, m.ios_sound_name, m.vibration_enabled, m.priority, m.can_room_mute, true, NULL
FROM seeds s
JOIN public.notification_sound_events c ON c.event_key = s.channel_from
JOIN public.notification_sound_events m ON m.event_key = s.mapping_from
WHERE NOT EXISTS (SELECT 1 FROM public.notification_sound_events e WHERE e.event_key = s.event_key);

WITH seeds(event_key, mapping_from) AS (
  VALUES
  ('item_user_point_admin_adjusted', 'settlement_charge_approved')
)
INSERT INTO public.notification_sound_mappings (
  event_key, asset_id, use_device_default, volume, repeat_count, cooldown_seconds, vibration_enabled, priority, enabled
)
SELECT s.event_key, src.asset_id, src.use_device_default, src.volume, src.repeat_count, src.cooldown_seconds,
  src.vibration_enabled, src.priority, src.enabled
FROM seeds s
JOIN public.notification_sound_mappings src ON src.event_key = s.mapping_from
WHERE NOT EXISTS (SELECT 1 FROM public.notification_sound_mappings x WHERE x.event_key = s.event_key);
