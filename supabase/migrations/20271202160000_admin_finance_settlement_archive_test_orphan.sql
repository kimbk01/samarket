-- 어드민 결제·정산 (/admin/finance) — 시안 남은 3건 (읽기 전용)
-- 시안: docs/audit/admin-finance-settlement-mockup-2026-12-01.html
--  1) 「운영 현재 | 삭제 전 보관 기록」 전환: 삭제 전 보관 기록 = archive.data_backups 압축본 행으로 같은 장부·정산서를 다시 계산한다.
--     → 회원·매장 장부/목록/정산서/포인트 줄/매장 정보 함수에 p_archive 추가. 처리 대기·관리자 조치는 지금 할 일이라 운영 현재만.
--  2) 「시험 지급」 분류: 포인트 원장 related_type 이 시험 실행 표식(qa_runtime · finance_f07_projection_proof · runtime_promo_probe · exit_gate)
--     인 줄. 「실제」에서 빼고 「시험 포함」에서만 칸으로 보인다. (시안을 만든 운영 조회와 같은 조건)
--  3) 「근거 끊김」 표식: 광고(feed_ad_request)·상위노출(promotion_order) 포인트 줄인데 연결된 신청/주문이 운영 표에 없는 줄.
--     (related_id 안의 uuid 로 feed_ad_requests · point_promotion_orders 를 찾는다. uuid 가 없으면 끊김)
-- 쓰기 없음. 호출: 서버(service_role)만.

-- 인자가 늘어나는 함수는 옛 형태를 지우고 다시 만든다(같은 이름 두 벌 방지).
drop function if exists public.admin_finance_member_ledger(date, date, text, uuid, integer, integer, boolean);
drop function if exists public.admin_finance_member_list(date, date, text, boolean, integer, integer, boolean);
drop function if exists public.admin_finance_store_ledger(date, date, text, uuid, integer, integer, boolean);
drop function if exists public.admin_finance_store_list(date, date, text, boolean, integer, integer, boolean);
drop function if exists public.admin_finance_store_order_settlement(uuid, date, date, integer, integer);
drop function if exists public.admin_finance_member_point_lines(uuid, integer, integer);
drop function if exists public.admin_finance_store_info(uuid);
drop function if exists public.admin_finance_store_order_facts(date, date, uuid);

-- ---------------------------------------------------------------------------------------------
-- 0) 보관 기록 행 읽기 — 표 이름은 허용 목록만. 같은 행이 여러 묶음에 있으면 한 번만.
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_finance_arch(p_row anyelement, p_table text)
returns setof anyelement
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_table not in ('point_ledger', 'point_charge_requests', 'store_orders', 'gift_certificate_redemptions',
                     'store_coupon_redemptions', 'store_sale_fee_obligations', 'store_commission_adjustments',
                     'coin_withdrawal_requests', 'business_cash_accounts', 'store_economic_point_accounts',
                     'gift_certificate_revenue_ledger', 'gift_certificate_conversion_requests') then
    raise exception 'admin_finance_arch: table not allowed';
  end if;
  -- 보관 묶음의 source_schema 는 백업 스키마 이름(예: backup_point_reset_20261201) — 표 이름으로만 찾는다
  return query
    select (jsonb_populate_record(p_row, x.e)).*
      from (select distinct e.value as e
              from archive.data_backups d
              cross join lateral jsonb_array_elements(d.payload) as e(value)
             where d.source_table = p_table) x;
end;
$$;

create or replace function public.admin_finance_src_point_ledger(p_archive boolean)
returns setof public.point_ledger
language sql
stable
as $$
  select * from public.point_ledger where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.point_ledger, 'point_ledger') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_point_charge_requests(p_archive boolean)
returns setof public.point_charge_requests
language sql
stable
as $$
  select * from public.point_charge_requests where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.point_charge_requests, 'point_charge_requests') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_store_orders(p_archive boolean)
returns setof public.store_orders
language sql
stable
as $$
  select * from public.store_orders where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.store_orders, 'store_orders') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_gift_certificate_redemptions(p_archive boolean)
returns setof public.gift_certificate_redemptions
language sql
stable
as $$
  select * from public.gift_certificate_redemptions where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.gift_certificate_redemptions, 'gift_certificate_redemptions') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_store_coupon_redemptions(p_archive boolean)
returns setof public.store_coupon_redemptions
language sql
stable
as $$
  select * from public.store_coupon_redemptions where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.store_coupon_redemptions, 'store_coupon_redemptions') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_store_sale_fee_obligations(p_archive boolean)
returns setof public.store_sale_fee_obligations
language sql
stable
as $$
  select * from public.store_sale_fee_obligations where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.store_sale_fee_obligations, 'store_sale_fee_obligations') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_store_commission_adjustments(p_archive boolean)
returns setof public.store_commission_adjustments
language sql
stable
as $$
  select * from public.store_commission_adjustments where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.store_commission_adjustments, 'store_commission_adjustments') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_coin_withdrawal_requests(p_archive boolean)
returns setof public.coin_withdrawal_requests
language sql
stable
as $$
  select * from public.coin_withdrawal_requests where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.coin_withdrawal_requests, 'coin_withdrawal_requests') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_business_cash_accounts(p_archive boolean)
returns setof public.business_cash_accounts
language sql
stable
as $$
  select * from public.business_cash_accounts where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.business_cash_accounts, 'business_cash_accounts') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_store_economic_point_accounts(p_archive boolean)
returns setof public.store_economic_point_accounts
language sql
stable
as $$
  select * from public.store_economic_point_accounts where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.store_economic_point_accounts, 'store_economic_point_accounts') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_gift_certificate_revenue_ledger(p_archive boolean)
returns setof public.gift_certificate_revenue_ledger
language sql
stable
as $$
  select * from public.gift_certificate_revenue_ledger where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.gift_certificate_revenue_ledger, 'gift_certificate_revenue_ledger') where coalesce(p_archive, false)
$$;
create or replace function public.admin_finance_src_gift_certificate_conversion_requests(p_archive boolean)
returns setof public.gift_certificate_conversion_requests
language sql
stable
as $$
  select * from public.gift_certificate_conversion_requests where not coalesce(p_archive, false)
  union all
  select * from public.admin_finance_arch(null::public.gift_certificate_conversion_requests, 'gift_certificate_conversion_requests') where coalesce(p_archive, false)
$$;

-- 상품권 지급 가능액 — 운영 현재는 운영 함수 그대로, 보관 기록은 같은 식을 보관 행으로
create or replace function public.admin_finance_gift_available(p_store_id uuid, p_archive boolean default false)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case when not coalesce(p_archive, false) then public.gift_certificate_store_revenue_available(p_store_id)
  else greatest(0,
    coalesce((select sum(r.amount)::integer from public.admin_finance_src_gift_certificate_revenue_ledger(true) r
               where r.store_id = p_store_id
                 and r.entry_type in ('REVENUE_AVAILABLE', 'CONVERSION_APPROVE', 'REVERSED', 'RECOGNITION_CORRECTION',
                                      'CASH_OUT_HOLD', 'CASH_OUT_RELEASE', 'CASH_OUT_PAID', 'PAYOUT_PAID')), 0)
    - coalesce((select sum(c.amount)::integer from public.admin_finance_src_gift_certificate_conversion_requests(true) c
                 where c.store_id = p_store_id and c.status = 'REQUESTED'), 0))::integer
  end;
$$;

-- 포인트 원장 줄 → 회원 장부 칸 (TS 짝: lib/finance/settlement/settlement-contract.ts pointLedgerSettlementCategory) — 「시험 지급」 추가
create or replace function public.admin_finance_point_category(p_entry_type text, p_related_type text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when lower(coalesce(p_entry_type, '')) = 'charge' or lower(coalesce(p_related_type, '')) = 'point_charge' then 'charge'
    when lower(coalesce(p_related_type, '')) in ('qa_runtime', 'finance_f07_projection_proof', 'runtime_promo_probe', 'exit_gate') then 'test'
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

-- 근거 끊김 — 광고·상위노출 포인트 줄의 신청/주문이 운영 표에 없다 (TS 짝: isPointLedgerOrphanType)
create or replace function public.admin_finance_point_orphan(p_related_type text, p_related_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case lower(coalesce(p_related_type, ''))
    when 'feed_ad_request' then not exists (
      select 1 from public.feed_ad_requests f
       where f.id::text = substring(lower(coalesce(p_related_id, '')) from '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'))
    when 'promotion_order' then not exists (
      select 1 from public.point_promotion_orders p
       where p.id::text = substring(lower(coalesce(p_related_id, '')) from '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'))
    else false
  end;
$$;

-- ---- admin_finance_store_order_facts
create or replace function public.admin_finance_store_order_facts(p_from date, p_to date, p_store_id uuid, p_archive boolean default false)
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
      from public.admin_finance_src_store_orders(p_archive) so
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
      from public.admin_finance_src_gift_certificate_redemptions(p_archive) r
     where r.order_id in (select id from o)
     group by r.order_id
  ),
  c as (
    select cr.order_id,
           sum(cr.discount_amount_applied)::numeric as amount,
           bool_or(cr.reversed_at is not null) as rev
      from public.admin_finance_src_store_coupon_redemptions(p_archive) cr
     where cr.order_id in (select id from o)
     group by cr.order_id
  ),
  f as (
    select ob.order_id,
           sum(coalesce(ob.standard_fee_minor, ob.original_fee_due_minor, ob.fee_due_minor, 0))::bigint as std,
           sum(coalesce(ob.relief_minor, 0))::bigint as rel,
           sum(coalesce(ob.original_fee_due_minor, ob.fee_due_minor, 0))::bigint as chg,
           sum(coalesce(ob.fee_outstanding_minor, 0))::bigint as outst
      from public.admin_finance_src_store_sale_fee_obligations(p_archive) ob
     where ob.order_id in (select id from o)
     group by ob.order_id
  ),
  a as (
    select ad.order_id,
           sum(coalesce(ad.cash_refund_minor, 0) + coalesce(ad.outstanding_cancel_minor, 0))::bigint as rf
      from public.admin_finance_src_store_commission_adjustments(p_archive) ad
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

-- ---- admin_finance_member_ledger
create or replace function public.admin_finance_member_ledger(
  p_from date default null,
  p_to date default null,
  p_unit text default 'day',
  p_user_id uuid default null,
  p_limit integer default 31,
  p_offset integer default 0,
  p_include_test boolean default false,
  p_archive boolean default false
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
           case when public.admin_finance_point_orphan(l.related_type, l.related_id) then 1 else 0 end as orphan_n,
           date_trunc(prm.unit, l.created_at at time zone 'Asia/Manila')::date as b
      from public.admin_finance_src_point_ledger(p_archive) l cross join prm
     where (p_user_id is null or l.user_id = p_user_id)
       and (prm.t0 is null or l.created_at >= prm.t0)
       and (prm.t1 is null or l.created_at < prm.t1)
       and (prm.inc or public.admin_finance_point_category(l.entry_type, l.related_type) <> 'test')
  ),
  ch as (
    select c.user_id, coalesce(c.payment_amount, 0)::bigint as php,
           (public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key) and not prm.inc) as excluded,
           date_trunc(prm.unit, coalesce(c.approved_at, c.processed_at, c.requested_at) at time zone 'Asia/Manila')::date as b
      from public.admin_finance_src_point_charge_requests(p_archive) c cross join prm
     where c.request_status = 'approved'
       and (p_user_id is null or c.user_id = p_user_id)
       and (prm.t0 is null or coalesce(c.approved_at, c.processed_at, c.requested_at) >= prm.t0)
       and (prm.t1 is null or coalesce(c.approved_at, c.processed_at, c.requested_at) < prm.t1)
  ),
  ev as (
    select pl.b, pl.user_id, pl.cat, pl.amount, 0::bigint as php, 0 as ch_n, 0::bigint as sb_php, pl.orphan_n from pl
    union all
    select ch.b, case when ch.excluded then null else ch.user_id end, null::text, 0::bigint,
           case when ch.excluded then 0 else ch.php end, case when ch.excluded then 0 else 1 end,
           case when ch.excluded then ch.php else 0 end, 0
      from ch
  ),
  agg as (
    select grouping(ev.b) as is_total, ev.b,
           coalesce(sum(ev.php), 0)::bigint as charge_php,
           coalesce(sum(ev.ch_n), 0)::bigint as charge_count,
           coalesce(sum(ev.sb_php), 0)::bigint as sandbox_php,
           coalesce(sum(ev.amount) filter (where ev.cat = 'charge'), 0)::bigint as cat_charge,
           coalesce(sum(ev.amount) filter (where ev.cat = 'admin'), 0)::bigint as cat_admin,
           coalesce(sum(ev.amount) filter (where ev.cat = 'test'), 0)::bigint as cat_test,
           coalesce(sum(ev.amount) filter (where ev.cat = 'reward'), 0)::bigint as cat_reward,
           coalesce(sum(ev.amount) filter (where ev.cat = 'reclaim'), 0)::bigint as cat_reclaim,
           coalesce(sum(ev.amount) filter (where ev.cat = 'ad'), 0)::bigint as cat_ad,
           coalesce(sum(ev.amount) filter (where ev.cat = 'promotion'), 0)::bigint as cat_promotion,
           coalesce(sum(ev.amount) filter (where ev.cat = 'gift'), 0)::bigint as cat_gift,
           coalesce(sum(ev.amount) filter (where ev.cat = 'other'), 0)::bigint as cat_other,
           coalesce(sum(ev.amount) filter (where ev.amount > 0), 0)::bigint as credit,
           coalesce(sum(ev.amount) filter (where ev.amount < 0), 0)::bigint as debit,
           coalesce(sum(ev.amount), 0)::bigint as net,
           coalesce(sum(ev.orphan_n), 0)::bigint as orphan_count,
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
    'balance', (select coalesce(sum(l.amount), 0)::bigint from public.admin_finance_src_point_ledger(p_archive) l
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

-- ---- admin_finance_member_list
create or replace function public.admin_finance_member_list(
  p_from date default null,
  p_to date default null,
  p_q text default null,
  p_active_only boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_include_test boolean default false,
  p_archive boolean default false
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
    select l.user_id from public.admin_finance_src_point_ledger(p_archive) l
    union
    select c.user_id from public.admin_finance_src_point_charge_requests(p_archive) c where c.request_status = 'approved'
  ),
  bal as (
    select l.user_id, sum(l.amount)::bigint as balance from public.admin_finance_src_point_ledger(p_archive) l group by l.user_id
  ),
  pr as (
    select l.user_id, l.amount::bigint as amount,
           public.admin_finance_point_category(l.entry_type, l.related_type) as cat,
           public.admin_finance_point_orphan(l.related_type, l.related_id) as orphan
      from public.admin_finance_src_point_ledger(p_archive) l cross join prm
     where (prm.t0 is null or l.created_at >= prm.t0)
       and (prm.t1 is null or l.created_at < prm.t1)
  ),
  per as (
    select pr.user_id,
           coalesce(sum(pr.amount) filter (where pr.cat = 'charge'), 0)::bigint as cat_charge,
           coalesce(sum(pr.amount) filter (where pr.cat = 'admin'), 0)::bigint as cat_admin,
           coalesce(sum(pr.amount) filter (where pr.cat = 'test'), 0)::bigint as cat_test,
           coalesce(sum(pr.amount) filter (where pr.cat = 'reward'), 0)::bigint as cat_reward,
           coalesce(sum(pr.amount) filter (where pr.cat = 'reclaim'), 0)::bigint as cat_reclaim,
           coalesce(sum(pr.amount) filter (where pr.cat = 'ad'), 0)::bigint as cat_ad,
           coalesce(sum(pr.amount) filter (where pr.cat = 'promotion'), 0)::bigint as cat_promotion,
           coalesce(sum(pr.amount) filter (where pr.cat = 'gift'), 0)::bigint as cat_gift,
           coalesce(sum(pr.amount) filter (where pr.cat = 'other'), 0)::bigint as cat_other,
           coalesce(sum(pr.amount) filter (where pr.amount > 0 and (prm.inc or pr.cat <> 'test')), 0)::bigint as credit,
           coalesce(sum(pr.amount) filter (where pr.amount < 0 and (prm.inc or pr.cat <> 'test')), 0)::bigint as debit,
           coalesce(sum(pr.amount) filter (where prm.inc or pr.cat <> 'test'), 0)::bigint as net,
           count(*) filter (where pr.cat = 'test')::bigint as test_count,
           count(*) filter (where pr.orphan)::bigint as orphan_count,
           count(*) filter (where prm.inc or pr.cat <> 'test')::bigint as line_count
      from pr cross join prm
     group by pr.user_id
  ),
  chp as (
    select c.user_id,
           coalesce(sum(c.payment_amount) filter (where prm.inc or not public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key)), 0)::bigint as charge_php,
           count(*) filter (where prm.inc or not public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key))::bigint as charge_count,
           coalesce(sum(c.payment_amount) filter (where public.admin_finance_is_sandbox_charge(c.payment_method, c.idempotency_key)), 0)::bigint as sandbox_php
      from public.admin_finance_src_point_charge_requests(p_archive) c cross join prm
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
           coalesce(per.cat_charge, 0) as cat_charge, coalesce(per.cat_admin, 0) as cat_admin, coalesce(per.cat_test, 0) as cat_test,
           coalesce(per.cat_reward, 0) as cat_reward, coalesce(per.cat_reclaim, 0) as cat_reclaim,
           coalesce(per.cat_ad, 0) as cat_ad, coalesce(per.cat_promotion, 0) as cat_promotion,
           coalesce(per.cat_gift, 0) as cat_gift, coalesce(per.cat_other, 0) as cat_other,
           coalesce(per.credit, 0) as credit, coalesce(per.debit, 0) as debit, coalesce(per.net, 0) as net,
           coalesce(per.test_count, 0) as test_count, coalesce(per.orphan_count, 0) as orphan_count,
           (coalesce(chp.sandbox_php, 0) > 0) as has_sandbox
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
       and (not coalesce(p_active_only, false) or coalesce(per.line_count, 0) > 0 or coalesce(chp.charge_count, 0) > 0)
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

-- ---- admin_finance_store_ledger
create or replace function public.admin_finance_store_ledger(
  p_from date default null,
  p_to date default null,
  p_unit text default 'day',
  p_store_id uuid default null,
  p_limit integer default 31,
  p_offset integer default 0,
  p_include_test boolean default false,
  p_archive boolean default false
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
      from public.admin_finance_store_order_facts(p_from, p_to, p_store_id, p_archive) fx cross join prm
     where fx.store_id in (select id from scope)
  ),
  w as (
    select date_trunc(prm.unit, cw.created_at at time zone 'Asia/Manila')::date as b, cw.store_id, cw.amount, cw.status
      from public.admin_finance_src_coin_withdrawal_requests(p_archive) cw cross join prm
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
    'gift_payable', (select coalesce(sum(public.admin_finance_gift_available(sc.id, p_archive)), 0)::bigint from scope sc),
    -- 지금 잔액(기간 무관): Cash = 센타보, Coin = Coin
    'cash_minor', (select coalesce(sum(ca.balance_minor), 0)::bigint
                     from public.admin_finance_src_business_cash_accounts(p_archive) ca where ca.store_id in (select id from scope)),
    'coin_balance', (select coalesce(sum(ea.balance), 0)::bigint
                       from public.admin_finance_src_store_economic_point_accounts(p_archive) ea where ea.store_id in (select id from scope)),
    'store', case when p_store_id is null then null else (
      select jsonb_build_object('id', s.id, 'name', s.store_name, 'kind', s.store_kind) from public.stores s where s.id = p_store_id) end,
    'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'is_total' order by r.b desc) from rows_page r), '[]'::jsonb)
  );
$$;

-- ---- admin_finance_store_list
create or replace function public.admin_finance_store_list(
  p_from date default null,
  p_to date default null,
  p_q text default null,
  p_active_only boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_include_test boolean default false,
  p_archive boolean default false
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
      from public.admin_finance_store_order_facts(p_from, p_to, null, p_archive) f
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
      from public.admin_finance_src_coin_withdrawal_requests(p_archive) cw cross join prm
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
      select jsonb_agg(to_jsonb(r) || jsonb_build_object('gift_payable', public.admin_finance_gift_available(r.store_id, p_archive))
                       order by r.sales desc, r.done_count desc, r.name, r.store_id)
        from page r
    ), '[]'::jsonb)
  );
$$;

-- ---- admin_finance_store_order_settlement
create or replace function public.admin_finance_store_order_settlement(
  p_store_id uuid,
  p_from date default null,
  p_to date default null,
  p_limit integer default 50,
  p_offset integer default 0,
  p_archive boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with sel as (
    select f.* from public.admin_finance_store_order_facts(p_from, p_to, p_store_id, p_archive) f
     where p_store_id is not null
       and (f.gift_used > 0 or f.gift_reversed or f.store_coupon + f.platform_coupon > 0 or f.coupon_record
            or f.has_fee or f.mismatch)
  ),
  recent as (
    select f.* from public.admin_finance_store_order_facts(null, null, p_store_id, p_archive) f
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
    'order_count', (select count(*) from public.admin_finance_src_store_orders(p_archive) so where so.store_id = p_store_id)
  );
$$;

-- ---- admin_finance_member_point_lines
create or replace function public.admin_finance_member_point_lines(
  p_user_id uuid,
  p_limit integer default 50,
  p_offset integer default 0,
  p_include_test boolean default false,
  p_archive boolean default false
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
           count(*)::bigint as n,
           count(*) filter (where public.admin_finance_point_orphan(l.related_type, l.related_id))::bigint as orphan_n
      from public.admin_finance_src_point_ledger(p_archive) l
     where p_user_id is not null and l.user_id = p_user_id
       and (coalesce(p_include_test, false) or public.admin_finance_point_category(l.entry_type, l.related_type) <> 'test')
     group by 1, 2
  )
  select jsonb_build_object(
    'balance', (select coalesce(sum(l.amount), 0)::bigint from public.admin_finance_src_point_ledger(p_archive) l where l.user_id = p_user_id),
    'member', (select jsonb_build_object(
                 'id', p.id,
                 'name', coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(p.username), ''), nullif(btrim(p.dibay_id), '')))
                 from public.profiles p where p.id = p_user_id),
    'total', (select count(*) from g),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('d', r.d, 'cat', r.cat, 'amount', r.amount, 'n', r.n, 'orphan_n', r.orphan_n) order by r.d desc, r.cat)
        from (select * from g order by d desc, cat
               limit least(greatest(coalesce(p_limit, 50), 0), 200)
               offset greatest(coalesce(p_offset, 0), 0)) r
    ), '[]'::jsonb)
  );
$$;

-- ---- admin_finance_store_info
create or replace function public.admin_finance_store_info(p_store_id uuid, p_archive boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'store', (select jsonb_build_object('id', s.id, 'name', s.store_name, 'kind', s.store_kind)
                from public.stores s where s.id = p_store_id),
    'order_count', (select count(*) from public.admin_finance_src_store_orders(p_archive) so where so.store_id = p_store_id),
    'first_order_at', (select min(so.created_at) from public.admin_finance_src_store_orders(p_archive) so where so.store_id = p_store_id),
    'last_order_at', (select max(so.created_at) from public.admin_finance_src_store_orders(p_archive) so where so.store_id = p_store_id),
    'withdrawal_count', (select count(*) from public.admin_finance_src_coin_withdrawal_requests(p_archive) cw where cw.store_id = p_store_id),
    'withdrawals', coalesce((
      select jsonb_agg(jsonb_build_object('created_at', w.created_at, 'status', w.status, 'amount', w.amount)
                       order by w.created_at desc)
        from (select cw.created_at, cw.status, cw.amount from public.admin_finance_src_coin_withdrawal_requests(p_archive) cw
               where cw.store_id = p_store_id order by cw.created_at desc limit 50) w
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- 권한: service_role 만
-- ---------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.admin_finance_arch(anyelement, text)',
    'public.admin_finance_gift_available(uuid, boolean)',
    'public.admin_finance_point_category(text, text)',
    'public.admin_finance_point_orphan(text, text)',
    'public.admin_finance_store_order_facts(date, date, uuid, boolean)',
    'public.admin_finance_member_ledger(date, date, text, uuid, integer, integer, boolean, boolean)',
    'public.admin_finance_member_list(date, date, text, boolean, integer, integer, boolean, boolean)',
    'public.admin_finance_store_ledger(date, date, text, uuid, integer, integer, boolean, boolean)',
    'public.admin_finance_store_list(date, date, text, boolean, integer, integer, boolean, boolean)',
    'public.admin_finance_store_order_settlement(uuid, date, date, integer, integer, boolean)',
    'public.admin_finance_member_point_lines(uuid, integer, integer, boolean, boolean)',
    'public.admin_finance_store_info(uuid, boolean)',
    'public.admin_finance_src_point_ledger(boolean)',
    'public.admin_finance_src_point_charge_requests(boolean)',
    'public.admin_finance_src_store_orders(boolean)',
    'public.admin_finance_src_gift_certificate_redemptions(boolean)',
    'public.admin_finance_src_store_coupon_redemptions(boolean)',
    'public.admin_finance_src_store_sale_fee_obligations(boolean)',
    'public.admin_finance_src_store_commission_adjustments(boolean)',
    'public.admin_finance_src_coin_withdrawal_requests(boolean)',
    'public.admin_finance_src_business_cash_accounts(boolean)',
    'public.admin_finance_src_store_economic_point_accounts(boolean)',
    'public.admin_finance_src_gift_certificate_revenue_ledger(boolean)',
    'public.admin_finance_src_gift_certificate_conversion_requests(boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
