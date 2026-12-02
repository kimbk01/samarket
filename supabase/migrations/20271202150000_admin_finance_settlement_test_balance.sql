-- 어드민 결제·정산 한 화면 (/admin/finance) — 시안 대조 보완 (읽기 전용)
-- 20271202140000_admin_finance_settlement_rpcs.sql 은 운영에 적용됨 → 그 파일은 고치지 않고 이 파일에서 교체한다.
--
-- 왜 (시안 docs/audit/admin-finance-settlement-mockup-2026-12-01.html 과 다른 점):
--  1) 「실제 | 시험 포함」 전환이 없었다. 시안: 「실제」 = 시험 매장(stores.store_kind = 'legacy_test')·Apple Sandbox 충전을 뺀다.
--     → 회원 장부·회원 목록·매장 장부·매장 목록·처리 대기(상품권 정산 · 플랫폼 쿠폰)에 p_include_test 추가.
--     매장 하나를 고른 경우(p_store_id)는 그 매장 숫자를 그대로 보인다.
--  2) 매장 상세 8번째 칸 「Cash · Coin」 잔액을 읽는 값이 없었다 → 매장 장부에 cash_minor(business_cash_accounts.balance_minor, 센타보)·
--     coin_balance(store_economic_point_accounts.balance, Coin) 추가.
--  3) 매장 상세 「취소 · 환불 (건)」 칸이 취소와 환불을 나눠 보인다 → refund_count 추가(cancel_count 는 취소+환불 그대로).
--  4) 시험 매장 표시(「시험」 표식) → 매장 목록 줄·매장 정보에 store_kind.
--  5) 회원 「내 포인트」 화면 보기 → admin_finance_member_point_lines (날짜·분류별 합계·건수).
--  6) 매장 「매장 운영」 정보 → admin_finance_store_info (구분·주문 수·첫/최근 주문·Coin 출금 신청).
-- 쓰기 없음. 호출: 서버(service_role)만.

-- 인자가 늘어나는 함수는 옛 형태를 지우고 다시 만든다(같은 이름 두 벌 방지).
drop function if exists public.admin_finance_member_ledger(date, date, text, uuid, integer, integer);
drop function if exists public.admin_finance_member_list(date, date, text, boolean, integer, integer);
drop function if exists public.admin_finance_store_ledger(date, date, text, uuid, integer, integer);
drop function if exists public.admin_finance_store_list(date, date, text, boolean, integer, integer);
drop function if exists public.admin_finance_queue_counts();

-- ---------------------------------------------------------------------------------------------
-- 1) 회원 장부 — 시험 포함이면 Apple Sandbox 충전도 「충전 받은 금액」에 넣는다
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_member_ledger(
  p_from date default null,
  p_to date default null,
  p_unit text default 'day',
  p_user_id uuid default null,
  p_limit integer default 31,
  p_offset integer default 0,
  p_include_test boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with prm as (
    select public.admin_finance_unit(p_unit) as unit,
           case when p_from is null then null::timestamptz else (p_from::timestamp at time zone 'Asia/Manila') end as t0,
           case when p_to is null then null::timestamptz else ((p_to + 1)::timestamp at time zone 'Asia/Manila') end as t1,
           coalesce(p_include_test, false) as inc
  ),
  pl as (
    select l.user_id, l.amount::bigint as amount,
           public.admin_finance_point_category(l.entry_type, l.related_type) as cat,
           date_trunc(prm.unit, l.created_at at time zone 'Asia/Manila')::date as b
      from public.point_ledger l cross join prm
     where (p_user_id is null or l.user_id = p_user_id)
       and (prm.t0 is null or l.created_at >= prm.t0)
       and (prm.t1 is null or l.created_at < prm.t1)
  ),
  ch as (
    select c.user_id, coalesce(c.payment_amount, 0)::bigint as php,
           (public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key) and not prm.inc) as excluded,
           date_trunc(prm.unit, coalesce(c.approved_at, c.processed_at, c.requested_at) at time zone 'Asia/Manila')::date as b
      from public.point_charge_requests c cross join prm
     where c.request_status = 'approved'
       and (p_user_id is null or c.user_id = p_user_id)
       and (prm.t0 is null or coalesce(c.approved_at, c.processed_at, c.requested_at) >= prm.t0)
       and (prm.t1 is null or coalesce(c.approved_at, c.processed_at, c.requested_at) < prm.t1)
  ),
  ev as (
    select pl.b, pl.user_id, pl.cat, pl.amount, 0::bigint as php, 0 as ch_n, 0::bigint as sb_php from pl
    union all
    select ch.b, case when ch.excluded then null else ch.user_id end, null::text, 0::bigint,
           case when ch.excluded then 0 else ch.php end, case when ch.excluded then 0 else 1 end,
           case when ch.excluded then ch.php else 0 end
      from ch
  ),
  agg as (
    select grouping(ev.b) as is_total, ev.b,
           coalesce(sum(ev.php), 0)::bigint as charge_php,
           coalesce(sum(ev.ch_n), 0)::bigint as charge_count,
           coalesce(sum(ev.sb_php), 0)::bigint as sandbox_php,
           coalesce(sum(ev.amount) filter (where ev.cat = 'charge'), 0)::bigint as cat_charge,
           coalesce(sum(ev.amount) filter (where ev.cat = 'admin'), 0)::bigint as cat_admin,
           coalesce(sum(ev.amount) filter (where ev.cat = 'reward'), 0)::bigint as cat_reward,
           coalesce(sum(ev.amount) filter (where ev.cat = 'reclaim'), 0)::bigint as cat_reclaim,
           coalesce(sum(ev.amount) filter (where ev.cat = 'ad'), 0)::bigint as cat_ad,
           coalesce(sum(ev.amount) filter (where ev.cat = 'promotion'), 0)::bigint as cat_promotion,
           coalesce(sum(ev.amount) filter (where ev.cat = 'gift'), 0)::bigint as cat_gift,
           coalesce(sum(ev.amount) filter (where ev.cat = 'other'), 0)::bigint as cat_other,
           coalesce(sum(ev.amount) filter (where ev.amount > 0), 0)::bigint as credit,
           coalesce(sum(ev.amount) filter (where ev.amount < 0), 0)::bigint as debit,
           coalesce(sum(ev.amount), 0)::bigint as net,
           count(distinct ev.user_id) as members
      from ev
     group by grouping sets ((ev.b), ())
  ),
  rows_page as (
    select a.*,
           case (select unit from prm)
             when 'week' then a.b + 6
             when 'month' then (a.b + interval '1 month' - interval '1 day')::date
             else a.b
           end as b_to
      from agg a
     where a.is_total = 0
     order by a.b desc
     limit least(greatest(coalesce(p_limit, 31), 0), 200)
     offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'unit', (select unit from prm),
    'total_buckets', (select count(*) from agg where is_total = 0),
    'totals', coalesce((select to_jsonb(t) - 'is_total' - 'b' from agg t where t.is_total = 1), '{}'::jsonb),
    'balance', (select coalesce(sum(l.amount), 0)::bigint from public.point_ledger l
                 where p_user_id is null or l.user_id = p_user_id),
    'member', case when p_user_id is null then null else (
      select jsonb_build_object(
        'id', p.id,
        'name', coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(p.username), ''), nullif(btrim(p.dibay_id), '')),
        'dibay_id', p.dibay_id)
        from public.profiles p where p.id = p_user_id) end,
    'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'is_total' order by r.b desc) from rows_page r), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 2) 회원 목록 — 시험 포함이면 Sandbox 충전도 「충전 받은 금액」에 넣는다
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_member_list(
  p_from date default null,
  p_to date default null,
  p_q text default null,
  p_active_only boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_include_test boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with prm as (
    select case when p_from is null then null::timestamptz else (p_from::timestamp at time zone 'Asia/Manila') end as t0,
           case when p_to is null then null::timestamptz else ((p_to + 1)::timestamp at time zone 'Asia/Manila') end as t1,
           nullif(btrim(coalesce(p_q, '')), '') as q,
           coalesce(p_include_test, false) as inc
  ),
  users as (
    select l.user_id from public.point_ledger l
    union
    select c.user_id from public.point_charge_requests c where c.request_status = 'approved'
  ),
  bal as (
    select l.user_id, sum(l.amount)::bigint as balance from public.point_ledger l group by l.user_id
  ),
  per as (
    select l.user_id,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'charge'), 0)::bigint as cat_charge,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'admin'), 0)::bigint as cat_admin,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'reward'), 0)::bigint as cat_reward,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'reclaim'), 0)::bigint as cat_reclaim,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'ad'), 0)::bigint as cat_ad,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'promotion'), 0)::bigint as cat_promotion,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'gift'), 0)::bigint as cat_gift,
           coalesce(sum(l.amount) filter (where public.admin_finance_point_category(l.entry_type, l.related_type) = 'other'), 0)::bigint as cat_other,
           coalesce(sum(l.amount) filter (where l.amount > 0), 0)::bigint as credit,
           coalesce(sum(l.amount) filter (where l.amount < 0), 0)::bigint as debit,
           coalesce(sum(l.amount), 0)::bigint as net
      from public.point_ledger l cross join prm
     where (prm.t0 is null or l.created_at >= prm.t0)
       and (prm.t1 is null or l.created_at < prm.t1)
     group by l.user_id
  ),
  chp as (
    select c.user_id,
           coalesce(sum(c.payment_amount) filter (where prm.inc or not public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key)), 0)::bigint as charge_php,
           count(*) filter (where prm.inc or not public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key))::bigint as charge_count,
           coalesce(sum(c.payment_amount) filter (where public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key)), 0)::bigint as sandbox_php
      from public.point_charge_requests c cross join prm
     where c.request_status = 'approved'
       and (prm.t0 is null or coalesce(c.approved_at, c.processed_at, c.requested_at) >= prm.t0)
       and (prm.t1 is null or coalesce(c.approved_at, c.processed_at, c.requested_at) < prm.t1)
     group by c.user_id
  ),
  base as (
    select u.user_id,
           coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(p.username), ''), nullif(btrim(p.dibay_id), '')) as name,
           p.dibay_id,
           coalesce(bal.balance, 0)::bigint as balance,
           coalesce(chp.charge_php, 0)::bigint as charge_php,
           coalesce(chp.charge_count, 0)::bigint as charge_count,
           coalesce(chp.sandbox_php, 0)::bigint as sandbox_php,
           coalesce(per.cat_charge, 0) as cat_charge, coalesce(per.cat_admin, 0) as cat_admin,
           coalesce(per.cat_reward, 0) as cat_reward, coalesce(per.cat_reclaim, 0) as cat_reclaim,
           coalesce(per.cat_ad, 0) as cat_ad, coalesce(per.cat_promotion, 0) as cat_promotion,
           coalesce(per.cat_gift, 0) as cat_gift, coalesce(per.cat_other, 0) as cat_other,
           coalesce(per.credit, 0) as credit, coalesce(per.debit, 0) as debit, coalesce(per.net, 0) as net
      from users u
      cross join prm
      left join public.profiles p on p.id = u.user_id
      left join bal on bal.user_id = u.user_id
      left join per on per.user_id = u.user_id
      left join chp on chp.user_id = u.user_id
     where (prm.q is null
            or u.user_id::text = prm.q
            or coalesce(p.nickname, '') ilike '%' || replace(replace(replace(prm.q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            or coalesce(p.username, '') ilike '%' || replace(replace(replace(prm.q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            or coalesce(p.dibay_id, '') ilike '%' || replace(replace(replace(prm.q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
       and (not coalesce(p_active_only, false) or per.user_id is not null or coalesce(chp.charge_count, 0) > 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.balance desc, r.user_id)
        from (select * from base order by balance desc, user_id
               limit least(greatest(coalesce(p_limit, 20), 0), 200)
               offset greatest(coalesce(p_offset, 0), 0)) r
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 3) 매장 장부 — 시험 매장 제외(실제) · 환불 건수 · Cash·Coin 잔액
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_store_ledger(
  p_from date default null,
  p_to date default null,
  p_unit text default 'day',
  p_store_id uuid default null,
  p_limit integer default 31,
  p_offset integer default 0,
  p_include_test boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with prm as (
    select public.admin_finance_unit(p_unit) as unit,
           case when p_from is null then null::timestamptz else (p_from::timestamp at time zone 'Asia/Manila') end as t0,
           case when p_to is null then null::timestamptz else ((p_to + 1)::timestamp at time zone 'Asia/Manila') end as t1,
           (coalesce(p_include_test, false) or p_store_id is not null) as inc
  ),
  scope as (
    select s.id, s.store_name
      from public.stores s cross join prm
     where (p_store_id is null or s.id = p_store_id)
       and (prm.inc or s.store_kind <> 'legacy_test')
  ),
  x as (
    select fx.*, date_trunc(prm.unit, fx.created_at at time zone 'Asia/Manila')::date as b,
           fx.order_status = 'completed' as done,
           fx.order_status in ('cancelled', 'refunded') as cx
      from public.admin_finance_store_order_facts(p_from, p_to, p_store_id) fx cross join prm
     where fx.store_id in (select id from scope)
  ),
  w as (
    select date_trunc(prm.unit, cw.created_at at time zone 'Asia/Manila')::date as b, cw.store_id, cw.amount, cw.status
      from public.coin_withdrawal_requests cw cross join prm
     where cw.store_id in (select id from scope)
       and (prm.t0 is null or cw.created_at >= prm.t0)
       and (prm.t1 is null or cw.created_at < prm.t1)
  ),
  ev as (
    select x.b, x.store_id,
           case when x.done then 1 else 0 end as done_n,
           case when x.done then x.payment else 0 end as sales,
           case when x.done then x.store_coupon else 0 end as store_coupon,
           case when x.done then x.platform_coupon else 0 end as platform_coupon,
           case when x.done then x.gift_used else 0 end as gift_used,
           case when x.done then x.gift_fee else 0 end as gift_fee,
           case when x.done then x.gift_net else 0 end as gift_net,
           case when x.has_fee then 1 else 0 end as fee_n,
           x.fee_standard_minor, x.fee_relief_minor, x.fee_charged_minor, x.fee_refund_minor, x.fee_outstanding_minor,
           case when x.cx then 1 else 0 end as cancel_n,
           case when x.order_status = 'refunded' then 1 else 0 end as refund_n,
           case when x.cx then x.payment else 0 end as cancel_amount,
           case when x.mismatch then 1 else 0 end as mismatch_n,
           0 as wd_n, 0::numeric as wd_paid
      from x
    union all
    select w.b, w.store_id, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
           case when w.status = 'PAID' then w.amount else 0 end
      from w
  ),
  agg as (
    select grouping(ev.b) as is_total, ev.b,
           coalesce(sum(ev.done_n), 0)::bigint as done_count,
           coalesce(sum(ev.sales), 0)::numeric as sales,
           coalesce(sum(ev.store_coupon), 0)::numeric as store_coupon,
           coalesce(sum(ev.platform_coupon), 0)::numeric as platform_coupon,
           coalesce(sum(ev.gift_used), 0)::numeric as gift_used,
           coalesce(sum(ev.gift_fee), 0)::numeric as gift_fee,
           coalesce(sum(ev.gift_net), 0)::numeric as gift_net,
           coalesce(sum(ev.fee_n), 0)::bigint as fee_count,
           coalesce(sum(ev.fee_standard_minor), 0)::bigint as fee_standard_minor,
           coalesce(sum(ev.fee_relief_minor), 0)::bigint as fee_relief_minor,
           coalesce(sum(ev.fee_charged_minor), 0)::bigint as fee_charged_minor,
           coalesce(sum(ev.fee_refund_minor), 0)::bigint as fee_refund_minor,
           coalesce(sum(ev.fee_outstanding_minor), 0)::bigint as fee_outstanding_minor,
           coalesce(sum(ev.cancel_n), 0)::bigint as cancel_count,
           coalesce(sum(ev.refund_n), 0)::bigint as refund_count,
           coalesce(sum(ev.cancel_amount), 0)::numeric as cancel_amount,
           coalesce(sum(ev.mismatch_n), 0)::bigint as mismatch_count,
           coalesce(sum(ev.wd_n), 0)::bigint as coin_withdrawal_count,
           coalesce(sum(ev.wd_paid), 0)::numeric as coin_withdrawal_paid,
           count(distinct ev.store_id) filter (where ev.done_n > 0) as stores_with_sales
      from ev
     group by grouping sets ((ev.b), ())
  ),
  rows_page as (
    select a.*,
           case (select unit from prm)
             when 'week' then a.b + 6
             when 'month' then (a.b + interval '1 month' - interval '1 day')::date
             else a.b
           end as b_to
      from agg a
     where a.is_total = 0
     order by a.b desc
     limit least(greatest(coalesce(p_limit, 31), 0), 200)
     offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'unit', (select unit from prm),
    'total_buckets', (select count(*) from agg where is_total = 0),
    'totals', coalesce((select to_jsonb(t) - 'is_total' - 'b' from agg t where t.is_total = 1), '{}'::jsonb),
    'store_count', (select count(*) from scope),
    -- 상품권 정산 대기 = 지금 지급 가능액(기간 무관 · 운영 함수 gift_certificate_store_revenue_available 합)
    'gift_payable', (select coalesce(sum(public.gift_certificate_store_revenue_available(sc.id)), 0)::bigint from scope sc),
    -- 지금 잔액(기간 무관): Cash = 센타보, Coin = Coin
    'cash_minor', (select coalesce(sum(ca.balance_minor), 0)::bigint
                     from public.business_cash_accounts ca where ca.store_id in (select id from scope)),
    'coin_balance', (select coalesce(sum(ea.balance), 0)::bigint
                       from public.store_economic_point_accounts ea where ea.store_id in (select id from scope)),
    'store', case when p_store_id is null then null else (
      select jsonb_build_object('id', s.id, 'name', s.store_name, 'kind', s.store_kind) from public.stores s where s.id = p_store_id) end,
    'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'is_total' order by r.b desc) from rows_page r), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 4) 매장 목록 — 시험 매장 제외(실제) · 매장 구분 · 환불 건수
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_store_list(
  p_from date default null,
  p_to date default null,
  p_q text default null,
  p_active_only boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_include_test boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with prm as (
    select case when p_from is null then null::timestamptz else (p_from::timestamp at time zone 'Asia/Manila') end as t0,
           case when p_to is null then null::timestamptz else ((p_to + 1)::timestamp at time zone 'Asia/Manila') end as t1,
           nullif(btrim(coalesce(p_q, '')), '') as q,
           coalesce(p_include_test, false) as inc
  ),
  fx as (
    select f.*, f.order_status = 'completed' as done, f.order_status in ('cancelled', 'refunded') as cx
      from public.admin_finance_store_order_facts(p_from, p_to, null) f
  ),
  per as (
    select fx.store_id,
           count(*) filter (where fx.done)::bigint as done_count,
           coalesce(sum(fx.payment) filter (where fx.done), 0)::numeric as sales,
           coalesce(sum(fx.store_coupon) filter (where fx.done), 0)::numeric as store_coupon,
           coalesce(sum(fx.platform_coupon) filter (where fx.done), 0)::numeric as platform_coupon,
           coalesce(sum(fx.gift_used) filter (where fx.done), 0)::numeric as gift_used,
           coalesce(sum(fx.gift_fee) filter (where fx.done), 0)::numeric as gift_fee,
           coalesce(sum(fx.gift_net) filter (where fx.done), 0)::numeric as gift_net,
           count(*) filter (where fx.has_fee)::bigint as fee_count,
           coalesce(sum(fx.fee_standard_minor), 0)::bigint as fee_standard_minor,
           coalesce(sum(fx.fee_relief_minor), 0)::bigint as fee_relief_minor,
           coalesce(sum(fx.fee_charged_minor), 0)::bigint as fee_charged_minor,
           coalesce(sum(fx.fee_refund_minor), 0)::bigint as fee_refund_minor,
           coalesce(sum(fx.fee_outstanding_minor), 0)::bigint as fee_outstanding_minor,
           count(*) filter (where fx.cx)::bigint as cancel_count,
           count(*) filter (where fx.order_status = 'refunded')::bigint as refund_count,
           coalesce(sum(fx.payment) filter (where fx.cx), 0)::numeric as cancel_amount,
           count(*) filter (where fx.mismatch)::bigint as mismatch_count,
           count(*)::bigint as order_count
      from fx
     group by fx.store_id
  ),
  wd as (
    select cw.store_id, count(*)::bigint as coin_withdrawal_count,
           coalesce(sum(cw.amount) filter (where cw.status = 'PAID'), 0)::numeric as coin_withdrawal_paid
      from public.coin_withdrawal_requests cw cross join prm
     where (prm.t0 is null or cw.created_at >= prm.t0)
       and (prm.t1 is null or cw.created_at < prm.t1)
     group by cw.store_id
  ),
  base as (
    select s.id as store_id, s.store_name as name, s.store_kind as kind,
           coalesce(per.done_count, 0) as done_count, coalesce(per.sales, 0) as sales,
           coalesce(per.store_coupon, 0) as store_coupon, coalesce(per.platform_coupon, 0) as platform_coupon,
           coalesce(per.gift_used, 0) as gift_used, coalesce(per.gift_fee, 0) as gift_fee, coalesce(per.gift_net, 0) as gift_net,
           coalesce(per.fee_count, 0) as fee_count,
           coalesce(per.fee_standard_minor, 0) as fee_standard_minor, coalesce(per.fee_relief_minor, 0) as fee_relief_minor,
           coalesce(per.fee_charged_minor, 0) as fee_charged_minor, coalesce(per.fee_refund_minor, 0) as fee_refund_minor,
           coalesce(per.fee_outstanding_minor, 0) as fee_outstanding_minor,
           coalesce(per.cancel_count, 0) as cancel_count, coalesce(per.refund_count, 0) as refund_count,
           coalesce(per.cancel_amount, 0) as cancel_amount,
           coalesce(per.mismatch_count, 0) as mismatch_count, coalesce(per.order_count, 0) as order_count,
           coalesce(wd.coin_withdrawal_count, 0) as coin_withdrawal_count,
           coalesce(wd.coin_withdrawal_paid, 0) as coin_withdrawal_paid
      from public.stores s
      cross join prm
      left join per on per.store_id = s.id
      left join wd on wd.store_id = s.id
     where (prm.inc or s.store_kind <> 'legacy_test')
       and (prm.q is null
            or s.id::text = prm.q
            or coalesce(s.store_name, '') ilike '%' || replace(replace(replace(prm.q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
       and (not coalesce(p_active_only, false) or per.store_id is not null or wd.store_id is not null)
  ),
  page as (
    select * from base
     order by sales desc, done_count desc, name, store_id
     limit least(greatest(coalesce(p_limit, 20), 0), 200)
     offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object('gift_payable', public.gift_certificate_store_revenue_available(r.store_id))
                       order by r.sales desc, r.done_count desc, r.name, r.store_id)
        from page r
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 5) 매장 주문별 정산 — 인자 그대로, 매장 구분(kind)만 더한다
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_store_order_settlement(
  p_store_id uuid,
  p_from date default null,
  p_to date default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with sel as (
    select f.* from public.admin_finance_store_order_facts(p_from, p_to, p_store_id) f
     where p_store_id is not null
       and (f.gift_used > 0 or f.gift_reversed or f.store_coupon + f.platform_coupon > 0 or f.coupon_record
            or f.has_fee or f.mismatch)
  ),
  recent as (
    select f.* from public.admin_finance_store_order_facts(null, null, p_store_id) f
     where p_store_id is not null
     order by f.created_at desc
     limit 5
  )
  select jsonb_build_object(
    'store', (select jsonb_build_object('id', s.id, 'name', s.store_name, 'kind', s.store_kind) from public.stores s where s.id = p_store_id),
    'total', (select count(*) from sel),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at desc)
        from (select * from sel order by created_at desc
               limit least(greatest(coalesce(p_limit, 50), 0), 200)
               offset greatest(coalesce(p_offset, 0), 0)) r
    ), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from recent r), '[]'::jsonb),
    'order_count', (select count(*) from public.store_orders so where so.store_id = p_store_id)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 6) 처리 대기 — 「실제」면 상품권 정산 지급·플랫폼 쿠폰 지급 의무에서 시험 매장을 뺀다 (시안 queueRows)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_queue_counts(p_include_test boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with gp as (
    select s.id, public.gift_certificate_store_revenue_available(s.id) as available
      from public.stores s
     where coalesce(p_include_test, false) or s.store_kind <> 'legacy_test'
  ),
  pp as (
    select public.store_platform_payable_page(
             case when coalesce(p_include_test, false) then null::uuid[]
                  else coalesce((select array_agg(s.id) from public.stores s where s.store_kind <> 'legacy_test'), '{}'::uuid[]) end,
             null, null, 'payable', 1, 0) -> 'summary' as summary
  )
  select jsonb_build_object(
    'point_charge', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(c.payment_amount), 0))
                       from public.point_charge_requests c
                      where c.request_status in ('pending', 'waiting_confirm', 'on_hold')),
    'cash_charge', (select jsonb_build_object('count', count(*), 'amount_minor', coalesce(sum(r.amount_minor), 0))
                      from public.business_cash_charge_requests r where r.status = 'PENDING'),
    'coin_withdrawal', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(w.amount), 0))
                          from public.coin_withdrawal_requests w where w.status = 'REQUESTED'),
    'gift_payout', (select jsonb_build_object('count', count(*) filter (where gp.available > 0),
                                              'amount', coalesce(sum(gp.available) filter (where gp.available > 0), 0))
                      from gp),
    'fee_review', (select jsonb_build_object('count', count(*),
                                             'amount_minor', coalesce(sum(coalesce(ob.original_fee_due_minor, ob.fee_due_minor, 0)), 0))
                     from public.store_sale_fee_obligations ob where ob.adjustment_status = 'review_required'),
    'platform_coupon', (select jsonb_build_object('count', coalesce((pp.summary ->> 'payable_orders')::bigint, 0),
                                                  'amount', coalesce((pp.summary ->> 'payable_php')::numeric, 0))
                          from pp)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 7) 회원 「내 포인트」 화면 — 날짜(필리핀)·분류별 합계·건수, 최근 순 (회원 화면과 같은 원장 합계)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_member_point_lines(
  p_user_id uuid,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with g as (
    select (l.created_at at time zone 'Asia/Manila')::date as d,
           public.admin_finance_point_category(l.entry_type, l.related_type) as cat,
           sum(l.amount)::bigint as amount,
           count(*)::bigint as n
      from public.point_ledger l
     where p_user_id is not null and l.user_id = p_user_id
     group by 1, 2
  )
  select jsonb_build_object(
    'balance', (select coalesce(sum(l.amount), 0)::bigint from public.point_ledger l where l.user_id = p_user_id),
    'member', (select jsonb_build_object(
                 'id', p.id,
                 'name', coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(p.username), ''), nullif(btrim(p.dibay_id), '')))
                 from public.profiles p where p.id = p_user_id),
    'total', (select count(*) from g),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('d', r.d, 'cat', r.cat, 'amount', r.amount, 'n', r.n) order by r.d desc, r.cat)
        from (select * from g order by d desc, cat
               limit least(greatest(coalesce(p_limit, 50), 0), 200)
               offset greatest(coalesce(p_offset, 0), 0)) r
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 8) 매장 운영 정보 — 구분·주문 수·첫/최근 주문·Coin 출금 신청(최근 50건)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_store_info(p_store_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'store', (select jsonb_build_object('id', s.id, 'name', s.store_name, 'kind', s.store_kind)
                from public.stores s where s.id = p_store_id),
    'order_count', (select count(*) from public.store_orders so where so.store_id = p_store_id),
    'first_order_at', (select min(so.created_at) from public.store_orders so where so.store_id = p_store_id),
    'last_order_at', (select max(so.created_at) from public.store_orders so where so.store_id = p_store_id),
    'withdrawal_count', (select count(*) from public.coin_withdrawal_requests cw where cw.store_id = p_store_id),
    'withdrawals', coalesce((
      select jsonb_agg(jsonb_build_object('created_at', w.created_at, 'status', w.status, 'amount', w.amount)
                       order by w.created_at desc)
        from (select cw.created_at, cw.status, cw.amount from public.coin_withdrawal_requests cw
               where cw.store_id = p_store_id order by cw.created_at desc limit 50) w
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 권한: service_role 만
-- ---------------------------------------------------------------------------------------------
revoke all on function public.admin_finance_member_ledger(date, date, text, uuid, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_member_list(date, date, text, boolean, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_store_ledger(date, date, text, uuid, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_store_list(date, date, text, boolean, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_store_order_settlement(uuid, date, date, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_finance_queue_counts(boolean) from public, anon, authenticated;
revoke all on function public.admin_finance_member_point_lines(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_finance_store_info(uuid) from public, anon, authenticated;

grant execute on function public.admin_finance_member_ledger(date, date, text, uuid, integer, integer, boolean) to service_role;
grant execute on function public.admin_finance_member_list(date, date, text, boolean, integer, integer, boolean) to service_role;
grant execute on function public.admin_finance_store_ledger(date, date, text, uuid, integer, integer, boolean) to service_role;
grant execute on function public.admin_finance_store_list(date, date, text, boolean, integer, integer, boolean) to service_role;
grant execute on function public.admin_finance_store_order_settlement(uuid, date, date, integer, integer) to service_role;
grant execute on function public.admin_finance_queue_counts(boolean) to service_role;
grant execute on function public.admin_finance_member_point_lines(uuid, integer, integer) to service_role;
grant execute on function public.admin_finance_store_info(uuid) to service_role;
