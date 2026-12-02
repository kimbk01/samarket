-- 알림 2단계 (2026-12-03) — 알림음
-- 1) 관리자 콘솔 업무 알림 전용 소리 키 admin_ops_received (설계 「관리자 운영 소리는 전용 키로 분리 — 회원 공지 소리와 공유하지 않음」)
--    예전: 신고·충전 요청 외 업무 알림이 회원 공지 키 admin_notice_received 를 같이 써서, 회원 공지 소리를 바꾸면 관리자 소리도 바뀌었다.
--    이벤트·연결 행은 admin_notice_received 의 지금 값을 그대로 복사한다(적용 직후 들리는 소리는 같음 — 이후 「알림음 › 운영 관리자」에서 따로 바꾼다).
--    앱 코드(lib/admin/admin-ops-sound-event-key.ts 대체 키)는 이 행이 있는 뒤에 배포한다.
-- 2) item_campaign_marketing 이름 「마케팅·이벤트」 → 「혜택·이벤트」 (1단계 분류 이름과 맞춤 · 소리·채널 값은 그대로)

insert into public.notification_sound_events (
  event_key, label_ko, label_en, domain, audience, direction, default_asset_id, fallback_event_key,
  android_channel_id, ios_sound_name, vibration_enabled, priority, can_room_mute, enabled, legacy_source
)
select
  'admin_ops_received', '업무 알림', 'Work alert', 'admin', 'admin', e.direction, e.default_asset_id, 'system_default',
  e.android_channel_id, e.ios_sound_name, e.vibration_enabled, e.priority, e.can_room_mute, e.enabled,
  jsonb_build_object('copied_from', 'admin_notice_received', 'migration', '20271203020000')
from public.notification_sound_events e
where e.event_key = 'admin_notice_received'
on conflict (event_key) do nothing;

insert into public.notification_sound_mappings (
  event_key, asset_id, use_device_default, volume, repeat_count, cooldown_seconds, vibration_enabled, priority, enabled
)
select
  'admin_ops_received', m.asset_id, m.use_device_default, m.volume, m.repeat_count, m.cooldown_seconds,
  m.vibration_enabled, m.priority, m.enabled
from public.notification_sound_mappings m
where m.event_key = 'admin_notice_received'
on conflict (event_key) do nothing;

update public.notification_sound_events
set label_ko = '혜택·이벤트', label_en = 'Deals & events', updated_at = now()
where event_key = 'item_campaign_marketing' and label_ko = '마케팅·이벤트';
