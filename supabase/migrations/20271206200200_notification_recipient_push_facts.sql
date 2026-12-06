-- 2026-12-06 라운지 공감·댓글 알림 1건의 받는 사람 사실 = DB 함수 1번 (Owner 「4번 통화 영향 분석서 진행」 → 「구현 승인」 2026-12-06).
-- 예전: 알림 1건마다 언어(user_settings·user_devices) 2번 + 알림 설정 4표 4번 + 푸시 대상(user_devices·web_push_subscriptions) 2번 = 8번.
-- 이 함수는 **행만** 돌려준다. 판정(언어 순서·설정 해석·대상 거르기)은 기존 TS 함수가 그대로 한다:
--   lang_settings  ↔ notification-user-language.ts readUserSettingsLanguage (user_settings.preferred_language, maybeSingle)
--   lang_device    ↔ readRecentDeviceAppLanguage (is_active · app_language not null · last_seen_at desc nulls last · 1행 · 환경 필터 없음)
--   ns/legacy/owner/admin ↔ readNormalizedNotificationPreferenceSnapshot 4표 (같은 열 · 사람당 행 배열 → 2행 이상은 TS 가 「설정 읽기 실패」)
--   devices        ↔ loadActivePushTargets user_devices (is_active · 같은 environment · last_seen_at desc, updated_at desc · 같은 열)
--   web            ↔ loadActivePushTargets web_push_subscriptions (production 일 때만 · 같은 열)
-- 통화 푸시는 이 함수를 쓰지 않는다(라운지 알림 전용 호출처). 설계: docs/audit/.../notification-recipient-context-call-impact-2026-12-06.md (로컬).
-- 권한: SECURITY INVOKER · service_role 전용. 쓰기 없음(stable). 새 인덱스 없음.

create or replace function public.notification_recipient_push_facts(
  p_user uuid,
  p_environment text,
  p_include_web boolean default true
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select case when p_user is null then null else jsonb_build_object(
    'lang_settings', coalesce((
      select jsonb_agg(jsonb_build_object('preferred_language', s.preferred_language))
      from public.user_settings s where s.user_id = p_user
    ), '[]'::jsonb),
    'lang_device', (
      select d.app_language
      from public.user_devices d
      where d.user_id = p_user and d.is_active = true and d.app_language is not null
      order by d.last_seen_at desc nulls last
      limit 1
    ),
    'ns', coalesce((
      select jsonb_agg(jsonb_build_object(
        'service_enabled', n.service_enabled,
        'trade_chat_enabled', n.trade_chat_enabled,
        'community_chat_enabled', n.community_chat_enabled,
        'order_enabled', n.order_enabled,
        'store_enabled', n.store_enabled,
        'trade_events_enabled', n.trade_events_enabled,
        'community_social_enabled', n.community_social_enabled,
        'notice_enabled', n.notice_enabled,
        'marketing_enabled', n.marketing_enabled,
        'marketing_consent_source', n.marketing_consent_source,
        'sound_enabled', n.sound_enabled,
        'vibration_enabled', n.vibration_enabled,
        'quiet_hours_enabled', n.quiet_hours_enabled,
        'quiet_hours_start', n.quiet_hours_start,
        'quiet_hours_end', n.quiet_hours_end))
      from public.user_notification_settings n where n.user_id = p_user
    ), '[]'::jsonb),
    'legacy', coalesce((
      select jsonb_agg(jsonb_build_object(
        'push_enabled', s.push_enabled,
        'chat_push_enabled', s.chat_push_enabled,
        'do_not_disturb_enabled', s.do_not_disturb_enabled,
        'do_not_disturb_start', s.do_not_disturb_start,
        'do_not_disturb_end', s.do_not_disturb_end))
      from public.user_settings s where s.user_id = p_user
    ), '[]'::jsonb),
    'owner', coalesce((
      select jsonb_agg(jsonb_build_object(
        'optional_push_enabled', o.optional_push_enabled,
        'optional_sound_enabled', o.optional_sound_enabled,
        'quiet_hours_enabled', o.quiet_hours_enabled,
        'quiet_hours_start', o.quiet_hours_start,
        'quiet_hours_end', o.quiet_hours_end))
      from public.owner_notification_settings o where o.user_id = p_user
    ), '[]'::jsonb),
    'admin', coalesce((
      select jsonb_agg(jsonb_build_object('sound_enabled', a.sound_enabled))
      from public.admin_notification_preferences a where a.user_id = p_user
    ), '[]'::jsonb),
    'devices', coalesce((
      select jsonb_agg(x.row_json order by x.last_seen_at desc, x.updated_at desc)
      from (
        select d.last_seen_at, d.updated_at, jsonb_build_object(
          'id', d.id,
          'platform', d.platform,
          'device_id', d.device_id,
          'push_token', d.push_token,
          'push_provider', d.push_provider,
          'environment', d.environment,
          'last_seen_at', d.last_seen_at,
          'updated_at', d.updated_at,
          'app_language', d.app_language,
          'app_version', d.app_version,
          'apns_environment', d.apns_environment) as row_json
        from public.user_devices d
        where d.user_id = p_user and d.is_active = true and d.environment = p_environment
      ) x
    ), '[]'::jsonb),
    'web', case when coalesce(p_include_web, true) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', w.id,
        'endpoint', w.endpoint,
        'key_p256dh', w.key_p256dh,
        'key_auth', w.key_auth,
        'platform', w.platform,
        'is_active', w.is_active))
      from public.web_push_subscriptions w where w.user_id = p_user
    ), '[]'::jsonb) else '[]'::jsonb end
  ) end
$$;

revoke all on function public.notification_recipient_push_facts(uuid, text, boolean) from public;
revoke all on function public.notification_recipient_push_facts(uuid, text, boolean) from anon;
revoke all on function public.notification_recipient_push_facts(uuid, text, boolean) from authenticated;
grant execute on function public.notification_recipient_push_facts(uuid, text, boolean) to service_role;

comment on function public.notification_recipient_push_facts(uuid, text, boolean) is
  '라운지 공감·댓글 알림 받는 사람의 언어·알림 설정 4표·푸시 대상 행을 한 번에 (판정은 TS 기존 함수). service_role 전용. 2026-12-06';
