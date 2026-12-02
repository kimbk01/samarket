-- 어드민 결제·정산 한 화면 (/admin/finance) — 읽기 전용 집계 함수
-- 근거: docs/audit/admin-finance-settlement-audit-2026-12-01.md §2 정산 정의 · 시안 admin-finance-settlement-mockup-2026-12-01.html
--       docs/store-commission-cash-settlement-ssot.md (판매 수수료·상품권 레일·쿠폰 Coin)
-- 호출: 서버(service_role)만. 어드민 API(/api/admin/finance/settlement)가 business 권한 확인 후 부른다.
-- 쓰기 없음 (모든 함수 STABLE/IMMUTABLE · SELECT 만).
-- 날짜 경계: 필리핀 시간(Asia/Manila). p_from·p_to 는 포함 날짜(Manila 달력). 주 = 월요일 시작(date_trunc('week')).
-- 매장 금액 날짜 기준 = 주문일(created_at, Manila). 상품권 되돌림·수수료 환급도 그 주문의 날짜에 넣는다.

-- ---------------------------------------------------------------------------------------------
-- 0) 보조 함수
-- ---------------------------------------------------------------------------------------------

create or replace function public.admin_finance_unit(p_unit text)
returns text
language sql
immutable
set search_path = public
as $$
  select case lower(coalesce(p_unit, '')) when 'week' then 'week' when 'month' then 'month' else 'day' end;
$$;

-- 포인트 원장 줄 → 회원 장부 칸 (TS 짝: lib/finance/settlement/settlement-contract.ts pointLedgerSettlementCategory)
create or replace function public.admin_finance_point_category(p_entry_type text, p_related_type text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when lower(coalesce(p_entry_type, '')) = 'charge' or lower(coalesce(p_related_type, '')) = 'point_charge' then 'charge'
    when lower(coalesce(p_entry_type, '')) in ('admin_credit', 'admin_debit', 'admin_adjust')
      or lower(coalesce(p_related_type, '')) = 'admin_manual' then 'admin'
    when lower(coalesce(p_related_type, '')) = 'community_reclaim' then 'reclaim'
    when lower(coalesce(p_entry_type, '')) = 'reward' or lower(coalesce(p_related_type, '')) = 'community_reward' then 'reward'
    when lower(coalesce(p_related_type, '')) = 'gift_certificate_purchase' then 'gift'
    when lower(coalesce(p_related_type, '')) in ('promotion_order', 'promoted_item') then 'promotion'
    when lower(coalesce(p_related_type, '')) in ('feed_ad_request', 'ad_application', 'trade_post_ad')
      or lower(coalesce(p_entry_type, '')) like 'ad\_%' then 'ad'
    else 'other'
  end;
$$;

-- Apple Sandbox 충전 = 실제 결제 아님 → 「충전 받은 금액」에서 뺀다 (TS 짝: isSandboxPointCharge)
create or replace function public.admin_finance_is_sandbox_charge(p_payment_method text, p_idempotency_key text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select lower(coalesce(p_payment_method, '')) like '%sandbox%'
      or lower(coalesce(p_idempotency_key, '')) like 'apple-sandbox:%';
$$;

-- 주문별 정산 사실 (매장 장부·매장 목록·주문별 정산 공용)
-- 금액 불일치(TS 짝: isOrderAmountMismatch): 상품 + 배달비 − 매장 쿠폰 − 플랫폼 쿠폰 − 상품권 ≠ 고객 결제.
-- 주문의 상품권 칸이 0 이고 되돌린 사용 기록이 있으면 그 되돌린 금액으로 계산한다(환불 뒤 상품권 칸 0 · 감사 S6).
create or replace function public.admin_finance_store_order_facts(p_from date, p_to date, p_store_id uuid)
returns table (
  order_id uuid,
  order_no text,
  store_id uuid,
  created_at timestamptz,
  order_status text,
  payment_method text,
  total_amount numeric,
  delivery_fee numeric,
  store_coupon numeric,
  platform_coupon numeric,
  gift_order numeric,
  payment numeric,
  gift_used numeric,
  gift_fee numeric,
  gift_net numeric,
  gift_reversed_amount numeric,
  gift_reversed boolean,
  coupon_record boolean,
  coupon_amount numeric,
  coupon_reversed boolean,
  has_fee boolean,
  fee_standard_minor bigint,
  fee_relief_minor bigint,
  fee_charged_minor bigint,
  fee_refund_minor bigint,
  fee_outstanding_minor bigint,
  mismatch boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with o as (
    select so.id, so.order_no, so.store_id, so.created_at, so.order_status, so.buyer_payment_method,
           coalesce(so.total_amount, 0)::numeric as total_amount,
           coalesce(so.delivery_fee_amount, 0)::numeric as delivery_fee,
           coalesce(so.store_funded_amount, 0)::numeric as store_coupon,
           coalesce(so.platform_funded_amount, 0)::numeric as platform_coupon,
           coalesce(so.gift_redemption_amount, 0)::numeric as gift_order,
           coalesce(so.payment_amount, 0)::numeric as payment
      from public.store_orders so
     where (p_store_id is null or so.store_id = p_store_id)
       and (p_from is null or so.created_at >= (p_from::timestamp at time zone 'Asia/Manila'))
       and (p_to is null or so.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Manila'))
  ),
  g as (
    select r.order_id,
           sum(r.redeemed_amount) filter (where not coalesce(r.reversed, false))::numeric as used,
           sum(r.platform_fee_amount) filter (where not coalesce(r.reversed, false))::numeric as fee,
           sum(r.merchant_net_amount) filter (where not coalesce(r.reversed, false))::numeric as net,
           sum(r.redeemed_amount) filter (where coalesce(r.reversed, false))::numeric as rev_amount,
           bool_or(coalesce(r.reversed, false)) as rev
      from public.gift_certificate_redemptions r
     where r.order_id in (select id from o)
     group by r.order_id
  ),
  c as (
    select cr.order_id,
           sum(cr.discount_amount_applied)::numeric as amount,
           bool_or(cr.reversed_at is not null) as rev
      from public.store_coupon_redemptions cr
     where cr.order_id in (select id from o)
     group by cr.order_id
  ),
  f as (
    select ob.order_id,
           sum(coalesce(ob.standard_fee_minor, ob.original_fee_due_minor, ob.fee_due_minor, 0))::bigint as std,
           sum(coalesce(ob.relief_minor, 0))::bigint as rel,
           sum(coalesce(ob.original_fee_due_minor, ob.fee_due_minor, 0))::bigint as chg,
           sum(coalesce(ob.fee_outstanding_minor, 0))::bigint as outst
      from public.store_sale_fee_obligations ob
     where ob.order_id in (select id from o)
     group by ob.order_id
  ),
  a as (
    select ad.order_id,
           sum(coalesce(ad.cash_refund_minor, 0) + coalesce(ad.outstanding_cancel_minor, 0))::bigint as rf
      from public.store_commission_adjustments ad
     where ad.order_id in (select id from o)
     group by ad.order_id
  )
  select o.id, o.order_no, o.store_id, o.created_at, o.order_status, o.buyer_payment_method,
         o.total_amount, o.delivery_fee, o.store_coupon, o.platform_coupon, o.gift_order, o.payment,
         coalesce(g.used, 0), coalesce(g.fee, 0), coalesce(g.net, 0), coalesce(g.rev_amount, 0), coalesce(g.rev, false),
         (c.order_id is not null), coalesce(c.amount, 0), coalesce(c.rev, false),
         (f.order_id is not null), coalesce(f.std, 0), coalesce(f.rel, 0), coalesce(f.chg, 0), coalesce(a.rf, 0), coalesce(f.outst, 0),
         (o.total_amount + o.delivery_fee - o.store_coupon - o.platform_coupon
            - case when o.gift_order > 0 then o.gift_order else coalesce(g.rev_amount, 0) end) <> o.payment
    from o
    left join g on g.order_id = o.id
    left join c on c.order_id = o.id
    left join f on f.order_id = o.id
    left join a on a.order_id = o.id;
$$;

-- ---------------------------------------------------------------------------------------------
-- 1) 회원 장부 — 일·주·월 묶음, 기간 합계, 보유 포인트(원장 전체 합계)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_member_ledger(
  p_from date default null,
  p_to date default null,
  p_unit text default 'day',
  p_user_id uuid default null,
  p_limit integer default 31,
  p_offset integer default 0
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
           case when p_to is null then null::timestamptz else ((p_to + 1)::timestamp at time zone 'Asia/Manila') end as t1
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
           public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key) as sandbox,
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
    select ch.b, case when ch.sandbox then null else ch.user_id end, null::text, 0::bigint,
           case when ch.sandbox then 0 else ch.php end, case when ch.sandbox then 0 else 1 end,
           case when ch.sandbox then ch.php else 0 end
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
-- 2) 회원 목록 — 원장·충전 기록이 있는 회원, 보유 포인트 많은 순 (p_active_only = 기간 정산서용: 기간 변동 있는 회원만)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_member_list(
  p_from date default null,
  p_to date default null,
  p_q text default null,
  p_active_only boolean default false,
  p_limit integer default 20,
  p_offset integer default 0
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
           nullif(btrim(coalesce(p_q, '')), '') as q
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
           coalesce(sum(c.payment_amount) filter (where not public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key)), 0)::bigint as charge_php,
           count(*) filter (where not public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key))::bigint as charge_count,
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
-- 3) 매장 장부 — 일·주·월 묶음, 기간 합계 (수수료는 센타보 minor 그대로, 화면이 PHP 소수 2자리로 바꾼다)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_store_ledger(
  p_from date default null,
  p_to date default null,
  p_unit text default 'day',
  p_store_id uuid default null,
  p_limit integer default 31,
  p_offset integer default 0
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
           case when p_to is null then null::timestamptz else ((p_to + 1)::timestamp at time zone 'Asia/Manila') end as t1
  ),
  x as (
    select fx.*, date_trunc(prm.unit, fx.created_at at time zone 'Asia/Manila')::date as b,
           fx.order_status = 'completed' as done,
           fx.order_status in ('cancelled', 'refunded') as cx
      from public.admin_finance_store_order_facts(p_from, p_to, p_store_id) fx cross join prm
  ),
  w as (
    select date_trunc(prm.unit, cw.created_at at time zone 'Asia/Manila')::date as b, cw.store_id, cw.amount, cw.status
      from public.coin_withdrawal_requests cw cross join prm
     where (p_store_id is null or cw.store_id = p_store_id)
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
           case when x.cx then x.payment else 0 end as cancel_amount,
           case when x.mismatch then 1 else 0 end as mismatch_n,
           0 as wd_n, 0::numeric as wd_paid
      from x
    union all
    select w.b, w.store_id, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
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
    'store_count', (select count(*) from public.stores s where p_store_id is null or s.id = p_store_id),
    -- 상품권 정산 대기 = 지금 지급 가능액(기간 무관 · 운영 함수 gift_certificate_store_revenue_available 합)
    'gift_payable', (select coalesce(sum(public.gift_certificate_store_revenue_available(s.id)), 0)::bigint
                       from public.stores s where p_store_id is null or s.id = p_store_id),
    'store', case when p_store_id is null then null else (
      select jsonb_build_object('id', s.id, 'name', s.store_name) from public.stores s where s.id = p_store_id) end,
    'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'is_total' order by r.b desc) from rows_page r), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 4) 매장 목록 — 모든 매장(주문 없는 매장 포함), 매출 많은 순 (p_active_only = 기간 정산서용)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_store_list(
  p_from date default null,
  p_to date default null,
  p_q text default null,
  p_active_only boolean default false,
  p_limit integer default 20,
  p_offset integer default 0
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
           nullif(btrim(coalesce(p_q, '')), '') as q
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
    select s.id as store_id, s.store_name as name,
           coalesce(per.done_count, 0) as done_count, coalesce(per.sales, 0) as sales,
           coalesce(per.store_coupon, 0) as store_coupon, coalesce(per.platform_coupon, 0) as platform_coupon,
           coalesce(per.gift_used, 0) as gift_used, coalesce(per.gift_fee, 0) as gift_fee, coalesce(per.gift_net, 0) as gift_net,
           coalesce(per.fee_count, 0) as fee_count,
           coalesce(per.fee_standard_minor, 0) as fee_standard_minor, coalesce(per.fee_relief_minor, 0) as fee_relief_minor,
           coalesce(per.fee_charged_minor, 0) as fee_charged_minor, coalesce(per.fee_refund_minor, 0) as fee_refund_minor,
           coalesce(per.fee_outstanding_minor, 0) as fee_outstanding_minor,
           coalesce(per.cancel_count, 0) as cancel_count, coalesce(per.cancel_amount, 0) as cancel_amount,
           coalesce(per.mismatch_count, 0) as mismatch_count, coalesce(per.order_count, 0) as order_count,
           coalesce(wd.coin_withdrawal_count, 0) as coin_withdrawal_count,
           coalesce(wd.coin_withdrawal_paid, 0) as coin_withdrawal_paid
      from public.stores s
      cross join prm
      left join per on per.store_id = s.id
      left join wd on wd.store_id = s.id
     where (prm.q is null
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
-- 5) 매장 주문별 정산 — 상품권·쿠폰·수수료가 있거나 금액이 맞지 않는 주문 + 최근 주문 5건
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
    'store', (select jsonb_build_object('id', s.id, 'name', s.store_name) from public.stores s where s.id = p_store_id),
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
-- 6) 처리 대기 — 건수·금액 (금액 단위: point_charge·gift_payout·platform_coupon = PHP, cash_charge·fee_review = 센타보, coin_withdrawal = Coin)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_queue_counts()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with gp as (
    select s.id, public.gift_certificate_store_revenue_available(s.id) as available from public.stores s
  ),
  pp as (
    select public.store_platform_payable_page(null, null, null, 'payable', 1, 0) -> 'summary' as summary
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
-- 7) 관리자 조치 — 금액 관련 감사 기록: 조치별 건수·최근 시각 (p_action 이 있으면 그 조치의 건별 목록)
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_action_log(
  p_action text default null,
  p_target_type text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with fa as (
    select al.* from public.audit_logs al
     where al.action in (
             'admin_point_credit', 'admin_point_debit', 'admin_point_adjust', 'admin_point_reconcile',
             'apple_iap.credit', 'apple_iap.refund_recover', 'apple_iap.refund_waive', 'apple_iap.refund_recredit',
             'business_cash.admin_adjust', 'store_coin.admin_adjust',
             'business_cash_charge.approve', 'business_cash_charge.reject',
             'coin_withdrawal.mark_paid', 'coin_withdrawal.reject', 'coin_withdrawal.approve',
             'gift_certificate.store_payout', 'gift_promo_obligation.settle',
             'store_commission.refund_approve', 'store_commission.refund_reject',
             'store_order.admin_complete_refund')
        or (al.target_type = 'point_charge_request' and al.action in ('approve', 'reject'))
  ),
  sel as (
    select fa.* from fa
     where p_action is not null
       and fa.action = p_action
       and (p_target_type is null or fa.target_type = p_target_type)
  )
  select jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('action', g.action, 'target_type', g.target_type, 'count', g.n, 'last_at', g.last_at)
                       order by g.last_at desc)
        from (select fa.action, fa.target_type, count(*) as n, max(fa.created_at) as last_at
                from fa group by fa.action, fa.target_type) g
    ), '[]'::jsonb),
    'total', (select count(*) from sel),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id,
               'created_at', r.created_at,
               'actor_type', r.actor_type,
               'actor_id', r.actor_id,
               'actor_name', (select coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(p.username), ''))
                                from public.profiles p where p.id = r.actor_id),
               'target_type', r.target_type,
               'target_id', r.target_id,
               'amount', coalesce(r.after_json ->> 'amount', r.after_json ->> 'amount_minor', r.after_json ->> 'delta',
                                  r.after_json ->> 'approved_minor'),
               'amount_key', case
                               when r.after_json ? 'amount' then 'amount'
                               when r.after_json ? 'amount_minor' then 'amount_minor'
                               when r.after_json ? 'delta' then 'delta'
                               when r.after_json ? 'approved_minor' then 'approved_minor'
                               else null end,
               'reason', coalesce(r.after_json ->> 'reason', r.after_json ->> 'public_reason', r.after_json ->> 'reject_reason',
                                  r.after_json ->> 'note', r.after_json ->> 'memo'))
             order by r.created_at desc)
        from (select * from sel order by created_at desc
               limit least(greatest(coalesce(p_limit, 50), 0), 200)
               offset greatest(coalesce(p_offset, 0), 0)) r
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 권한: service_role 만
-- ---------------------------------------------------------------------------------------------
revoke all on function public.admin_finance_unit(text) from public, anon, authenticated;
revoke all on function public.admin_finance_point_category(text, text) from public, anon, authenticated;
revoke all on function public.admin_finance_is_sandbox_charge(text, text) from public, anon, authenticated;
revoke all on function public.admin_finance_store_order_facts(date, date, uuid) from public, anon, authenticated;
revoke all on function public.admin_finance_member_ledger(date, date, text, uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_finance_member_list(date, date, text, boolean, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_finance_store_ledger(date, date, text, uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_finance_store_list(date, date, text, boolean, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_finance_store_order_settlement(uuid, date, date, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_finance_queue_counts() from public, anon, authenticated;
revoke all on function public.admin_finance_action_log(text, text, integer, integer) from public, anon, authenticated;

grant execute on function public.admin_finance_unit(text) to service_role;
grant execute on function public.admin_finance_point_category(text, text) to service_role;
grant execute on function public.admin_finance_is_sandbox_charge(text, text) to service_role;
grant execute on function public.admin_finance_store_order_facts(date, date, uuid) to service_role;
grant execute on function public.admin_finance_member_ledger(date, date, text, uuid, integer, integer) to service_role;
grant execute on function public.admin_finance_member_list(date, date, text, boolean, integer, integer) to service_role;
grant execute on function public.admin_finance_store_ledger(date, date, text, uuid, integer, integer) to service_role;
grant execute on function public.admin_finance_store_list(date, date, text, boolean, integer, integer) to service_role;
grant execute on function public.admin_finance_store_order_settlement(uuid, date, date, integer, integer) to service_role;
grant execute on function public.admin_finance_queue_counts() to service_role;
grant execute on function public.admin_finance_action_log(text, text, integer, integer) to service_role;
