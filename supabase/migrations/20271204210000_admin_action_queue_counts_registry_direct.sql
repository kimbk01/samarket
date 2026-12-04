-- 처리 대기 숫자 단일 정의 (관리자 재감사 v2 §3 · 1-1 · 5-2 · Owner 「전체 승인」 2026-12-04)
--
-- 기준 = 운영 현재 정의 (2026-12-04 pg_get_functiondef):
--   admin_action_queue_counts(jsonb)               md5 ee8ff7eb954175eefcaad4410b8d7cbd
--   admin_finance_queue_counts(boolean)            md5 ded73b14050ff714a399f348523b9703
--   admin_delivery_alert_summary(uuid,timestamptz) md5 71c569cbdb7526d6b50da91d36055f22
--   admin_ads_ledger_rows                          md5 dcfcb51e0c542ad07f8efb0c10ff486d (저장소 20271202250100 와 같음)
--
-- 1) admin_action_queue_counts
--    - 신고 칸 인자 = 신고 대상 등록부(lib/admin/reports/report-target-registry.ts)에서만 만든다.
--      새 칸: moim_reports(모임 신고 received·reviewing) · trade_chat_reports(reports 채팅 대상 + 옛 chat_reports — 대상 칸 = report_type) ·
--      feed_ad_reports(처리 대기 신고가 있는 피드 광고 수 = 신고된 광고 목록 단위).
--    - 승인 대기 4칸(delivery_ad_ops · feed_ad_requests · platform_popup_pending · operator_popup_pending)을
--      광고 원장 admin_ads_ledger_rows 전체 계산 없이 원천 표에서 직접 센다 (5-2).
--      판정 동등성 증명 (운영 읽기 전용, 2026-12-04 PHT):
--        a. 운영 행 단위 대조 — 원장 결과와 직접 판정을 (kind, source_id, family) 로 full join → 불일치 0행.
--           (운영 대상 행: popup_admin 7행 · 다른 종류 0행 — 데이터가 적어 아래 정의 대조를 함께 남긴다)
--        b. 정의 대조 — 원장 CASE 식을 그대로 옮긴 식과 직접 판정을 상태값 격자 위에서 비교:
--           팝업 캠페인 5,776조합(status × approval_status × 운영자 생성 × 소재 × 시작·끝) 불일치 0 ·
--           운영자 검토 요청(원장 incomplete → 승인 대기 화면 applyPopupReviewPending) 불일치 0 ·
--           배달 광고 66조합(lifecycle × 기간) 불일치 0 · 피드 신청 1,536조합(신청·캠페인 상태 × 연결 × 기간) 불일치 0.
--        c. 시간 (운영 EXPLAIN ANALYZE, 읽기 전용): 예전 원장 블록 43.7ms → 새 직접 세기 블록 전부(신고 새 칸·상품권 포함) 9.7ms.
--    - operator_popup_pending = 승인 대기 화면 규칙 그대로: 원장 승인 대기 탭의 popup_admin·ptr +
--      운영자 생성(매장·신청 연결 없음) ∧ status 또는 approval_status = pending_review ∧ 삭제 안 됨 ∧ 종료·보관 아님.
--    - gift_payout_pending · platform_coupon_payable = 재무 처리 대기와 같은 함수(아래 2)로 센다 (결정 5: 종에도 표시).
--    - 예전 앱 호환: feed_ad_rows 는 예전 인자(feed_ad_status)가 올 때만 만든다 (새 앱은 보내지 않음).
-- 2) admin_queue_gift_payout_summary · admin_queue_platform_coupon_summary — 재무 처리 대기·처리 대기 칸 공용 (같은 식 1곳).
--    admin_finance_queue_counts(boolean, jsonb): 상태 목록을 인자로 받는다(앱 단일 정의 상수). 인자가 없으면 예전 값
--    (배포 순서 호환 — 앱이 먼저/나중에 나가도 깨지지 않게).
-- 3) admin_delivery_alert_summary(uuid, timestamptz, text[]): 「내 미처리·미배정」이 목록 「미처리」와 같은 상태
--    (open·acknowledged·muted — 앱 상수 DELIVERY_ALERT_ADMIN_ACTIONABLE)를 쓴다. 예전: open·acknowledged 만.
--
-- 영향: 읽기 함수만 바꾼다(표·데이터 변경 없음). 권한 = 예전과 같이 service_role 만.

-- ── 2) 공용 재무 처리 대기 식 ───────────────────────────────────────────
create or replace function public.admin_queue_gift_payout_summary(p_include_test boolean default false)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with gp as (
    select public.gift_certificate_store_revenue_available(s.id) as available
      from public.stores s
     where coalesce(p_include_test, false) or s.store_kind <> 'legacy_test'
  )
  select jsonb_build_object('count', count(*) filter (where gp.available > 0),
                            'amount', coalesce(sum(gp.available) filter (where gp.available > 0), 0))
    from gp;
$function$;

create or replace function public.admin_queue_platform_coupon_summary(p_include_test boolean default false)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with pp as (
    select public.store_platform_payable_page(
             case when coalesce(p_include_test, false) then null::uuid[]
                  else coalesce((select array_agg(s.id) from public.stores s where s.store_kind <> 'legacy_test'), '{}'::uuid[]) end,
             null, null, 'payable', 1, 0) -> 'summary' as summary
  )
  select jsonb_build_object('count', coalesce((pp.summary ->> 'payable_orders')::bigint, 0),
                            'amount', coalesce((pp.summary ->> 'payable_php')::numeric, 0))
    from pp;
$function$;

revoke all on function public.admin_queue_gift_payout_summary(boolean) from public, anon, authenticated;
revoke all on function public.admin_queue_platform_coupon_summary(boolean) from public, anon, authenticated;
grant execute on function public.admin_queue_gift_payout_summary(boolean) to service_role;
grant execute on function public.admin_queue_platform_coupon_summary(boolean) to service_role;

drop function if exists public.admin_finance_queue_counts(boolean);

create or replace function public.admin_finance_queue_counts(p_include_test boolean default false, p jsonb default null)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with st as (
    select array(select jsonb_array_elements_text(coalesce(p->'point_charge_statuses', '["pending","waiting_confirm","on_hold"]'::jsonb))) as point_charge,
           array(select jsonb_array_elements_text(coalesce(p->'cash_charge_statuses', '["PENDING"]'::jsonb))) as cash_charge,
           array(select jsonb_array_elements_text(coalesce(p->'coin_withdrawal_statuses', '["REQUESTED"]'::jsonb))) as coin_withdrawal,
           array(select jsonb_array_elements_text(coalesce(p->'settlement_review_statuses', '["review_required"]'::jsonb))) as fee_review
  )
  select jsonb_build_object(
    'point_charge', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(c.payment_amount), 0))
                       from public.point_charge_requests c, st where c.request_status::text = any(st.point_charge)),
    'cash_charge', (select jsonb_build_object('count', count(*), 'amount_minor', coalesce(sum(r.amount_minor), 0))
                      from public.business_cash_charge_requests r, st where r.status::text = any(st.cash_charge)),
    'coin_withdrawal', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(w.amount), 0))
                          from public.coin_withdrawal_requests w, st where w.status::text = any(st.coin_withdrawal)),
    'gift_payout', public.admin_queue_gift_payout_summary(p_include_test),
    'fee_review', (select jsonb_build_object('count', count(*),
                                             'amount_minor', coalesce(sum(coalesce(ob.original_fee_due_minor, ob.fee_due_minor, 0)), 0))
                     from public.store_sale_fee_obligations ob, st where ob.adjustment_status::text = any(st.fee_review)),
    'platform_coupon', public.admin_queue_platform_coupon_summary(p_include_test)
  );
$function$;

revoke all on function public.admin_finance_queue_counts(boolean, jsonb) from public, anon, authenticated;
grant execute on function public.admin_finance_queue_counts(boolean, jsonb) to service_role;

-- ── 3) 배달 운영 알림 요약 ───────────────────────────────────────────────
drop function if exists public.admin_delivery_alert_summary(uuid, timestamptz);

create or replace function public.admin_delivery_alert_summary(
  p_admin uuid,
  p_today_start timestamptz,
  p_open_statuses text[] default null
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with st as (select coalesce(p_open_statuses, array['open', 'acknowledged', 'muted']) as open_statuses)
  select jsonb_build_object(
    'mine_open', count(*) filter (
      where e.assigned_admin_id = p_admin and e.event_status = any(st.open_statuses)),
    'unassigned_open', count(*) filter (
      where e.assigned_admin_id is null and e.event_status = any(st.open_statuses)),
    'escalated_active', count(*) filter (
      where e.escalation_count > 0 and e.event_status = any(st.open_statuses)),
    'today_resolved_mine', count(*) filter (
      where e.resolved_by = p_admin and e.event_status = 'resolved' and e.resolved_at >= p_today_start),
    'avg_handle_minutes_today_mine', round(avg(extract(epoch from (e.resolved_at - e.first_triggered_at)) / 60.0) filter (
      where e.resolved_by = p_admin and e.event_status = 'resolved' and e.resolved_at >= p_today_start
        and e.first_triggered_at is not null and e.resolved_at >= e.first_triggered_at))
  )
  from public.delivery_operation_alert_events e, st
  where e.event_status = any(st.open_statuses)
     or (e.event_status = 'resolved' and e.resolved_at >= p_today_start);
$function$;

revoke all on function public.admin_delivery_alert_summary(uuid, timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.admin_delivery_alert_summary(uuid, timestamptz, text[]) to service_role;

-- ── 1) 처리 대기 숫자 ────────────────────────────────────────────────────
create or replace function public.admin_action_queue_counts(p jsonb)
returns jsonb
language plpgsql
stable
set search_path to 'public'
as $function$ declare r jsonb := '{}'::jsonb; v bigint; v2 bigint; v3 bigint; v_rows jsonb; v_j jsonb; begin
begin select count(*) into v from public.store_point_charge_requests t where t.request_status::text = any(array(select jsonb_array_elements_text(p->'store_charge_statuses'))); r := r || jsonb_build_object('store_charges', v); exception when undefined_table then r := r || jsonb_build_object('store_charges', 0); when others then r := r || jsonb_build_object('store_charges', null); end;
begin select count(*) into v from public.business_cash_charge_requests t where t.status::text = p->>'cash_charge_status'; r := r || jsonb_build_object('cash_charges', v); exception when undefined_table then r := r || jsonb_build_object('cash_charges', 0); when others then r := r || jsonb_build_object('cash_charges', null); end;
begin select count(*) into v from public.point_charge_requests t where t.request_status::text = any(array(select jsonb_array_elements_text(p->'user_charge_statuses'))); r := r || jsonb_build_object('user_charges', v); exception when undefined_table then r := r || jsonb_build_object('user_charges', 0); when others then r := r || jsonb_build_object('user_charges', null); end;
-- 거래 신고 「거래글」 탭 (대상 = 신고 대상 등록부 reports → reports 칸: product·post·comment)
begin select count(*) into v from public.reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'trade_report_statuses'))) and t.target_type::text = any(array(select jsonb_array_elements_text(coalesce(p->'trade_report_target_types', '["product","post"]'::jsonb)))); r := r || jsonb_build_object('reports', v); exception when undefined_table then r := r || jsonb_build_object('reports', 0); when others then r := r || jsonb_build_object('reports', null); end;
begin select count(*) into v from public.reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'trade_report_statuses'))) and t.target_type::text = any(array(select jsonb_array_elements_text(coalesce(p->'trade_user_report_target_types', '["user"]'::jsonb)))); r := r || jsonb_build_object('trade_user_reports', v); exception when undefined_table then r := r || jsonb_build_object('trade_user_reports', 0); when others then r := r || jsonb_build_object('trade_user_reports', null); end;
-- 2026-12-04 (재감사 v2 §3): 거래 채팅 신고 = reports 채팅 대상 + 옛 chat_reports (채팅 신고 「거래 채팅」 탭과 같은 두 표)
if p ? 'trade_chat_report_target_types' then
begin
  select count(*) into v from public.reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'trade_report_statuses'))) and t.target_type::text = any(array(select jsonb_array_elements_text(p->'trade_chat_report_target_types')));
  begin
    select count(*) into v2 from public.chat_reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'chat_report_statuses'))) and t.report_type::text = any(array(select jsonb_array_elements_text(p->'chat_report_target_types')));
  exception when undefined_table then v2 := 0; end;
  r := r || jsonb_build_object('trade_chat_reports', v + v2);
exception when undefined_table then r := r || jsonb_build_object('trade_chat_reports', 0); when others then r := r || jsonb_build_object('trade_chat_reports', null); end;
end if;
-- 2026-12-04 (재감사 v2 §3): 피드 광고 신고 = 처리 대기 신고가 있는 광고 수 (광고·배너 › 제재 「신고된 광고」 목록 단위)
if p ? 'feed_ad_report_target_types' then
begin select count(distinct t.target_id) into v from public.reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'trade_report_statuses'))) and t.target_type::text = any(array(select jsonb_array_elements_text(p->'feed_ad_report_target_types'))); r := r || jsonb_build_object('feed_ad_reports', v); exception when undefined_table then r := r || jsonb_build_object('feed_ad_reports', 0); when others then r := r || jsonb_build_object('feed_ad_reports', null); end;
end if;
begin select count(*) into v from public.store_reports t where t.status::text = p->>'store_report_status' and (p->'store_report_target_types' is null or t.target_type::text = any(array(select jsonb_array_elements_text(p->'store_report_target_types')))); r := r || jsonb_build_object('store_reports', v); exception when undefined_table then r := r || jsonb_build_object('store_reports', 0); when others then r := r || jsonb_build_object('store_reports', null); end;
begin select count(*) into v from public.delivery_operation_alert_events t where t.event_status::text = any(array(select jsonb_array_elements_text(p->'delivery_alert_statuses'))); r := r || jsonb_build_object('delivery_alerts', v); exception when undefined_table then r := r || jsonb_build_object('delivery_alerts', 0); when others then r := r || jsonb_build_object('delivery_alerts', null); end;
-- 예전 앱 호환 (예전 인자 feed_ad_status 가 올 때만)
if p ? 'feed_ad_status' then
begin select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'start_at', x.start_at, 'end_at', x.end_at)), '[]'::jsonb) into v_rows from (select t.id, t.status::text, t.start_at, t.end_at from public.feed_ad_requests t left join public.feed_ad_campaigns fc on fc.id = t.campaign_id where t.status::text = p->>'feed_ad_status' and t.deleted_at is null and fc.deleted_at is null limit (p->>'feed_ad_scan_limit')::int) x; r := r || jsonb_build_object('feed_ad_rows', v_rows); exception when undefined_table then r := r || jsonb_build_object('feed_ad_rows', '[]'::jsonb); when others then r := r || jsonb_build_object('feed_ad_rows', null); end;
end if;
begin select count(*) into v from public.point_promotion_orders t where t.domain::text = p->>'trade_promo_domain' and public.admin_ads_map_raw_ops(t.order_status::text) = 'pending' and t.deleted_at is null; r := r || jsonb_build_object('trade_promo_pending', v); exception when undefined_table then r := r || jsonb_build_object('trade_promo_pending', 0); when others then r := r || jsonb_build_object('trade_promo_pending', null); end;
begin select count(*) into v from public.store_inquiries t where t.status::text = p->>'store_inquiry_status'; r := r || jsonb_build_object('store_inquiry_open', v); exception when undefined_table then r := r || jsonb_build_object('store_inquiry_open', 0); when others then r := r || jsonb_build_object('store_inquiry_open', null); end;
begin select count(*) into v from public.support_cases t where (p->'support_statuses' is null or jsonb_typeof(p->'support_statuses') = 'null' or t.status::text = any(array(select jsonb_array_elements_text(p->'support_statuses')))); r := r || jsonb_build_object('support_actionable', v); exception when undefined_table then r := r || jsonb_build_object('support_actionable', 0); when others then r := r || jsonb_build_object('support_actionable', null); end;
-- 신고 대상 묶음 수 (대상 종류 = 신고 대상 등록부 community_reports 칸)
begin select count(distinct (t.target_type, coalesce(t.target_id, ''))) into v from public.community_reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'community_report_statuses'))) and t.target_type::text = any(array(select jsonb_array_elements_text(coalesce(p->'community_report_target_types', '["post","comment","user"]'::jsonb)))); r := r || jsonb_build_object('community_reports', v); exception when undefined_table then r := r || jsonb_build_object('community_reports', 0); when others then r := r || jsonb_build_object('community_reports', null); end;
-- 2026-12-04 (재감사 v2 1-1): 모임 신고 처리 대기 (모임 신고 목록 「처리 대기」 = received·reviewing)
if p ? 'moim_report_statuses' then
begin select count(*) into v from public.moim_reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'moim_report_statuses'))); r := r || jsonb_build_object('moim_reports', v); exception when undefined_table then r := r || jsonb_build_object('moim_reports', 0); when others then r := r || jsonb_build_object('moim_reports', null); end;
end if;
begin select count(*) into v from public.stores t where t.approval_status::text = any(array(select jsonb_array_elements_text(p->'store_approval_statuses'))) and t.store_kind is distinct from 'sample'; r := r || jsonb_build_object('store_applications', v); exception when undefined_table then r := r || jsonb_build_object('store_applications', 0); when others then r := r || jsonb_build_object('store_applications', null); end;
begin select count(*) into v from public.store_orders t where t.needs_admin_attention = true and not (t.order_status::text = any(array(select jsonb_array_elements_text(p->'order_excluded_statuses')))) and t.created_at >= (p->>'order_active_from')::timestamptz; r := r || jsonb_build_object('orders_attention', v); exception when undefined_table then r := r || jsonb_build_object('orders_attention', 0); when others then r := r || jsonb_build_object('orders_attention', null); end;
begin select count(*) into v from public.store_sale_fee_obligations t where t.adjustment_status::text = p->>'settlement_status'; r := r || jsonb_build_object('settlements_actionable', v); exception when undefined_table then r := r || jsonb_build_object('settlements_actionable', 0); when others then r := r || jsonb_build_object('settlements_actionable', null); end;
begin select count(*) into v from public.coin_withdrawal_requests t where t.status::text = p->>'coin_withdrawal_status'; r := r || jsonb_build_object('coin_withdrawals', v); exception when undefined_table then r := r || jsonb_build_object('coin_withdrawals', 0); when others then r := r || jsonb_build_object('coin_withdrawals', null); end;
begin select count(*) into v from public.delivery_ad_partner_memberships t where t.status::text = p->>'partner_status'; r := r || jsonb_build_object('partner_pending', v); exception when undefined_table then r := r || jsonb_build_object('partner_pending', 0); when others then r := r || jsonb_build_object('partner_pending', null); end;
begin select count(*) into v from public.community_messenger_reports t where t.status::text = any(array(select jsonb_array_elements_text(p->'messenger_report_statuses'))); r := r || jsonb_build_object('messenger_actionable', v); exception when undefined_table then r := r || jsonb_build_object('messenger_actionable', 0); when others then r := r || jsonb_build_object('messenger_actionable', null); end;
-- 2026-12-04 (재감사 v2 5-2): 배달 광고 승인 대기 = 원장 delivery 판정 (lifecycle = coalesce(lifecycle_status,'DRAFT')) · 삭제 제외
begin
  select count(*) into v from (
    select upper(coalesce(c.lifecycle_status, 'DRAFT')) as l from public.store_paid_ad_campaigns c where c.deleted_at is null
    union all
    select upper(coalesce(c.lifecycle_status, 'DRAFT')) from public.store_banner_ad_campaigns c where c.deleted_at is null
  ) x
  where x.l in ('SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED')
     or (x.l not in ('REJECTED', 'ENDED', 'TERMINATED', 'ARCHIVED', 'EXHAUSTED', 'ACTIVE', 'SCHEDULED', 'APPROVED', 'DRAFT')
         and x.l not like 'PAUSED%' and public.admin_ads_map_raw_ops(x.l) = 'pending');
  r := r || jsonb_build_object('delivery_ad_ops', v);
exception when undefined_table or undefined_function then r := r || jsonb_build_object('delivery_ad_ops', 0); when others then r := r || jsonb_build_object('delivery_ad_ops', null); end;
-- 2026-12-04 (재감사 v2 5-2): 회원 피드 광고 신청 승인 대기 = 원장 feed_member (신청 행 + 신청 없는 회원 캠페인 · 이벤트 연결 제외)
begin
  select count(*) into v from public.feed_ad_requests rq left join public.feed_ad_campaigns c on c.id = rq.campaign_id
   where rq.deleted_at is null and c.deleted_at is null
     and public.admin_ads_map_raw_ops(case when c.id is not null then coalesce(c.status, 'draft') else rq.status end) = 'pending';
  select count(*) into v2 from public.feed_ad_campaigns c
   where c.deleted_at is null
     and not (c.request_id is not null and exists (select 1 from public.feed_ad_requests rq where rq.id = c.request_id))
     and upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED'
     and not exists (select 1 from public.platform_promotion_distributions d
                       join public.platform_events e on e.id = d.content_id and d.content_type = 'platform_event'
                      where d.channel_ref_type = 'feed_ad_campaign' and d.channel_ref_id = c.id)
     and public.admin_ads_map_raw_ops(coalesce(c.status, 'draft')) = 'pending';
  r := r || jsonb_build_object('feed_ad_requests', v + v2);
exception when undefined_table or undefined_function then r := r || jsonb_build_object('feed_ad_requests', 0); when others then r := r || jsonb_build_object('feed_ad_requests', null); end;
-- 2026-12-04 (재감사 v2 5-2): 팝업 승인 대기 — 사장님 팝업(popup_owner: 캠페인 + 캠페인 없는 신청) · 운영자 팝업·당겨서 새로고침
begin
  with q as (
    select (coalesce(c.presentation_type, '') = 'ptr_reveal') as is_ptr,
           (c.owner_store_id is null and c.owner_request_id is null) as ad,
           lower(coalesce(c.status, '')) as st, lower(coalesce(c.approval_status, '')) as ap,
           (lower(coalesce(c.status, '')) = 'pending_review' or lower(coalesce(c.approval_status, '')) = 'pending_review') as pr,
           c.status, c.start_at, c.end_at,
           exists (select 1 from public.platform_popup_creatives cr
                    where cr.campaign_id = c.id and cr.status = 'ready'
                      and lower(btrim(coalesce(cr.variant, ''))) not in ('tablet', 'logo')
                      and (coalesce(btrim(cr.asset_url), '') ~* '^https://'
                           or (ltrim(btrim(coalesce(cr.asset_path, '')), '/') <> '' and strpos(cr.asset_path, '..') = 0))) as has_creative
      from public.platform_popup_campaigns c
     where c.deleted_at is null
  ), j as (
    select q.*, (q.st not in ('ended', 'archived') and not (q.ap = 'rejected' or q.st = 'rejected')
                 and ((not q.ad and q.pr)
                      or (not q.pr and public.admin_ads_map_raw_ops(q.status) = 'pending'
                          and not ((q.st in ('draft', 'not_submitted') or q.ap = 'not_submitted')
                                   and (not q.has_creative or q.start_at is null or q.end_at is null))))) as ledger_pending
      from q
  )
  select count(*) filter (where not j.is_ptr and not j.ad and j.ledger_pending),
         count(*) filter (where (j.is_ptr or j.ad)
                            and (j.ledger_pending or (j.ad and j.pr and j.st not in ('ended', 'archived'))))
    into v, v3 from j;
  select count(*) into v2 from public.platform_popup_owner_requests rq
   where rq.deleted_at is null
     and not (rq.admin_campaign_id is not null and exists (select 1 from public.platform_popup_campaigns c where c.id = rq.admin_campaign_id))
     and public.admin_ads_map_raw_ops(rq.request_status) = 'pending';
  r := r || jsonb_build_object('platform_popup_pending', v + v2, 'operator_popup_pending', v3);
exception when undefined_table or undefined_function then r := r || jsonb_build_object('platform_popup_pending', 0, 'operator_popup_pending', 0); when others then r := r || jsonb_build_object('platform_popup_pending', null, 'operator_popup_pending', null); end;
begin select count(*) into v from public.platform_event_owner_requests t where t.request_status::text = any(array(select jsonb_array_elements_text(coalesce(p->'event_owner_request_statuses', '["submitted","under_review"]'::jsonb)))); r := r || jsonb_build_object('event_owner_requests', v); exception when undefined_table then r := r || jsonb_build_object('event_owner_requests', 0); when others then r := r || jsonb_build_object('event_owner_requests', null); end;
-- 2026-12-04 (재감사 v2 결정 5): 상품권 지급 · 플랫폼 쿠폰 지급 = 재무 처리 대기와 같은 식
if p ? 'gift_include_test' then
begin v_j := public.admin_queue_gift_payout_summary(coalesce((p->>'gift_include_test')::boolean, false)); r := r || jsonb_build_object('gift_payout_pending', (v_j->>'count')::bigint); exception when undefined_function or undefined_table then r := r || jsonb_build_object('gift_payout_pending', 0); when others then r := r || jsonb_build_object('gift_payout_pending', null); end;
begin v_j := public.admin_queue_platform_coupon_summary(coalesce((p->>'gift_include_test')::boolean, false)); r := r || jsonb_build_object('platform_coupon_payable', (v_j->>'count')::bigint); exception when undefined_function or undefined_table then r := r || jsonb_build_object('platform_coupon_payable', 0); when others then r := r || jsonb_build_object('platform_coupon_payable', null); end;
end if;
return r; end; $function$;
