-- =============================================================================
-- 어드민 감사 8단계 R1 — 감사 기록(audit_logs) 2년 보관: archive 로 옮긴 뒤 삭제 (결정 7 · §5-8)
--
-- ※ 운영 적용은 Owner 「DB 적용 승인」 뒤에만 (AGENTS.md 개발 프로세스 2번). 파일만 추가한다.
-- ※ 2026-12-04 운영 확인: 2년 넘은 감사 기록 0행 → 표·함수만 준비. 실제 이동은 예약 작업
--    `/api/cron/data-retention` 이 운영 환경변수 `DATA_RETENTION_DELETE_ENABLED=1` 일 때만 부른다.
-- ※ 적용 전 확인: 운영 audit_logs 칸이 아래 11개(저장소 20260614120000 정의)와 같은지 information_schema.columns 로 대조.
--
-- 구성
--   1) archive.audit_logs_expired — audit_logs 와 같은 칸 + moved_at. postgres·service_role 만.
--   3) 자동 정리 대상 표 중 시각 칸 단독 색인이 없는 6개 표에 색인 (저장소 마이그레이션 정의로 확인 —
--      notification_events·audit_logs 는 created_at 색인이 이미 있음). 운영 표가 작아 일반 생성
--      (잠금 없는 동시 생성 옵션은 트랜잭션 안에서 못 씀). 관리자 알림은 보관 표시된 행만(부분 색인). 이름은 63자 안.
--   2) public.data_retention_archive_audit_logs(p_older_than, p_limit) — 가장 오래된 행부터 최대 5천 행을
--      한 트랜잭션에서 archive 로 넣고 audit_logs 에서 지운다(넣은 수 = 지운 수, 실패하면 둘 다 되돌림).
--      service_role 전용 · 기준 시각이 지금-730일보다 최근이면 거절(2년 안 기록 보호).
--
-- 되돌리기 — 색인 (언제든):
--   drop index if exists public.cm_call_signals_created_at_ret_idx;
--   drop index if exists public.cm_call_events_created_at_ret_idx;
--   drop index if exists public.cm_call_session_participants_created_at_ret_idx;
--   drop index if exists public.notification_deliveries_created_at_ret_idx;
--   drop index if exists public.notification_campaign_deliveries_created_at_ret_idx;
--   drop index if exists public.admin_notifications_archived_at_ret_idx;
-- 되돌리기 — 표·함수 (이동한 행이 없을 때만):
--   drop function if exists public.data_retention_archive_audit_logs(timestamptz, integer);
--   drop table if exists archive.audit_logs_expired;   -- 행이 있으면 먼저 audit_logs 로 되돌려 넣는다
-- =============================================================================

begin;

create schema if not exists archive;
revoke all on schema archive from public, anon, authenticated;
grant usage on schema archive to service_role;

create table if not exists archive.audit_logs_expired (
  id uuid primary key,
  actor_type text not null,
  actor_id uuid,
  target_type text not null,
  target_id text not null,
  action text not null,
  before_json jsonb,
  after_json jsonb,
  ip text,
  user_agent text,
  created_at timestamptz not null,
  moved_at timestamptz not null default now()
);

create index if not exists audit_logs_expired_created_at_idx on archive.audit_logs_expired (created_at);

alter table archive.audit_logs_expired enable row level security;
revoke all on archive.audit_logs_expired from public, anon, authenticated;
grant select, insert on archive.audit_logs_expired to service_role;

comment on table archive.audit_logs_expired is
  '2년 지난 감사 기록 보관(어드민 감사 8단계 R1). public.data_retention_archive_audit_logs 로만 넣는다. 삭제는 Owner 승인 후.';

-- 3) 자동 정리 시각 색인 (기한 지난 행 세기·경계 찾기·삭제가 표 전체를 읽지 않게)
create index if not exists cm_call_signals_created_at_ret_idx
  on public.community_messenger_call_signals (created_at);
create index if not exists cm_call_events_created_at_ret_idx
  on public.community_messenger_call_events (created_at);
create index if not exists cm_call_session_participants_created_at_ret_idx
  on public.community_messenger_call_session_participants (created_at);
create index if not exists notification_deliveries_created_at_ret_idx
  on public.notification_deliveries (created_at);
create index if not exists notification_campaign_deliveries_created_at_ret_idx
  on public.notification_campaign_deliveries (created_at);
create index if not exists admin_notifications_archived_at_ret_idx
  on public.admin_notifications (archived_at) where archived_at is not null;

create or replace function public.data_retention_archive_audit_logs(p_older_than timestamptz, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = public, archive
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 0), 0), 5000);
  v_count integer := 0;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_older_than is null or p_older_than > now() - interval '730 days' then
    raise exception 'cutoff_too_recent';
  end if;
  if v_limit = 0 then
    return 0;
  end if;

  with picked as (
    select l.id
      from public.audit_logs l
     where l.created_at < p_older_than
     order by l.created_at asc, l.id asc
     limit v_limit
     for update skip locked
  ),
  moved as (
    delete from public.audit_logs a
     using picked p
     where a.id = p.id
    returning a.id, a.actor_type, a.actor_id, a.target_type, a.target_id, a.action,
              a.before_json, a.after_json, a.ip, a.user_agent, a.created_at
  )
  insert into archive.audit_logs_expired (
    id, actor_type, actor_id, target_type, target_id, action,
    before_json, after_json, ip, user_agent, created_at
  )
  select id, actor_type, actor_id, target_type, target_id, action,
         before_json, after_json, ip, user_agent, created_at
    from moved;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.data_retention_archive_audit_logs(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.data_retention_archive_audit_logs(timestamptz, integer) to service_role;

comment on function public.data_retention_archive_audit_logs(timestamptz, integer) is
  '어드민 감사 8단계 R1: 2년 지난 audit_logs 를 archive.audit_logs_expired 로 옮긴 뒤 삭제 (최대 5천 행 · service_role 전용).';

commit;
