-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §2-10 — 관리자 알림 90일 보관 이동에 LIMIT
--
-- 원인: /api/cron/admin-notification-delivery(5분마다 · 하루 288회)가 admin_notifications_archive_expired(p_days) 를 불렀고,
--       함수는 LIMIT 없는 UPDATE 한 번이라 쌓인 날 한 번에 전부 잠그고 바꾼다. 감사 기록도 없었다.
-- 수정: 예약 작업은 하루 1회만 부르고(lib/admin/notifications/admin-notification-archive-schedule.ts) 감사 기록을 남긴다.
--       함수는 p_limit(기본 1000 · 1~5000) 만큼만 오래된 순으로 옮긴다. 남은 행은 다음 날 이어서.
-- 운영 12-04 현재 정의(pg_get_functiondef)를 바탕으로 함 · 권한 = service_role 실행만(운영 acl 과 같게).
-- 운영 12-04: 전체 95행 · 90일 지난 미보관 0행.
-- 인자 목록이 바뀌므로 옛 (integer) 를 지우고 새로 만든다(같은 이름 두 개가 남아 호출이 모호해지지 않게).

drop function if exists public.admin_notifications_archive_expired(integer);

create or replace function public.admin_notifications_archive_expired(p_days integer default 90, p_limit integer default 1000)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_days is null or p_days < 1 then
    raise exception 'invalid_retention_days';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 5000 then
    raise exception 'invalid_archive_limit';
  end if;
  update public.admin_notifications n
     set archived_at = now()
   where n.id in (
     select a.id
       from public.admin_notifications a
      where a.archived_at is null
        and a.created_at < now() - make_interval(days => p_days)
      order by a.created_at
      limit p_limit
   );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_notifications_archive_expired(integer, integer) from public;
revoke all on function public.admin_notifications_archive_expired(integer, integer) from anon, authenticated;
grant execute on function public.admin_notifications_archive_expired(integer, integer) to service_role;

create index if not exists admin_notifications_unarchived_created_idx
  on public.admin_notifications (created_at)
  where archived_at is null;
