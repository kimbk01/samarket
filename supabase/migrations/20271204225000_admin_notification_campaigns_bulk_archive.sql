-- 보낸 알림 일괄 보관·복원 — DB 함수 1회 (관리자 재감사 v2 §5-6 · Owner 「전체 승인」 2026-12-04)
--
-- 예전: POST /api/admin/notification-campaigns/bulk-actions 가 건마다 읽기 2회 + 처리 + 감사 기록을 차례로 했다
--       (100건이면 400회 이상, 처리와 감사가 다른 트랜잭션).
-- 지금: 한 함수 안에서 건마다 판정 → 처리 → 감사 기록(같은 트랜잭션).
--   판정 = 건별 route 의 evaluateCampaignAction 과 같은 규칙:
--     archive   : 이미 보관됨 → campaign_archived · 상태가 보관 가능 목록(앱 단일 정의 CAMPAIGN_ARCHIVABLE_STATUSES 를 인자로) 밖 → campaign_not_archivable
--     unarchive : 보관 안 됨 → campaign_not_archived
--     없는 알림 → not_found
--   감사 기록 = writeLifecycleAudit 과 같은 칸: from/to_status = 지금 상태, before/after = archived_at, target_count = 최근 실제 회차
--     대상 수(없으면 캠페인 target_count).
-- 확인: 로컬 Postgres 16 에서 보관·복원·이미 보관·보관 불가 상태·없는 id 다섯 경우 결과와 감사 행 수 확인.
-- 운영 영향: 새 함수 추가만. 실행 권한 service_role 만. 지금 운영 캠페인 0행.

create or replace function public.admin_notification_campaigns_bulk_archive(
  p_action text,
  p_ids uuid[],
  p_actor uuid,
  p_ip text,
  p_archivable_statuses text[]
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_row public.admin_notification_campaigns%rowtype;
  v_now timestamptz := now();
  v_target integer;
  v_out jsonb := '[]'::jsonb;
begin
  if p_action not in ('archive', 'unarchive') then
    raise exception 'invalid_action';
  end if;
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    select * into v_row from public.admin_notification_campaigns where id = v_id for update;
    if not found then
      v_out := v_out || jsonb_build_object('id', v_id, 'ok', false, 'error', 'not_found');
      continue;
    end if;
    if p_action = 'archive' then
      if v_row.archived_at is not null then
        v_out := v_out || jsonb_build_object('id', v_id, 'ok', false, 'error', 'campaign_archived');
        continue;
      end if;
      if not (coalesce(v_row.status, '') = any (coalesce(p_archivable_statuses, '{}'::text[]))) then
        v_out := v_out || jsonb_build_object('id', v_id, 'ok', false, 'error', 'campaign_not_archivable');
        continue;
      end if;
      update public.admin_notification_campaigns
         set archived_at = v_now, archived_by = p_actor, updated_at = v_now
       where id = v_id;
    else
      if v_row.archived_at is null then
        v_out := v_out || jsonb_build_object('id', v_id, 'ok', false, 'error', 'campaign_not_archived');
        continue;
      end if;
      update public.admin_notification_campaigns
         set archived_at = null, archived_by = null, updated_at = v_now
       where id = v_id;
    end if;

    select o.target_member_count into v_target
      from public.admin_notification_campaign_occurrences o
     where o.campaign_id = v_id and coalesce(o.trigger_type, '') <> 'test'
     order by o.sequence_number desc
     limit 1;
    if not found then
      v_target := v_row.target_count;
    end if;

    insert into public.admin_notification_campaign_audit_logs
      (actor_id, campaign_id, action, from_status, to_status, before, after, target_count, ip)
    values (
      p_actor, v_id, p_action, v_row.status, v_row.status,
      jsonb_build_object('archived_at', v_row.archived_at),
      jsonb_build_object('archived_at', case when p_action = 'archive' then v_now else null end),
      case when v_target is null then null else greatest(0, v_target) end,
      p_ip
    );
    v_out := v_out || jsonb_build_object('id', v_id, 'ok', true);
  end loop;
  return v_out;
end;
$$;

revoke all on function public.admin_notification_campaigns_bulk_archive(text, uuid[], uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.admin_notification_campaigns_bulk_archive(text, uuid[], uuid, text, text[]) to service_role;
