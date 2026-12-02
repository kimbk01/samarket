-- 20271202120000_delivery_ad_extend_atomic.sql
-- Ads full audit 2026-12-01 (money), Owner "follow the recommended option" 2026-12-01. File only; production apply needs Owner approval.
--
-- Part 1  admin_delivery_ad_extend(...)
--         Admin paid / free-compensation extension of a DIPICK banner or store promotion campaign.
--         Before: the TS writer (a) passed "extend:<id>:<date>:<days>" into business_cash_delivery_ad_spend(p_application_id uuid)
--         -> always failed; that function also only debits DRAFT / CHANGES_REQUESTED and charges the first payment amount;
--         (b) updated end_at with a conditional update without checking the row count (stale -> "extended" with nothing changed);
--         (c) charged first, then wrote end_at / snapshot / audit as separate requests.
--         Now one call = one transaction: lock campaign -> check updated_at and current end_at -> (PAID) policy enabled,
--         owner paid campaign, balance -> debit + ledger -> end_at -> extension snapshot -> audit.
--         The quote (days, unit price, partner discount, amount, new end) is computed by the TS quote SSOT
--         (calculateDeliveryAdExtensionQuote) and passed in; the function re-checks policy enabled and amount > 0.
--         Revision checks compare at millisecond precision: end_at written by admin_delivery_ad_transition keeps microseconds,
--         while the web quote / revision strings carry milliseconds (same rule as lib/admin/same-revision.ts) - re-audit.
-- Part 2  admin_delivery_ad_end_with_refund: paid amount = first funding + PAID extensions (before: first funding only).
--         Operator-fault refund: not started yet -> all paid; extension records matching the current period -> per segment
--         (first funding over [start, first extension start), each PAID extension over its own [previous_end_at, new_end_at),
--         free compensation adds time but no money); records not matching (schedule edited later) -> whole-period proration.
--         Never more than paid. No extensions -> same amount as before.
--         Copied whole from the production definition (2026-12-02 read); only the refund amount, refund store id and meta changed.
-- ASCII only. Rollback: supabase/rollback/20271202120000_delivery_ad_extend_atomic_rollback.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_delivery_ad_extend(
  p_admin_id uuid,
  p_product_kind text,
  p_campaign_id uuid,
  p_expected_updated_at timestamptz,
  p_extension_kind text,
  p_days integer,
  p_previous_end_at timestamptz,
  p_new_end_at timestamptz,
  p_amount_minor bigint,
  p_unit_price_minor bigint,
  p_discount_percent integer,
  p_currency text,
  p_reason text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_life text;
  v_source text;
  v_end timestamptz;
  v_updated timestamptz;
  v_store uuid;
  v_owner uuid;
  v_enabled boolean;
  v_bal bigint;
  v_new_bal bigint;
  v_ledger uuid;
  v_snap uuid;
  v_audit uuid;
  v_key text;
  v_now timestamptz := now();
  v_payment text := 'NOT_REQUIRED';
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_admin_id IS NULL OR p_campaign_id IS NULL OR NOT public.is_platform_admin(p_admin_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_product_kind NOT IN ('banner', 'store_sponsored') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_product');
  END IF;
  IF p_extension_kind NOT IN ('PAID', 'ADMIN_FREE_COMPENSATION') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_extension_kind');
  END IF;
  IF v_reason IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_new_end_at IS NULL OR p_previous_end_at IS NULL OR p_new_end_at <= p_previous_end_at THEN
    RETURN jsonb_build_object('ok', false, 'error', 'days_out_of_range');
  END IF;

  IF p_product_kind = 'banner' THEN
    SELECT lifecycle_status, coalesce(campaign_source, 'OWNER_PAID'), end_at, updated_at, store_id, owner_user_id
      INTO v_life, v_source, v_end, v_updated, v_store, v_owner
      FROM public.store_banner_ad_campaigns WHERE id = p_campaign_id FOR UPDATE;
  ELSE
    SELECT lifecycle_status, coalesce(campaign_source, 'OWNER_PAID'), end_at, updated_at, store_id, owner_user_id
      INTO v_life, v_source, v_end, v_updated, v_store, v_owner
      FROM public.store_paid_ad_campaigns WHERE id = p_campaign_id FOR UPDATE;
  END IF;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'campaign_not_found');
  END IF;
  IF p_expected_updated_at IS NULL
     OR date_trunc('milliseconds', v_updated) IS DISTINCT FROM date_trunc('milliseconds', p_expected_updated_at) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_updated_at');
  END IF;
  IF v_life NOT IN ('ACTIVE', 'SCHEDULED', 'PAUSED_OWNER', 'PAUSED_ADMIN', 'APPROVED') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_extendable', 'lifecycle', v_life);
  END IF;
  IF v_end IS NULL OR date_trunc('milliseconds', v_end) IS DISTINCT FROM date_trunc('milliseconds', p_previous_end_at) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_updated_at');
  END IF;

  IF p_extension_kind = 'PAID' THEN
    IF v_source = 'DIBAY_FIRST_PARTY' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'first_party_use_compensation');
    END IF;
    SELECT extension_enabled INTO v_enabled FROM public.delivery_ad_extension_policy LIMIT 1;
    IF v_enabled IS DISTINCT FROM true THEN
      RETURN jsonb_build_object('ok', false, 'error', 'extension_disabled');
    END IF;
    IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_quote_amount');
    END IF;
    IF v_store IS NULL OR v_owner IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'missing_owner_store');
    END IF;
    v_key := 'bc_extend:' || p_product_kind || ':' || p_campaign_id::text || ':'
      || coalesce(nullif(btrim(coalesce(p_idempotency_key, '')), ''), to_char(p_new_end_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'));
    IF EXISTS (SELECT 1 FROM public.business_cash_ledger WHERE idempotency_key = v_key) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_extended');
    END IF;
    PERFORM public.ensure_business_cash_account(v_store);
    SELECT balance_minor INTO v_bal FROM public.business_cash_accounts WHERE store_id = v_store FOR UPDATE;
    IF v_bal < p_amount_minor THEN
      RETURN jsonb_build_object(
        'ok', false, 'error', 'INSUFFICIENT_BUSINESS_CASH',
        'available_minor', v_bal, 'required_minor', p_amount_minor, 'shortage_minor', p_amount_minor - v_bal,
        'currency', coalesce(p_currency, 'PHP')
      );
    END IF;
    v_new_bal := v_bal - p_amount_minor;
    UPDATE public.business_cash_accounts SET balance_minor = v_new_bal, updated_at = v_now WHERE store_id = v_store;
    INSERT INTO public.business_cash_ledger (
      store_id, entry_kind, direction, amount_minor, balance_after_minor,
      related_type, related_id, idempotency_key, actor_type, actor_user_id, meta
    ) VALUES (
      v_store, 'AD_SPEND', 'debit', p_amount_minor, v_new_bal,
      'delivery_ad_extension', p_campaign_id::text, v_key, 'admin', p_admin_id,
      jsonb_build_object('product_kind', p_product_kind, 'campaign_id', p_campaign_id, 'days_added', p_days,
                         'previous_end_at', p_previous_end_at, 'new_end_at', p_new_end_at)
    ) RETURNING id INTO v_ledger;
    v_payment := 'CHARGED';
  ELSIF v_source = 'DIBAY_FIRST_PARTY' THEN
    v_payment := 'FIRST_PARTY_NO_CHARGE';
  END IF;

  IF p_product_kind = 'banner' THEN
    UPDATE public.store_banner_ad_campaigns
       SET end_at = p_new_end_at, updated_by_user_id = p_admin_id, updated_at = v_now
     WHERE id = p_campaign_id;
  ELSE
    UPDATE public.store_paid_ad_campaigns
       SET end_at = p_new_end_at, updated_by_user_id = p_admin_id, updated_at = v_now
     WHERE id = p_campaign_id;
  END IF;

  INSERT INTO public.delivery_ad_extension_snapshots (
    campaign_id, product_kind, extension_kind, days_added, unit_price_minor_snapshot,
    partner_discount_percent_snapshot, final_extension_amount_minor, currency,
    previous_end_at, new_end_at, actor_user_id, actor_type, reason
  ) VALUES (
    p_campaign_id, p_product_kind, p_extension_kind, p_days, p_unit_price_minor,
    coalesce(p_discount_percent, 0), CASE WHEN p_extension_kind = 'PAID' THEN p_amount_minor ELSE 0 END,
    coalesce(p_currency, 'PHP'), p_previous_end_at, p_new_end_at, p_admin_id, 'admin', v_reason
  ) RETURNING id INTO v_snap;

  INSERT INTO public.delivery_ad_audit_logs (
    product_kind, campaign_id, actor_type, actor_user_id, action, reason, before_json, after_json
  ) VALUES (
    p_product_kind, p_campaign_id, 'admin', p_admin_id, 'extended', v_reason,
    jsonb_build_object('end_at', p_previous_end_at, 'updated_at', v_updated),
    jsonb_build_object('end_at', p_new_end_at, 'extension_kind', p_extension_kind, 'days_added', p_days,
                       'amount_minor', CASE WHEN p_extension_kind = 'PAID' THEN p_amount_minor ELSE 0 END,
                       'currency', coalesce(p_currency, 'PHP'), 'payment_status', v_payment,
                       'spend_ledger_id', v_ledger, 'snapshot_id', v_snap)
  ) RETURNING id INTO v_audit;

  RETURN jsonb_build_object(
    'ok', true, 'payment_status', v_payment, 'snapshot_id', v_snap, 'spend_ledger_id', v_ledger,
    'previous_end_at', p_previous_end_at, 'new_end_at', p_new_end_at, 'updated_at', v_now, 'audit_id', v_audit
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_delivery_ad_extend(uuid, text, uuid, timestamptz, text, integer, timestamptz, timestamptz, bigint, bigint, integer, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_delivery_ad_extend(uuid, text, uuid, timestamptz, text, integer, timestamptz, timestamptz, bigint, bigint, integer, text, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delivery_ad_extend(uuid, text, uuid, timestamptz, text, integer, timestamptz, timestamptz, bigint, bigint, integer, text, text, text) TO service_role;

-- Part 2 ------------------------------------------------------------------------------------------------------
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
  v_ext_paid bigint := 0;
  v_refund_store uuid;
  v_first_end timestamptz;
  v_seg record;
  v_seg_len numeric;
  v_seg_left numeric;
  v_last_end timestamptz;
  v_consistent boolean;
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
  v_refund_store := coalesce(v_fund.store_id, v_store);

  v_total := greatest(1, extract(epoch from (v_end - v_start)));
  v_remaining := greatest(0, least(v_total, extract(epoch from (v_end - greatest(v_now, v_start)))));

  -- Ads audit 2026-12-01 (re-audit x2): refund per paid segment, only when the extension records still describe the current
  -- period (first extension starts after start_at, last extension ends at end_at). Not started yet -> everything paid.
  -- Records no longer matching the period (schedule edited after an extension) -> whole-period proration of everything paid.
  select min(previous_end_at), max(new_end_at) into v_first_end, v_last_end
    from public.delivery_ad_extension_snapshots
   where campaign_id = p_campaign_id and product_kind = v_kind;
  -- consistent = first extension after start, last extension ends at end_at, and the records are contiguous
  -- (each previous_end_at = the previous record's new_end_at; a schedule edit between extensions breaks this - re-audit x3)
  v_consistent := v_first_end is null
    or (v_first_end > v_start
        and date_trunc('milliseconds', v_last_end) = date_trunc('milliseconds', v_end)
        and not exists (
          select 1 from (
            select previous_end_at, lag(new_end_at) over (order by created_at, id) as prev_new
              from public.delivery_ad_extension_snapshots
             where campaign_id = p_campaign_id and product_kind = v_kind
          ) x
          where x.prev_new is not null
            and date_trunc('milliseconds', x.previous_end_at) <> date_trunc('milliseconds', x.prev_new)
        ));
  v_first_end := coalesce(v_first_end, v_end);
  if v_source <> 'DIBAY_FIRST_PARTY' then
    select coalesce(sum(final_extension_amount_minor), 0) into v_ext_paid
      from public.delivery_ad_extension_snapshots
     where campaign_id = p_campaign_id and product_kind = v_kind and extension_kind = 'PAID' and final_extension_amount_minor > 0;
  end if;
  if p_fault = 'operator' and (v_paid + v_ext_paid) > 0 then
    if v_now <= v_start then
      v_refund := v_paid + v_ext_paid;
    elsif not v_consistent then
      v_refund := floor((v_paid + v_ext_paid) * v_remaining / v_total)::bigint;
    else
      if v_paid > 0 then
        v_seg_len := greatest(1, extract(epoch from (v_first_end - v_start)));
        v_seg_left := greatest(0, least(v_seg_len, extract(epoch from (v_first_end - greatest(v_now, v_start)))));
        v_refund := floor(v_paid * v_seg_left / v_seg_len)::bigint;
      end if;
      for v_seg in
        select previous_end_at, new_end_at, final_extension_amount_minor
          from public.delivery_ad_extension_snapshots
         where campaign_id = p_campaign_id and product_kind = v_kind and extension_kind = 'PAID'
           and final_extension_amount_minor > 0
      loop
        v_seg_len := greatest(1, extract(epoch from (v_seg.new_end_at - v_seg.previous_end_at)));
        v_seg_left := greatest(0, least(v_seg_len, extract(epoch from (v_seg.new_end_at - greatest(v_now, v_seg.previous_end_at)))));
        v_refund := v_refund + floor(v_seg.final_extension_amount_minor * v_seg_left / v_seg_len)::bigint;
      end loop;
    end if;
    -- never more than what was paid
    v_refund := least(v_refund, v_paid + v_ext_paid);
  end if;
  v_paid := v_paid + v_ext_paid;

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
    perform public.ensure_business_cash_account(v_refund_store);
    update public.business_cash_accounts
       set balance_minor = balance_minor + v_refund, updated_at = v_now
     where store_id = v_refund_store
     returning balance_minor into v_bal;
    insert into public.business_cash_ledger (
      store_id, entry_kind, direction, amount_minor, balance_after_minor,
      related_type, related_id, idempotency_key, actor_type, actor_user_id, meta
    ) values (
      v_refund_store, 'AD_REFUND', 'credit', v_refund, v_bal,
      case when v_fund.id is not null then 'delivery_ad_canonical_bc_fundings' else 'delivery_ad_extension' end,
      coalesce(v_fund.id::text, p_campaign_id::text), v_key, 'admin', p_admin_id,
      jsonb_build_object('reason', 'operator_end', 'campaign_id', p_campaign_id, 'product_kind', v_kind,
                         'paid_amount', v_paid, 'extension_paid_amount', v_ext_paid,
                         'remaining_seconds', floor(v_remaining)::integer,
                         'total_seconds', floor(v_total)::integer)
    ) returning id into v_ledger;
  end if;

  insert into public.delivery_ad_audit_logs (
    product_kind, campaign_id, actor_type, actor_user_id, action, reason, before_json, after_json
  ) values (
    v_kind, p_campaign_id, 'admin', p_admin_id, 'ended_admin', v_reason,
    jsonb_build_object('lifecycle', v_from, 'updated_at', v_updated),
    jsonb_build_object('lifecycle', 'ENDED', 'action', 'end', 'fault', p_fault,
                       'refund_amount', v_refund, 'paid_amount', v_paid, 'extension_paid_amount', v_ext_paid,
                       'remaining_seconds', floor(v_remaining)::integer, 'refund_ledger_id', v_ledger)
  ) returning id into v_audit;

  return jsonb_build_object('ok', true, 'preview', false, 'refund_amount', v_refund,
    'paid_amount', v_paid, 'remaining_seconds', floor(v_remaining)::integer,
    'product_kind', v_kind, 'refund_ledger_id', v_ledger, 'audit_id', v_audit);
end;
$function$;

COMMIT;
