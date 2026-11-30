-- =============================================================================
-- 광고 제재 · 광고 제한 · 매장 팝업 중간 종료 환급 (설계 docs/audit/ads-contract-redesign-2026-11-30/plan.html v3 §7
--   · impl-spec §6 · Owner 「권장안대로 승인」 2026-12-01)
-- **운영 DB 적용은 Owner 승인 후.** 함수 본문은 ASCII 만 쓴다.
--
-- 1) 표 public.ad_advertiser_restrictions — 광고 제한(회원·매장 단위 광고 구매·신청 막기)
--      subject_type member|store · subject_id · starts_at · ends_at(null = 영구) · reason_code 5개 · memo ·
--      created_by · created_at · lifted_at · lifted_by. RLS 켬 · anon/authenticated 권한 없음(서버 service_role 만).
-- 2) 표 public.ad_sanction_events — 제재 종료 기록(광고 kind·id · 사유 코드 · 메모 · 처리 관리자 · 신고 id · 환급액 0).
-- 3) 함수 public.ad_advertiser_is_restricted(p_subject_type, p_subject_id) → boolean (service_role 전용)
-- 4) 함수 public.admin_ad_sanction_record(...) → jsonb — 제재 종료 기록 1행 + (신고 id 가 있으면) 그 피드 배너 신고를
--      sanctioned 로 처리(처리 결과가 신고에 남는다) 한 트랜잭션.
-- 5) 함수 public.admin_platform_popup_owner_end_with_refund(p_campaign_id, p_admin, p_fault, p_reason, p_preview) → jsonb
--      사장님 유료 팝업 중간 종료. 배달 광고 종료(admin_delivery_ad_end_with_refund 20271105100100)와 같은 규칙:
--      · 결제액 = delivery_ad_canonical_bc_fundings (product_kind 'platform_popup', application_id = 사장님 신청 id,
--        status SECURED) 의 amount_minor (owner_submit_platform_popup_request 20270604150100 이 차감 때 만든 행)
--      · 운영 사유(operator) 만 환급 = floor(결제액 × 남은 초 / 전체 초) · 그 밖(owner·member·none) = 0
--      · 기간 = 캠페인 start_at/end_at (없으면 신청 requested_start_at/requested_end_at) · 둘 다 없으면 환급 0(period_unknown)
--      · 원장 business_cash_ledger AD_REFUND credit · idempotency_key 'platform-popup-end-refund:<campaignId>' → 1회
--        (기존 business_cash_delivery_ad_refund 는 전액 환급 + funding REFUNDED 전용이라 부분 환급에 쓸 수 없다 —
--         배달 종료 환급 함수와 같은 방식으로 잔액·원장을 직접 쓴다. funding 행은 SECURED 그대로)
--      · 캠페인 status ended + 원장 + 잔액 + audit_logs 「ad.popup_owner_end」 1행 한 트랜잭션 · p_preview=true 는 계산만
--      · 사장님 팝업 신규 판매 게이트(OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED)는 그대로 false.
--
-- 롤백: docs/audit/ads-contract-redesign-2026-11-30/rollback-ads-sanctions.sql
-- =============================================================================

create table if not exists public.ad_advertiser_restrictions (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('member', 'store')),
  subject_id uuid not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz null,
  reason_code text not null
    check (reason_code in ('false_ad', 'banned_category', 'copyright', 'report_accumulated', 'other')),
  memo text null check (memo is null or length(memo) <= 1000),
  created_by uuid null,
  created_at timestamptz not null default now(),
  lifted_at timestamptz null,
  lifted_by uuid null,
  constraint ad_advertiser_restrictions_window_check check (ends_at is null or ends_at > starts_at)
);

create index if not exists ad_advertiser_restrictions_subject_idx
  on public.ad_advertiser_restrictions (subject_type, subject_id);
create index if not exists ad_advertiser_restrictions_created_idx
  on public.ad_advertiser_restrictions (created_at desc);

alter table public.ad_advertiser_restrictions enable row level security;
revoke all on table public.ad_advertiser_restrictions from anon, authenticated;

create table if not exists public.ad_sanction_events (
  id uuid primary key default gen_random_uuid(),
  ad_kind text not null,
  ad_id uuid not null,
  reason_code text not null
    check (reason_code in ('false_ad', 'banned_category', 'copyright', 'report_accumulated', 'other')),
  memo text null check (memo is null or length(memo) <= 1000),
  admin_id uuid not null,
  report_id uuid null,
  refund_amount numeric not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists ad_sanction_events_ad_idx on public.ad_sanction_events (ad_kind, ad_id);
create index if not exists ad_sanction_events_created_idx on public.ad_sanction_events (created_at desc);

alter table public.ad_sanction_events enable row level security;
revoke all on table public.ad_sanction_events from anon, authenticated;

-- ---------------------------------------------------------------------------
create or replace function public.ad_advertiser_is_restricted(p_subject_type text, p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
      from public.ad_advertiser_restrictions r
     where r.subject_type = p_subject_type
       and r.subject_id = p_subject_id
       and r.lifted_at is null
       and r.starts_at <= now()
       and (r.ends_at is null or r.ends_at > now())
  );
$function$;

revoke all on function public.ad_advertiser_is_restricted(text, uuid) from public, anon, authenticated;
grant execute on function public.ad_advertiser_is_restricted(text, uuid) to service_role;

-- ---------------------------------------------------------------------------
create or replace function public.admin_ad_sanction_record(
  p_ad_kind text,
  p_ad_id uuid,
  p_reason_code text,
  p_memo text,
  p_admin uuid,
  p_report_id uuid default null,
  p_refund_amount numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_kind text := lower(btrim(coalesce(p_ad_kind, '')));
  v_code text := lower(btrim(coalesce(p_reason_code, '')));
  v_memo text := nullif(left(btrim(coalesce(p_memo, '')), 1000), '');
  v_event uuid;
  v_report_rows integer := 0;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_admin is null or p_ad_id is null or not public.is_platform_admin(p_admin) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_kind = '' or length(v_kind) > 64 then
    return jsonb_build_object('ok', false, 'error', 'invalid_kind');
  end if;
  if v_code not in ('false_ad', 'banned_category', 'copyright', 'report_accumulated', 'other') then
    return jsonb_build_object('ok', false, 'error', 'invalid_reason_code');
  end if;

  insert into public.ad_sanction_events (ad_kind, ad_id, reason_code, memo, admin_id, report_id, refund_amount)
  values (v_kind, p_ad_id, v_code, v_memo, p_admin, p_report_id, coalesce(p_refund_amount, 0))
  returning id into v_event;

  if p_report_id is not null then
    update public.reports
       set status = 'sanctioned', resolved_at = now(), resolved_by = p_admin,
           admin_note = left('ad_sanction_end:' || v_code, 1000)
     where id = p_report_id
       and target_type = 'feed_ad'
       and status in ('pending', 'reviewing');
    get diagnostics v_report_rows = row_count;
  end if;

  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, created_at)
  values ('admin', p_admin, 'ad:' || v_kind, p_ad_id::text, 'ad.sanction_end', null,
          jsonb_build_object('event_id', v_event, 'reason_code', v_code, 'report_id', p_report_id,
                             'report_updated', v_report_rows > 0, 'refund_amount', coalesce(p_refund_amount, 0)),
          clock_timestamp());

  return jsonb_build_object('ok', true, 'event_id', v_event, 'report_updated', v_report_rows > 0);
end;
$function$;

revoke all on function public.admin_ad_sanction_record(text, uuid, text, text, uuid, uuid, numeric)
  from public, anon, authenticated;
grant execute on function public.admin_ad_sanction_record(text, uuid, text, text, uuid, uuid, numeric) to service_role;

-- ---------------------------------------------------------------------------
create or replace function public.admin_platform_popup_owner_end_with_refund(
  p_campaign_id uuid,
  p_admin uuid,
  p_fault text,
  p_reason text,
  p_preview boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_pop public.platform_popup_campaigns%rowtype;
  v_req public.platform_popup_owner_requests%rowtype;
  v_has_req boolean := false;
  v_fund public.delivery_ad_canonical_bc_fundings%rowtype;
  v_has_fund boolean := false;
  v_fault text := lower(btrim(coalesce(p_fault, '')));
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_start timestamptz;
  v_end timestamptz;
  v_period_known boolean := false;
  v_paid bigint := 0;
  v_total numeric := 0;
  v_remaining numeric := 0;
  v_refund bigint := 0;
  v_bal bigint;
  v_ledger uuid;
  v_audit uuid;
  v_now timestamptz := now();
  v_key text := 'platform-popup-end-refund:' || p_campaign_id::text;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_admin is null or p_campaign_id is null or not public.is_platform_admin(p_admin) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_fault not in ('operator', 'owner', 'member', 'none') then
    return jsonb_build_object('ok', false, 'error', 'fault_required');
  end if;
  if v_reason is null or length(v_reason) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;

  select * into v_pop from public.platform_popup_campaigns where id = p_campaign_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_pop.owner_store_id is null and v_pop.owner_request_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_owner_popup');
  end if;
  if v_pop.deleted_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_deleted');
  end if;
  if v_pop.status in ('ended', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'already_ended');
  end if;
  if v_pop.status not in ('approved', 'scheduled', 'active', 'paused') then
    return jsonb_build_object('ok', false, 'error', 'illegal_transition', 'from', v_pop.status);
  end if;

  if v_pop.owner_request_id is not null then
    select * into v_req from public.platform_popup_owner_requests where id = v_pop.owner_request_id for update;
    v_has_req := found;
  end if;
  if not v_has_req then
    select * into v_req from public.platform_popup_owner_requests
     where admin_campaign_id = v_pop.id
     order by created_at desc
     limit 1
     for update;
    v_has_req := found;
  end if;

  if v_has_req then
    select * into v_fund from public.delivery_ad_canonical_bc_fundings
     where product_kind = 'platform_popup' and application_id = v_req.id
     for update;
    v_has_fund := found;
    if v_has_fund and v_fund.status = 'SECURED' then
      v_paid := coalesce(v_fund.amount_minor, 0);
    end if;
  end if;

  v_start := coalesce(v_pop.start_at, case when v_has_req then v_req.requested_start_at end);
  v_end := coalesce(v_pop.end_at, case when v_has_req then v_req.requested_end_at end);
  v_period_known := v_start is not null and v_end is not null and v_end > v_start;
  if v_period_known then
    v_total := greatest(1, extract(epoch from (v_end - v_start)));
    v_remaining := greatest(0, least(v_total, extract(epoch from (v_end - greatest(v_now, v_start)))));
  end if;
  if v_fault = 'operator' and v_paid > 0 and v_period_known then
    v_refund := floor(v_paid * v_remaining / v_total)::bigint;
  end if;

  if coalesce(p_preview, false) then
    return jsonb_build_object('ok', true, 'preview', true, 'refund_amount', v_refund, 'paid_amount', v_paid,
      'remaining_seconds', floor(v_remaining)::integer, 'period_known', v_period_known,
      'request_id', case when v_has_req then v_req.id end);
  end if;

  if exists (select 1 from public.business_cash_ledger where idempotency_key = v_key) then
    return jsonb_build_object('ok', false, 'error', 'already_ended');
  end if;

  update public.platform_popup_campaigns
     set status = 'ended', updated_at = v_now
   where id = p_campaign_id;

  if v_refund > 0 then
    perform public.ensure_business_cash_account(v_fund.store_id);
    update public.business_cash_accounts
       set balance_minor = balance_minor + v_refund, updated_at = v_now
     where store_id = v_fund.store_id
     returning balance_minor into v_bal;
    insert into public.business_cash_ledger (
      store_id, entry_kind, direction, amount_minor, balance_after_minor,
      related_type, related_id, idempotency_key, actor_type, actor_user_id, meta
    ) values (
      v_fund.store_id, 'AD_REFUND', 'credit', v_refund, v_bal,
      'delivery_ad_canonical_bc_fundings', v_fund.id::text, v_key, 'admin', p_admin,
      jsonb_build_object('reason', 'operator_end', 'campaign_id', p_campaign_id, 'product_kind', 'platform_popup',
                         'request_id', v_req.id, 'paid_amount', v_paid,
                         'remaining_seconds', floor(v_remaining)::integer, 'total_seconds', floor(v_total)::integer)
    ) returning id into v_ledger;
  end if;

  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, created_at)
  values ('admin', p_admin, 'ad:popup_owner', p_campaign_id::text, 'ad.popup_owner_end',
          jsonb_build_object('status', v_pop.status, 'end_at', v_pop.end_at),
          jsonb_build_object('status', 'ended', 'fault', v_fault, 'reason', v_reason,
                             'refund_amount', v_refund, 'paid_amount', v_paid,
                             'remaining_seconds', floor(v_remaining)::integer, 'period_known', v_period_known,
                             'request_id', case when v_has_req then v_req.id end, 'refund_ledger_id', v_ledger),
          clock_timestamp())
  returning id into v_audit;

  return jsonb_build_object('ok', true, 'preview', false, 'refund_amount', v_refund, 'paid_amount', v_paid,
    'remaining_seconds', floor(v_remaining)::integer, 'period_known', v_period_known,
    'request_id', case when v_has_req then v_req.id end, 'refund_ledger_id', v_ledger, 'audit_id', v_audit);
end;
$function$;

revoke all on function public.admin_platform_popup_owner_end_with_refund(uuid, uuid, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.admin_platform_popup_owner_end_with_refund(uuid, uuid, text, text, boolean)
  to service_role;

-- 6) Store popup package price edit (admin "products & prices" screen). Optimistic lock on updated_at, audit 1 row.
create or replace function public.admin_update_platform_popup_ad_package(
  p_id uuid,
  p_admin uuid,
  p_price_minor bigint,
  p_duration_days integer,
  p_is_active boolean,
  p_expected_updated_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row public.platform_popup_ad_packages%rowtype;
  v_new public.platform_popup_ad_packages%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_admin is null or not public.is_platform_admin(p_admin) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  select * into v_row from public.platform_popup_ad_packages where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_expected_updated_at is null or v_row.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('ok', false, 'error', 'stale_updated_at');
  end if;
  if p_price_minor is not null and (p_price_minor < 1 or p_price_minor > 100000000) then
    return jsonb_build_object('ok', false, 'error', 'invalid_price');
  end if;
  if p_duration_days is not null and (p_duration_days < 1 or p_duration_days > 90) then
    return jsonb_build_object('ok', false, 'error', 'invalid_duration');
  end if;
  update public.platform_popup_ad_packages
     set price_minor = coalesce(p_price_minor, price_minor),
         duration_days = coalesce(p_duration_days, duration_days),
         is_active = coalesce(p_is_active, is_active),
         updated_at = clock_timestamp()
   where id = p_id
  returning * into v_new;
  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, created_at)
  values ('admin', p_admin, 'platform_popup_ad_package', p_id::text, 'platform_popup_ad_package.update',
          jsonb_build_object('price_minor', v_row.price_minor, 'duration_days', v_row.duration_days, 'is_active', v_row.is_active),
          jsonb_build_object('price_minor', v_new.price_minor, 'duration_days', v_new.duration_days, 'is_active', v_new.is_active),
          clock_timestamp());
  return jsonb_build_object('ok', true, 'updated_at', v_new.updated_at);
end;
$function$;

revoke all on function public.admin_update_platform_popup_ad_package(uuid, uuid, bigint, integer, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_update_platform_popup_ad_package(uuid, uuid, bigint, integer, boolean, timestamptz)
  to service_role;


-- 7) Event feed banners do not use paid feed banner capacity (approved design v3 sec 6-3).
create or replace function public.feed_ad_campaigns_pool_capacity_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
DECLARE
  v_place text := upper(coalesce(NEW.placement, ''));
  v_target text;
  v_cap integer;
  v_used integer;
  v_new_occ boolean;
  v_old_occ boolean;
BEGIN
  v_new_occ := lower(coalesce(NEW.status, '')) NOT IN ('', 'ended', 'rejected', 'draft')
               AND (NEW.end_at IS NULL OR NEW.end_at > now());
  IF NOT v_new_occ THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.platform_promotion_distributions d
     WHERE d.channel_ref_type = 'feed_ad_campaign'
       AND d.content_type = 'platform_event'
       AND d.channel_ref_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  v_target := CASE v_place
                WHEN 'TRADE_CATEGORY' THEN coalesce(NEW.target_category_id, '')
                WHEN 'COMMUNITY_TOPIC' THEN coalesce(NEW.target_topic_slug, '')
                ELSE ''
              END;

  IF TG_OP = 'UPDATE' THEN
    v_old_occ := lower(coalesce(OLD.status, '')) NOT IN ('', 'ended', 'rejected', 'draft')
                 AND (OLD.end_at IS NULL OR OLD.end_at > now());
    IF v_old_occ
       AND upper(coalesce(OLD.placement, '')) = v_place
       AND (CASE v_place
              WHEN 'TRADE_CATEGORY' THEN coalesce(OLD.target_category_id, '')
              WHEN 'COMMUNITY_TOPIC' THEN coalesce(OLD.target_topic_slug, '')
              ELSE ''
            END) = v_target THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT coalesce(
           (SELECT s.capacity FROM public.feed_ad_pool_capacity_settings s WHERE s.placement = v_place AND s.target = v_target AND v_target <> ''),
           (SELECT s.capacity FROM public.feed_ad_pool_capacity_settings s WHERE s.placement = v_place AND s.target = ''),
           3)
    INTO v_cap;

  PERFORM pg_advisory_xact_lock(hashtext('feed_ad_pool:' || v_place || ':' || v_target));

  SELECT count(*) INTO v_used
    FROM public.feed_ad_campaigns c
   WHERE c.id <> NEW.id
     AND upper(coalesce(c.placement, '')) = v_place
     AND CASE v_place
           WHEN 'TRADE_CATEGORY' THEN coalesce(c.target_category_id, '')
           WHEN 'COMMUNITY_TOPIC' THEN coalesce(c.target_topic_slug, '')
           ELSE ''
         END = v_target
     AND lower(coalesce(c.status, '')) NOT IN ('', 'ended', 'rejected', 'draft')
     AND (c.end_at IS NULL OR c.end_at > now())
     AND NOT EXISTS (
       SELECT 1 FROM public.platform_promotion_distributions d
        WHERE d.channel_ref_type = 'feed_ad_campaign'
          AND d.content_type = 'platform_event'
          AND d.channel_ref_id = c.id
     );

  IF v_used >= v_cap THEN
    RAISE EXCEPTION 'feed_ad_pool_capacity_full'
      USING ERRCODE = 'P0001', DETAIL = format('%s/%s %s %s', v_used, v_cap, v_place, v_target);
  END IF;
  RETURN NEW;
END;
$function$;
