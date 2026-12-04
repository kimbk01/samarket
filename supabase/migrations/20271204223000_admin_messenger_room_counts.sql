-- /admin/messenger 방 숫자 한 번에 세기 (관리자 재감사 v2 §5-5 · Owner 「전체 승인」 2026-12-04)
--
-- 예전: 채팅 대시보드가 방 칸마다 count exact 를 따로 불렀다 — 유형 4 × 상태 3(최근 7일 활동·보관·정지) +
--       90일 미사용 4 + 유형별 전체 4 + 삭제된 그룹 1 = 21회 (페이지 요청당 37.18회 중).
-- 지금: 같은 판정(lib/admin/metrics/load-chat-metrics.ts · 예전 거름)을 group by 한 번으로 센다.
--   - 삭제 안 된 방(deleted_at is null)만: active_7d = room_status 'active' ∧ last_message_at >= p_active_from ·
--     archived / blocked = room_status 값 · idle_90d = last_message_at < p_idle_cutoff · total = 전부.
--   - deleted = 삭제된 방 수(상태 표 「삭제된 그룹」 안내).
--   기간 경계(PHT 오늘 기준 7일 창·90일 기준)는 앱이 계산해 넘긴다(예전과 같은 함수).
-- 동등성 증명: 로컬 Postgres 16 에 시험 픽스처(lib/admin/metrics/__tests__/chat-metrics-room-counts-rpc.test.ts, 12행)를 넣고
--   고치기 전 코드가 낸 값과 이 함수 결과 비교 — 불일치 0.
-- 운영 영향: 새 함수 추가만(읽기 전용). 실행 권한 service_role 만.

create or replace function public.admin_messenger_room_counts(p_active_from timestamptz, p_idle_cutoff timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(x.chat_domain, jsonb_build_object(
    'active_7d', x.active_7d, 'archived', x.archived, 'blocked', x.blocked,
    'idle_90d', x.idle_90d, 'total', x.total, 'deleted', x.deleted
  )), '{}'::jsonb)
  from (
    select
      r.chat_domain,
      count(*) filter (where r.deleted_at is null and r.room_status = 'active' and r.last_message_at >= p_active_from) as active_7d,
      count(*) filter (where r.deleted_at is null and r.room_status = 'archived') as archived,
      count(*) filter (where r.deleted_at is null and r.room_status = 'blocked') as blocked,
      count(*) filter (where r.deleted_at is null and r.last_message_at < p_idle_cutoff) as idle_90d,
      count(*) filter (where r.deleted_at is null) as total,
      count(*) filter (where r.deleted_at is not null) as deleted
    from public.community_messenger_rooms r
    where r.chat_domain is not null
    group by r.chat_domain
  ) x;
$$;

revoke all on function public.admin_messenger_room_counts(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_messenger_room_counts(timestamptz, timestamptz) to service_role;
