-- Rollback for 20271202120000_delivery_ad_extend_atomic.sql: drop the extend function, restore end_with_refund (production 2026-12-02)
BEGIN;
DROP FUNCTION IF EXISTS public.admin_delivery_ad_extend(uuid, text, uuid, timestamptz, text, integer, timestamptz, timestamptz, bigint, bigint, integer, text, text, text);
CREATE OR REPLACE FUNCTION public.admin_delivery_ad_end_with_refund(p_campaign_id uuid, p_admin_id uuid, p_fault text, p_reason text, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_kind text;
  v_from text;
  v_source text;
  v_start timestamptz;
  v_end timestamptz;
  v_updated timestamptz;
  v_store uuid;
  v_fund public.delivery_ad_canonical_bc_fundings%rowtype;
  v_paid bigint := 0;
  v_total numeric;
  v_remaining numeric;
  v_refund bigint := 0;
  v_bal bigint;
  v_ledger uuid;
  v_audit uuid;
  v_now timestamptz := now();
  v_key text := 'delivery-ad-end-refund:' || p_campaign_id::text;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_admin_id is null or p_campaign_id is null or not public.is_platform_admin(p_admin_id) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if coalesce(p_fault, '') not in ('operator', 'owner', 'member', 'none') then
    return jsonb_build_object('ok', false, 'error', 'fault_required');
  end if;
  if v_reason is null or length(v_reason) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;

  select lifecycle_status, coalesce(campaign_source, 'OWNER_PAID'), start_at, end_at, updated_at, store_id
    into v_from, v_source, v_start, v_end, v_updated, v_store
    from public.store_banner_ad_campaigns where id = p_campaign_id for update;
  if found then
    v_kind := 'banner';
  else
    select lifecycle_status, coalesce(campaign_source, 'OWNER_PAID'), start_at, end_at, updated_at, store_id
      into v_from, v_source, v_start, v_end, v_updated, v_store
      from public.store_paid_ad_campaigns where id = p_campaign_id for update;
    if found then
      v_kind := 'store_sponsored';
    end if;
  end if;
  if v_kind is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_from in ('ENDED', 'TERMINATED', 'ARCHIVED') then
    return jsonb_build_object('ok', false, 'error', 'already_ended');
  end if;
  if v_from not in ('ACTIVE', 'SCHEDULED', 'PAUSED_ADMIN', 'PAUSED_OWNER') then
    return jsonb_build_object('ok', false, 'error', 'illegal_transition', 'from', v_from);
  end if;

  select * into v_fund from public.delivery_ad_canonical_bc_fundings
   where product_kind = v_kind and application_id = p_campaign_id
   for update;
  if found and v_fund.status = 'SECURED' and v_source <> 'DIBAY_FIRST_PARTY' then
    v_paid := v_fund.amount_minor;
  end if;

  v_total := greatest(1, extract(epoch from (v_end - v_start)));
  v_remaining := greatest(0, least(v_total, extract(epoch from (v_end - greatest(v_now, v_start)))));
  if p_fault = 'operator' and v_paid > 0 then
    v_refund := floor(v_paid * v_remaining / v_total)::bigint;
  end if;

  if p_preview then
    return jsonb_build_object('ok', true, 'preview', true, 'refund_amount', v_refund,
      'paid_amount', v_paid, 'remaining_seconds', floor(v_remaining)::integer, 'product_kind', v_kind);
  end if;

  if exists (select 1 from public.business_cash_ledger where idempotency_key = v_key) then
    return jsonb_build_object('ok', false, 'error', 'already_ended');
  end if;

  if v_kind = 'banner' then
    update public.store_banner_ad_campaigns
       set lifecycle_status = 'ENDED', is_active = false, ended_at = v_now,
           updated_by_user_id = p_admin_id, updated_at = v_now
     where id = p_campaign_id;
  else
    update public.store_paid_ad_campaigns
       set lifecycle_status = 'ENDED', is_active = false, ended_at = v_now,
           updated_by_user_id = p_admin_id, updated_at = v_now
     where id = p_campaign_id;
  end if;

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
      'delivery_ad_canonical_bc_fundings', v_fund.id::text, v_key, 'admin', p_admin_id,
      jsonb_build_object('reason', 'operator_end', 'campaign_id', p_campaign_id, 'product_kind', v_kind,
                         'paid_amount', v_paid, 'remaining_seconds', floor(v_remaining)::integer,
                         'total_seconds', floor(v_total)::integer)
    ) returning id into v_ledger;
  end if;

  insert into public.delivery_ad_audit_logs (
    product_kind, campaign_id, actor_type, actor_user_id, action, reason, before_json, after_json
  ) values (
    v_kind, p_campaign_id, 'admin', p_admin_id, 'ended_admin', v_reason,
    jsonb_build_object('lifecycle', v_from, 'updated_at', v_updated),
    jsonb_build_object('lifecycle', 'ENDED', 'action', 'end', 'fault', p_fault,
                       'refund_amount', v_refund, 'paid_amount', v_paid,
                       'remaining_seconds', floor(v_remaining)::integer, 'refund_ledger_id', v_ledger)
  ) returning id into v_audit;

  return jsonb_build_object('ok', true, 'preview', false, 'refund_amount', v_refund,
    'paid_amount', v_paid, 'remaining_seconds', floor(v_remaining)::integer,
    'product_kind', v_kind, 'refund_ledger_id', v_ledger, 'audit_id', v_audit);
end;
$function$;

COMMIT;
