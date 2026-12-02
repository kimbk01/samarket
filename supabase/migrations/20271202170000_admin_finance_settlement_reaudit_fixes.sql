-- 어드민 결제·정산 — 12-02 재감사 결함 수정 (읽기 전용 함수만 교체)
-- 1) 보관 기록 읽기 병목: plpgsql + jsonb 행 전체 distinct(매장 주문 1.38초) → SQL, id 기준 중복 제거(나중 백업 우선), 인라인 가능.
--    (12-02 조회: 12개 표 모두 행 수 = id 수 · 이후 겹치는 백업이 생겨도 두 번 세지 않는다)
-- 2) 근거 끊김: id 를 글자로 바꿔 비교(색인 못 씀) → uuid 로 비교. 보관 기록 화면에서는 신청 원본이 보관 기록에 있으면 끊김 아님
--    (광고 줄 105 중 88 이 보관 기록에 원본 있음).
-- 3) 상품권 지급 가능액을 매장마다 따로 계산(보관 기록은 매장마다 압축본 2개 다시 풂) → 한 번에 매장별 계산.
-- 4) 매장 주문 정산서가 주문 계산을 두 번 → 한 번. 매장 운영 정보 주문 3번 읽기 → 1번.
-- 5) 쿠폰 금액에 되돌린 쿠폰이 섞임 → 되돌리지 않은 것만 (되돌림 표시는 그대로).
-- 6) 회원 목록이 포인트 원장을 3번 읽음 → 한 번 읽어 재사용 (회원 장부는 회원 1명 조회 때 색인을 쓰도록 그대로 둠).

create or replace function public.admin_finance_arch(p_row anyelement, p_table text)
returns setof anyelement
language sql
stable
as $$
  -- 허용 표만 · 보관 묶음의 source_schema 는 백업 스키마 이름이라 표 이름으로만 찾는다
  -- 같은 행이 여러 묶음에 있으면 한 번만: id(없는 표는 행 전체) 기준, 나중 백업 우선
  select r.*
    from (select distinct on (coalesce(e.value ->> 'id', e.value::text)) e.value
            from archive.data_backups d
            cross join lateral jsonb_array_elements(d.payload) as e(value)
           where d.source_table = p_table
             and p_table = any (array['point_ledger', 'point_charge_requests', 'store_orders', 'gift_certificate_redemptions',
                              'store_coupon_redemptions', 'store_sale_fee_obligations', 'store_commission_adjustments',
                              'coin_withdrawal_requests', 'business_cash_accounts', 'store_economic_point_accounts',
                              'gift_certificate_revenue_ledger', 'gift_certificate_conversion_requests', 'feed_ad_requests'])
           order by coalesce(e.value ->> 'id', e.value::text), d.created_at desc) x
    cross join lateral jsonb_populate_record(p_row, x.value) r
$$;

drop function if exists public.admin_finance_point_orphan(text, text);
create or replace function public.admin_finance_point_orphan(p_related_type text, p_related_id text, p_archive boolean default false)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with k as (
    select lower(coalesce(p_related_type, '')) as t,
           substring(lower(coalesce(p_related_id, '')) from '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')::uuid as id
  )
  select case k.t
    when 'feed_ad_request' then
      not exists (select 1 from public.feed_ad_requests f where f.id = k.id)
      and not (coalesce(p_archive, false)
               and exists (select 1 from public.admin_finance_arch(null::public.feed_ad_requests, 'feed_ad_requests') a where a.id = k.id))
    when 'promotion_order' then
      not exists (select 1 from public.point_promotion_orders p where p.id = k.id)
    else false
  end
  from k;
$$;

-- 매장별 상품권 지급 가능액 (보관 기록 전용) — 운영 현재는 화면에 보이는 매장만 운영 함수로 1곳씩
create or replace function public.admin_finance_gift_available_set(p_archive boolean default false)
returns table (store_id uuid, available integer)
language sql
stable
security definer
set search_path = public
as $$
  select s.id, greatest(0, coalesce(r.amt, 0) - coalesce(c.amt, 0))::integer
    from public.stores s
    left join (select x.store_id, sum(x.amount)::integer as amt
                 from public.admin_finance_src_gift_certificate_revenue_ledger(true) x
                where x.entry_type in ('REVENUE_AVAILABLE', 'CONVERSION_APPROVE', 'REVERSED', 'RECOGNITION_CORRECTION',
                                       'CASH_OUT_HOLD', 'CASH_OUT_RELEASE', 'CASH_OUT_PAID', 'PAYOUT_PAID')
                group by x.store_id) r on r.store_id = s.id
    left join (select x.store_id, sum(x.amount)::integer as amt
                 from public.admin_finance_src_gift_certificate_conversion_requests(true) x
                where x.status = 'REQUESTED'
                group by x.store_id) c on c.store_id = s.id
   where coalesce(p_archive, false);
$$;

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
           coalesce(sum(cr.discount_amount_applied) filter (where cr.reversed_at is null), 0)::numeric as amount,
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
           case when public.admin_finance_point_orphan(l.related_type, l.related_id, p_archive) then 1 else 0 end as orphan_n,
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
  src as materialized (
    select * from public.admin_finance_src_point_ledger(p_archive)
  ),
  chs as materialized (
    select * from public.admin_finance_src_point_charge_requests(p_archive)
  ),
  users as (
    select l.user_id from src l
    union
    select c.user_id from chs c where c.request_status = 'approved'
  ),
  bal as (
    select l.user_id, sum(l.amount)::bigint as balance from src l group by l.user_id
  ),
  pr as (
    select l.user_id, l.amount::bigint as amount,
           public.admin_finance_point_category(l.entry_type, l.related_type) as cat,
           public.admin_finance_point_orphan(l.related_type, l.related_id, p_archive) as orphan
      from src l cross join prm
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
      from chs c cross join prm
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
    'gift_payable', case when coalesce(p_archive, false)
                      then (select coalesce(sum(g.available), 0)::bigint from public.admin_finance_gift_available_set(true) g
                             where g.store_id in (select id from scope))
                      else (select coalesce(sum(public.gift_certificate_store_revenue_available(sc.id)), 0)::bigint from scope sc)
                    end,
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
      join public.stores s on s.id = f.store_id
      cross join prm
     where prm.inc or s.store_kind <> 'legacy_test'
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
      select jsonb_agg(to_jsonb(r) || jsonb_build_object('gift_payable',
                         case when coalesce(p_archive, false) then coalesce(g.available, 0)
                              else public.gift_certificate_store_revenue_available(r.store_id) end)
                       order by r.sales desc, r.done_count desc, r.name, r.store_id)
        from page r
        left join public.admin_finance_gift_available_set(p_archive) g on g.store_id = r.store_id
    ), '[]'::jsonb)
  );
$$;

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
  with allf as materialized (
    select f.* from public.admin_finance_store_order_facts(null, null, p_store_id, p_archive) f
     where p_store_id is not null
  ),
  sel as (
    select f.* from allf f
     where (p_from is null or f.created_at >= (p_from::timestamp at time zone 'Asia/Manila'))
       and (p_to is null or f.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Manila'))
       and (f.gift_used > 0 or f.gift_reversed or f.store_coupon + f.platform_coupon > 0 or f.coupon_record
            or f.has_fee or f.mismatch)
  ),
  recent as (
    select f.* from allf f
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
    'order_count', (select count(*) from allf)
  );
$$;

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
           count(*) filter (where public.admin_finance_point_orphan(l.related_type, l.related_id, p_archive))::bigint as orphan_n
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

create or replace function public.admin_finance_store_info(p_store_id uuid, p_archive boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with o as (
    select count(*) as n, min(so.created_at) as first_at, max(so.created_at) as last_at
      from public.admin_finance_src_store_orders(p_archive) so where so.store_id = p_store_id
  ),
  w as materialized (
    select cw.created_at, cw.status, cw.amount from public.admin_finance_src_coin_withdrawal_requests(p_archive) cw
     where cw.store_id = p_store_id
  )
  select jsonb_build_object(
    'store', (select jsonb_build_object('id', s.id, 'name', s.store_name, 'kind', s.store_kind)
                from public.stores s where s.id = p_store_id),
    'order_count', (select n from o),
    'first_order_at', (select first_at from o),
    'last_order_at', (select last_at from o),
    'withdrawal_count', (select count(*) from w),
    'withdrawals', coalesce((
      select jsonb_agg(jsonb_build_object('created_at', w.created_at, 'status', w.status, 'amount', w.amount)
                       order by w.created_at desc)
        from (select * from w order by w.created_at desc limit 50) w
    ), '[]'::jsonb)
  );
$$;


-- 쓰지 않게 된 매장 1곳씩 계산 함수 정리 (상품권은 admin_finance_gift_available_set 하나로)
drop function if exists public.admin_finance_gift_available(uuid, boolean);

revoke all on function public.admin_finance_arch(anyelement, text) from public, anon, authenticated;
grant execute on function public.admin_finance_arch(anyelement, text) to service_role;
revoke all on function public.admin_finance_point_orphan(text, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_finance_point_orphan(text, text, boolean) to service_role;
revoke all on function public.admin_finance_gift_available_set(boolean) from public, anon, authenticated;
grant execute on function public.admin_finance_gift_available_set(boolean) to service_role;
