-- 정보 공유 단독 운영 4단계 (설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C12·C14·C15 · §5-4 「모임 목록·상세」)
-- 1) 어드민 「모임 종료」 (위험 L2 · 사유 필수 · 낙관적 잠금 409)
--    모임장 종료 `moim_close` 는 `moim_actor_can(…,'close')` 로 모임 역할을 요구해 관리자가 쓸 수 없다(운영 정의 2026-12-02 확인).
--    상태 전이는 `moim_close` 와 같다: status active → closed · closed_at = now() · 함께 취소되는 일정 정리(`moim__close_cleanup`) ·
--    모임 방 읽기 전용(`moim__rooms_set_locked`, `moim_admin_delete` 와 같은 함수) · 받을 사람 = 지금 활동 멤버 전원.
--    기록은 다른 어드민 조치와 같은 `moim__admin_log` (moim_events actor_kind admin + audit_logs `moim.admin_closed`).
-- 2) 운영 기록 대상 유형 helper 에 모임(`moim`)·포인트 정책(`community_point_policy`·`point_event_policy`·`point_probability_rule`) 추가
--    (lib/admin/community-admin/community-admin-read-contract.ts `COMMUNITY_AUDIT_TARGET_TYPES` 와 같은 목록 — 운영 통계 「관리자 조치」 수).
-- 3) 관리자 수동 포인트 지급·회수 회원 알림 항목 소리 키 시드 (아래 3절).
-- 4) 운영 통계 「관리자 조치」 수에서 조회성 기록(`*.csv_export` 등) 제외 (아래 4절 · 재감사 낮음 10).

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

-- 4) 운영 통계 「관리자 조치」 수에서 조회성 기록 제외 (재감사 낮음 10)
--    운영 기록(감사) 대상에 모임(`moim`)을 넣으면서 목록 CSV 내보내기(`moim.csv_export`)도 「관리자 조치」로 세졌다 — 바꾼 것이 없는 조회 기록.
--    운영 기록 화면(감사 목록)은 그대로 보여 주고(누가 내보냈는지 추적), 통계 함수의 조치 수에서만 뺀다.
--    조회성 action = 끝이 `.csv_export`·`.export`·`.view`·`.content_view` (TS 짝: community-admin-read-contract.ts `isCommunityAuditViewAction`).
create or replace function public.admin_community_is_view_action(p_action text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_action, '') ~ '\.(csv_export|export|view|content_view)$';
$$;

revoke all on function public.admin_community_is_view_action(text) from public, anon, authenticated;
grant execute on function public.admin_community_is_view_action(text) to service_role;

-- 운영 현재 정의(2026-12-02 읽기 전용 조회) 그대로 + audit CTE 에 `and not public.admin_community_is_view_action(a.action)` 한 줄만 추가.
create or replace function public.admin_community_period_stats(p_from timestamp with time zone, p_to timestamp with time zone)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_from is null or p_to is null or p_to <= p_from then
    return jsonb_build_object('ok', false, 'error', 'invalid_range');
  end if;
  if p_to - p_from > interval '400 days' then
    return jsonb_build_object('ok', false, 'error', 'range_too_long');
  end if;
  with principal as (select user_id from public.community_import_principal),
  posts as (
    select p.id, p.user_id, coalesce(p.origin_kind, 'member') as origin_kind, p.status, p.topic_id, coalesce(p.published_at, p.created_at) as at
      from public.community_posts p
     where coalesce(p.published_at, p.created_at) >= p_from and coalesce(p.published_at, p.created_at) < p_to
  ),
  comments as (
    select c.id, c.user_id, c.parent_id, c.created_at as at, p.topic_id
      from public.community_comments c left join public.community_posts p on p.id = c.post_id
     where c.created_at >= p_from and c.created_at < p_to
  ),
  acts as (select user_id, at from posts where user_id is not null union all select user_id, at from comments where user_id is not null),
  member_acts as (select a.user_id, a.at from acts a where not exists (select 1 from principal x where x.user_id = a.user_id)),
  first_acts as (
    select y.user_id, min(y.at) as first_at from (
        select p.user_id, coalesce(p.published_at, p.created_at) as at from public.community_posts p where p.user_id in (select user_id from member_acts)
        union all
        select c.user_id, c.created_at from public.community_comments c where c.user_id in (select user_id from member_acts)
      ) y group by y.user_id
  ),
  reports_in as (select r.status, r.created_at as at from public.community_reports r where r.created_at >= p_from and r.created_at < p_to),
  reports_done as (select r.status from public.community_reports r where r.processed_at >= p_from and r.processed_at < p_to),
  audit as (
    select a.action, a.target_type, a.created_at as at from public.audit_logs a
     where a.created_at >= p_from and a.created_at < p_to and a.actor_type = 'admin' and public.admin_community_is_audit_target(a.target_type)
       and not public.admin_community_is_view_action(a.action)
  ),
  ledger as (
    select l.related_type, l.entry_type, l.amount, l.created_at as at from public.point_ledger l
     where l.created_at >= p_from and l.created_at < p_to
       and (l.related_type in ('community_reward', 'community_reclaim', 'admin_manual')
         or (l.related_type = 'promotion_order' and exists (select 1 from public.point_promotion_orders o where o.id::text = l.related_id and o.domain = 'community')))
  ),
  charges_ok as (select q.payment_amount, q.point_amount from public.point_charge_requests q where q.request_status = 'approved' and q.approved_at >= p_from and q.approved_at < p_to),
  charges_rej as (select 1 from public.point_charge_requests q where q.request_status = 'rejected' and q.processed_at >= p_from and q.processed_at < p_to),
  promo_new as (select o.point_cost from public.point_promotion_orders o where o.domain = 'community' and o.created_at >= p_from and o.created_at < p_to),
  promo_end as (
    select 1 from public.point_promotion_orders o
     where o.domain = 'community' and o.end_at >= greatest(p_from, timestamptz '2000-01-01') and o.end_at < least(p_to, now())
  ),
  days as (
    select d::date as day from generate_series((p_from at time zone 'Asia/Manila')::date, ((p_to - interval '1 microsecond') at time zone 'Asia/Manila')::date, interval '1 day') d
  ),
  topic_rows as (
    select t.topic_id, sum(t.posts) as posts, sum(t.comments) as comments from (
        select topic_id, count(*) as posts, 0::bigint as comments from posts group by topic_id
        union all
        select topic_id, 0::bigint, count(*) from comments group by topic_id
      ) t group by t.topic_id
  )
  select jsonb_build_object(
    'ok', true, 'from', p_from, 'to', p_to,
    'posts', jsonb_build_object('total', (select count(*) from posts), 'member', (select count(*) from posts where origin_kind = 'member'),
      'imported', (select count(*) from posts where origin_kind = 'imported'), 'admin', (select count(*) from posts where origin_kind = 'admin'),
      'active_now', (select count(*) from posts where status = 'active'), 'hidden_now', (select count(*) from posts where status = 'hidden'),
      'deleted_now', (select count(*) from posts where status = 'deleted')),
    'comments', jsonb_build_object('total', (select count(*) from comments), 'top_level', (select count(*) from comments where parent_id is null),
      'replies', (select count(*) from comments where parent_id is not null)),
    'authors', jsonb_build_object('active', (select count(distinct user_id) from member_acts),
      'new', (select count(*) from first_acts where first_at >= p_from and first_at < p_to)),
    'reports', jsonb_build_object('received', (select count(*) from reports_in), 'processed', (select count(*) from reports_done),
      'resolved', (select count(*) from reports_done where status = 'resolved'), 'dismissed', (select count(*) from reports_done where status = 'dismissed')),
    'admin_actions', jsonb_build_object('total', (select count(*) from audit),
      'by_action', coalesce((select jsonb_object_agg(action, n) from (select action, count(*) as n from audit group by action) z), '{}'::jsonb),
      'by_target_type', coalesce((select jsonb_object_agg(target_type, n) from (select target_type, count(*) as n from audit group by target_type) z), '{}'::jsonb)),
    'engagement', jsonb_build_object(
      'post_views', (select count(*) from public.community_post_views v where v.viewed_at >= p_from and v.viewed_at < p_to),
      'post_likes', (select count(*) from public.community_post_likes k where k.created_at >= p_from and k.created_at < p_to),
      'comment_likes', (select count(*) from public.community_comment_likes k where k.created_at >= p_from and k.created_at < p_to)),
    'topics', coalesce((select jsonb_agg(jsonb_build_object('topic_id', tr.topic_id, 'name', tp.name, 'slug', tp.slug, 'posts', tr.posts, 'comments', tr.comments)
             order by tr.posts desc, tr.comments desc) from topic_rows tr left join public.community_topics tp on tp.id = tr.topic_id), '[]'::jsonb),
    'points', coalesce((select jsonb_agg(jsonb_build_object('related_type', related_type, 'entry_type', entry_type, 'count', n, 'amount', amt) order by related_type, entry_type)
        from (select related_type, entry_type, count(*) as n, coalesce(sum(amount), 0) as amt from ledger group by related_type, entry_type) z), '[]'::jsonb),
    'charges', jsonb_build_object('approved_count', (select count(*) from charges_ok), 'approved_payment_amount', (select coalesce(sum(payment_amount), 0) from charges_ok),
      'approved_point_amount', (select coalesce(sum(point_amount), 0) from charges_ok), 'rejected_count', (select count(*) from charges_rej)),
    'promotions', jsonb_build_object('new_count', (select count(*) from promo_new), 'new_point_cost', (select coalesce(sum(point_cost), 0) from promo_new),
      'ended_count', (select count(*) from promo_end)),
    'daily', coalesce((select jsonb_agg(jsonb_build_object(
               'date', to_char(d.day, 'YYYY-MM-DD'),
               'posts', (select count(*) from posts p where (p.at at time zone 'Asia/Manila')::date = d.day),
               'posts_member', (select count(*) from posts p where p.origin_kind = 'member' and (p.at at time zone 'Asia/Manila')::date = d.day),
               'posts_imported', (select count(*) from posts p where p.origin_kind = 'imported' and (p.at at time zone 'Asia/Manila')::date = d.day),
               'comments', (select count(*) from comments c where (c.at at time zone 'Asia/Manila')::date = d.day),
               'active_authors', (select count(distinct m.user_id) from member_acts m where (m.at at time zone 'Asia/Manila')::date = d.day),
               'reports', (select count(*) from reports_in r where (r.at at time zone 'Asia/Manila')::date = d.day),
               'admin_actions', (select count(*) from audit a where (a.at at time zone 'Asia/Manila')::date = d.day),
               'points_rewarded', (select coalesce(sum(l.amount), 0) from ledger l where l.related_type = 'community_reward' and (l.at at time zone 'Asia/Manila')::date = d.day),
               'points_reclaimed', (select coalesce(sum(l.amount), 0) from ledger l where l.related_type = 'community_reclaim' and (l.at at time zone 'Asia/Manila')::date = d.day)
             ) order by d.day) from days d), '[]'::jsonb)
  ) into v;
  return v;
end;
$function$;

revoke all on function public.admin_community_period_stats(timestamp with time zone, timestamp with time zone) from public, anon, authenticated;
grant execute on function public.admin_community_period_stats(timestamp with time zone, timestamp with time zone) to service_role;
