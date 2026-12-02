-- 알림 2단계 (2026-12-03) — 알림음 DB 정리 (설계 「DB 정리: 화면에 없는 행 · 연결 안 된 음원」)
-- 대상 (운영 읽기 조회 12-03):
--  ① 연결 안 된 음원 281개 — 어떤 연결 행·이벤트 기본 음원·방별 설정에도 없고, 코드가 이름으로 부르는 음원
--     (DIBAY-SND-000·001·010~050·900·901)도 아닌 것. 07-02~07-13 직접 올린 파일 181 + 옛 번호 업로드 DIBAY-SND-101~200 100.
--     화면은 연결된 음원만 보여 준다. 외래키(연결 행·이벤트 기본값·방별 설정)가 있어 쓰는 음원은 지워지지 않는다.
--  ② 화면에 없는 이벤트 item_community_meeting_decision (이벤트 1 + 연결 1) — 코드 목록에 없고 코드 참조 0.
-- 지우지 않는 것: 옛 표 admin_notification_settings · admin_settings 두 키 · admin_messenger_call_sound_settings
--   (잠금 문서 notification-sound-ssot-phase1-lock.md 가 삭제 금지 · 통화 표는 통화 변경 규정 — Owner 결정 전).
-- 저장소 파일은 SQL 로 지우지 않는다(storage.objects 행만 지우면 파일이 남음) — 백업 표 file_url 로 내려받아 보관 후 Storage API 로.
-- 백업: backup_notif_sound_20261203 + archive.data_backups 압축본 (docs/data-backup-retention-ssot.md — 원본 30일 · 압축본 1년).

create schema if not exists backup_notif_sound_20261203;

create table if not exists backup_notif_sound_20261203.assets_unlinked as
select a.*
from public.notification_sound_assets a
where a.id not in (select asset_id from public.notification_sound_mappings)
  and a.id not in (select default_asset_id from public.notification_sound_events)
  and a.id not in (select sound_asset_id from public.notification_room_overrides where sound_asset_id is not null)
  and a.id not in (
    'DIBAY-SND-000','DIBAY-SND-001','DIBAY-SND-010','DIBAY-SND-011','DIBAY-SND-012','DIBAY-SND-013',
    'DIBAY-SND-020','DIBAY-SND-021','DIBAY-SND-030','DIBAY-SND-031','DIBAY-SND-040','DIBAY-SND-041',
    'DIBAY-SND-042','DIBAY-SND-043','DIBAY-SND-044','DIBAY-SND-045','DIBAY-SND-046','DIBAY-SND-050',
    'DIBAY-SND-900','DIBAY-SND-901'
  );

create table if not exists backup_notif_sound_20261203.mappings_hidden as
select * from public.notification_sound_mappings where event_key = 'item_community_meeting_decision';

create table if not exists backup_notif_sound_20261203.events_hidden as
select * from public.notification_sound_events where event_key = 'item_community_meeting_decision';

do $$
declare n int;
begin
  select count(*) into n from backup_notif_sound_20261203.assets_unlinked;
  -- 12-03 조회 281 — 그사이 업로드가 있으면 조금 늘 수 있다. 크게 다르면 멈춘다.
  if n < 270 or n > 320 then
    raise exception 'unexpected unlinked asset count: %', n;
  end if;
end $$;

insert into archive.data_backups(label, source_schema, source_table, row_count, reason,
  original_created_on, keep_original_until, keep_archive_until, payload)
select 'backup_notif_sound_20261203', 'backup_notif_sound_20261203', t.tbl, t.n, '알림 2단계 알림음 DB 정리 · Owner 「2단계 진행」 2026-12-03',
  current_date, current_date + 30, current_date + 365, t.payload
from (
  select 'assets_unlinked' as tbl, count(*)::int as n, coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as payload
    from backup_notif_sound_20261203.assets_unlinked x
  union all
  select 'mappings_hidden', count(*)::int, coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from backup_notif_sound_20261203.mappings_hidden x
  union all
  select 'events_hidden', count(*)::int, coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from backup_notif_sound_20261203.events_hidden x
) t
on conflict (label, source_table) do nothing;

delete from public.notification_sound_mappings where event_key = 'item_community_meeting_decision';
delete from public.notification_sound_events where event_key = 'item_community_meeting_decision';
delete from public.notification_sound_assets where id in (select id from backup_notif_sound_20261203.assets_unlinked);

revoke all on schema backup_notif_sound_20261203 from public, anon, authenticated;
comment on schema backup_notif_sound_20261203 is '알림 2단계 알림음 정리 백업 (2026-12-03) — 원본 삭제 가능일·압축본 기한은 archive.data_backups 기준';
