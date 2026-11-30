-- Delivery store fee relief (period-limited free / reduced commission) - Owner "함께 넣어 진행" 2026-11-30
-- Design: docs/audit/delivery-fee-relief-design-2026-11-30.md (v4)
--
-- Basis (published store_partner_terms 1.0 art.4-5): relief and normal rate are both decided at the CHARGE
-- moment (first cooking-or-later status). One clock for eligibility, money and settlement month.
--
-- 1) store_fee_reliefs (+ append-only store_fee_relief_logs): one rule = name, free | rate, scope, [starts_at, ends_at).
--    Started rules: only ends_at may move, and only to a future instant. Start must be >= now (no partial retroactivity).
--    Launch-promise rule: cannot end before the latest signed store_partner_agreements.free_until (+1 day Manila).
-- 2) store_sale_fee_obligations: standard_fee_minor (normal fee), relief_minor, relief_id; status adds
--    'relief' (actual 0, relief > 0) and 'no_fee' (normal fee 0). Zero-fee charges now write a row (no Cash move)
--    so later statuses never re-charge (R10).
-- 3) Charge: normal fee as before; relief applied on top; snapshot keeps `policy` (normal) and adds `applied`.
-- 4) Reads: ledger page / breakdown add normal, relief, cancelled-order relief, net relief; new summary + schedule.
-- 5) Integrity: standard = original + relief; status rules for relief/no_fee; wired into exception alerts.
-- 6) Cash gate: a store whose current relief is 'free' is not blocked.
-- 7) Data: delivery_launch_settings.free_until -> one launch-promise rule; fin-ssot-* test policies archived.
--
-- Function bodies are ASCII only (production apply tool).
-- Rollback (reverse order, after web rollback):
--   restore function bodies from 20270510120000 / 20270511120000 / 20270603125000 (md5 in PR body),
--   DROP FUNCTION store_fee_relief_* / admin_fee_relief_* / store_commission_record_charge_internal,
--   ALTER TABLE store_sale_fee_obligations DROP COLUMN standard_fee_minor, relief_minor, relief_id (only if no relief rows),
--   restore status CHECK ('open','settled','waived') (only if no relief/no_fee rows),
--   DROP TABLE store_fee_relief_logs, store_fee_reliefs; un-archive fin-ssot-* policies.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. Rules
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.store_fee_reliefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ko text NOT NULL CHECK (char_length(btrim(name_ko)) BETWEEN 1 AND 60),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 60),
  relief_kind text NOT NULL CHECK (relief_kind IN ('free', 'rate')),
  relief_fee_percent numeric(5, 2) NULL,
  scope text NOT NULL CHECK (scope IN ('all', 'category', 'topic', 'store')),
  category_id uuid NULL REFERENCES public.store_categories(id) ON DELETE RESTRICT,
  topic_id uuid NULL REFERENCES public.store_topics(id) ON DELETE RESTRICT,
  store_ids uuid[] NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  is_launch_promise boolean NOT NULL DEFAULT false,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 2),
  cancelled_at timestamptz NULL,
  revision bigint NOT NULL DEFAULT 1,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_fee_reliefs_window_chk CHECK (ends_at > starts_at),
  CONSTRAINT store_fee_reliefs_rate_chk CHECK (
    (relief_kind = 'free' AND relief_fee_percent IS NULL)
    OR (relief_kind = 'rate' AND relief_fee_percent IS NOT NULL AND relief_fee_percent >= 0 AND relief_fee_percent < 100)
  ),
  CONSTRAINT store_fee_reliefs_scope_chk CHECK (
    (scope = 'all' AND category_id IS NULL AND topic_id IS NULL AND store_ids IS NULL)
    OR (scope = 'category' AND category_id IS NOT NULL AND topic_id IS NULL AND store_ids IS NULL)
    OR (scope = 'topic' AND topic_id IS NOT NULL AND category_id IS NULL AND store_ids IS NULL)
    OR (scope = 'store' AND store_ids IS NOT NULL AND cardinality(store_ids) BETWEEN 1 AND 500
        AND category_id IS NULL AND topic_id IS NULL)
  ),
  CONSTRAINT store_fee_reliefs_promise_chk CHECK (NOT is_launch_promise OR (scope = 'all' AND relief_kind = 'free'))
);

CREATE INDEX IF NOT EXISTS idx_store_fee_reliefs_window ON public.store_fee_reliefs (starts_at, ends_at) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_store_fee_reliefs_store_ids ON public.store_fee_reliefs USING gin (store_ids);
CREATE UNIQUE INDEX IF NOT EXISTS store_fee_reliefs_one_promise_uidx
  ON public.store_fee_reliefs ((true)) WHERE is_launch_promise AND cancelled_at IS NULL;

COMMENT ON TABLE public.store_fee_reliefs IS
  'Period-limited commission relief rules. Eligibility = charge instant (first cooking-or-later status) in [starts_at, ends_at). Server (service_role) only.';

CREATE TABLE IF NOT EXISTS public.store_fee_relief_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  relief_id uuid NOT NULL REFERENCES public.store_fee_reliefs(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('create', 'change_end', 'stop', 'cancel', 'migrate')),
  before_json jsonb NULL,
  after_json jsonb NOT NULL,
  reason text NOT NULL,
  actor uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_store_fee_relief_logs_relief ON public.store_fee_relief_logs (relief_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.store_fee_relief_logs_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'store_fee_relief_logs_append_only' USING errcode = 'P0001';
END;
$$;
DROP TRIGGER IF EXISTS store_fee_relief_logs_no_mutation ON public.store_fee_relief_logs;
CREATE TRIGGER store_fee_relief_logs_no_mutation
  BEFORE UPDATE OR DELETE ON public.store_fee_relief_logs
  FOR EACH ROW EXECUTE FUNCTION public.store_fee_relief_logs_append_only();

-- Started rules are frozen except ends_at (future only) / cancelled_at (before start).
CREATE OR REPLACE FUNCTION public.store_fee_reliefs_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'store_fee_relief_delete_forbidden' USING errcode = 'P0001';
  END IF;
  IF NEW.name_ko IS DISTINCT FROM OLD.name_ko OR NEW.name_en IS DISTINCT FROM OLD.name_en
     OR NEW.relief_kind IS DISTINCT FROM OLD.relief_kind OR NEW.relief_fee_percent IS DISTINCT FROM OLD.relief_fee_percent
     OR NEW.scope IS DISTINCT FROM OLD.scope OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR NEW.topic_id IS DISTINCT FROM OLD.topic_id OR NEW.store_ids IS DISTINCT FROM OLD.store_ids
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.is_launch_promise IS DISTINCT FROM OLD.is_launch_promise
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'store_fee_relief_frozen_fields' USING errcode = 'P0001';
  END IF;
  IF OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'store_fee_relief_cancelled' USING errcode = 'P0001';
  END IF;
  IF NEW.ends_at IS DISTINCT FROM OLD.ends_at THEN
    -- past instants never change: the old end must still be in the future, the new end too (stop = now()).
    IF OLD.ends_at <= now() OR NEW.ends_at < now() THEN
      RAISE EXCEPTION 'store_fee_relief_end_in_past' USING errcode = 'P0001';
    END IF;
  END IF;
  IF NEW.cancelled_at IS NOT NULL AND OLD.starts_at <= now() THEN
    RAISE EXCEPTION 'store_fee_relief_already_started' USING errcode = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS store_fee_reliefs_guard ON public.store_fee_reliefs;
CREATE TRIGGER store_fee_reliefs_guard
  BEFORE UPDATE OR DELETE ON public.store_fee_reliefs
  FOR EACH ROW EXECUTE FUNCTION public.store_fee_reliefs_guard();

ALTER TABLE public.store_fee_reliefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_fee_relief_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_fee_reliefs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.store_fee_relief_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.store_fee_reliefs TO service_role;
GRANT SELECT ON public.store_fee_relief_logs TO service_role;
REVOKE ALL ON FUNCTION public.store_fee_relief_logs_append_only() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.store_fee_reliefs_guard() FROM PUBLIC, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Resolver - best relief for a store at an instant (charge time)
--    rank: free first, then lower rate; ties: store > topic > category > all, earlier start, id.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.store_fee_relief_resolve(p_store_id uuid, p_at timestamptz)
RETURNS public.store_fee_reliefs
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.*
    FROM public.store_fee_reliefs r
    JOIN public.stores s ON s.id = p_store_id
   WHERE r.cancelled_at IS NULL
     AND r.starts_at <= p_at AND r.ends_at > p_at
     AND (
       r.scope = 'all'
       OR (r.scope = 'category' AND r.category_id = s.store_category_id)
       OR (r.scope = 'topic' AND r.topic_id = s.store_topic_id)
       OR (r.scope = 'store' AND p_store_id = ANY (r.store_ids))
     )
   ORDER BY (r.relief_kind = 'free') DESC,
            coalesce(r.relief_fee_percent, 0) ASC,
            CASE r.scope WHEN 'store' THEN 1 WHEN 'topic' THEN 2 WHEN 'category' THEN 3 ELSE 4 END,
            r.starts_at ASC, r.id ASC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_resolve(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_resolve(uuid, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.store_fee_relief_json(r public.store_fee_reliefs)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object(
    'id', r.id, 'name_ko', r.name_ko, 'name_en', r.name_en, 'kind', r.relief_kind,
    'relief_fee_percent', r.relief_fee_percent, 'scope', r.scope,
    'starts_at', r.starts_at, 'ends_at', r.ends_at, 'is_launch_promise', r.is_launch_promise
  ) END;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_json(public.store_fee_reliefs) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_json(public.store_fee_reliefs) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. Obligation columns + status
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.store_sale_fee_obligations
  ADD COLUMN IF NOT EXISTS standard_fee_minor bigint NULL,
  ADD COLUMN IF NOT EXISTS relief_minor bigint NULL,
  ADD COLUMN IF NOT EXISTS relief_id uuid NULL REFERENCES public.store_fee_reliefs(id) ON DELETE RESTRICT;

UPDATE public.store_sale_fee_obligations
   SET standard_fee_minor = coalesce(original_fee_due_minor, fee_due_minor),
       relief_minor = 0
 WHERE standard_fee_minor IS NULL OR relief_minor IS NULL;

ALTER TABLE public.store_sale_fee_obligations
  ALTER COLUMN standard_fee_minor SET NOT NULL,
  ALTER COLUMN relief_minor SET NOT NULL;

ALTER TABLE public.store_sale_fee_obligations DROP CONSTRAINT IF EXISTS store_sale_fee_obligations_relief_chk;
ALTER TABLE public.store_sale_fee_obligations ADD CONSTRAINT store_sale_fee_obligations_relief_chk CHECK (
  standard_fee_minor >= 0 AND relief_minor >= 0
  AND (relief_minor = 0) = (relief_id IS NULL)
);

ALTER TABLE public.store_sale_fee_obligations DROP CONSTRAINT IF EXISTS store_sale_fee_obligations_status_check;
ALTER TABLE public.store_sale_fee_obligations ADD CONSTRAINT store_sale_fee_obligations_status_check
  CHECK (status IN ('open', 'settled', 'waived', 'relief', 'no_fee'));

CREATE INDEX IF NOT EXISTS idx_store_sale_fee_obligations_relief
  ON public.store_sale_fee_obligations (relief_id, created_at) WHERE relief_id IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Writer - one row per order (also for zero fee), Cash moves only when actual fee > 0
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.store_commission_record_charge_internal(
  p_store_id uuid,
  p_order_id uuid,
  p_settlement_id uuid,
  p_commission_base_php bigint,
  p_fee_due_minor bigint,
  p_standard_fee_minor bigint,
  p_relief_id uuid,
  p_relief_minor bigint,
  p_idempotency_key text,
  p_charge_stage text,
  p_fee_snapshot jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.store_sale_fee_obligations%ROWTYPE;
  v_due bigint := GREATEST(0, coalesce(p_fee_due_minor, 0));
  v_relief bigint := GREATEST(0, coalesce(p_relief_minor, 0));
  v_cash_avail bigint := 0;
  v_cash_paid bigint := 0;
  v_outstanding bigint := 0;
  v_bc_bal bigint;
  v_ledger uuid;
  v_ob uuid;
  v_status text;
BEGIN
  IF p_store_id IS NULL OR p_order_id IS NULL OR nullif(btrim(coalesce(p_idempotency_key, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_input');
  END IF;
  IF coalesce(p_standard_fee_minor, -1) <> v_due + v_relief THEN
    RETURN jsonb_build_object('ok', false, 'error', 'standard_ne_due_plus_relief');
  END IF;

  SELECT * INTO v_existing FROM public.store_sale_fee_obligations
   WHERE idempotency_key = p_idempotency_key OR order_id = p_order_id
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true, 'idempotent', true, 'obligation_id', v_existing.id,
      'fee_due_minor', v_existing.fee_due_minor, 'fee_paid_minor', v_existing.fee_paid_minor,
      'fee_outstanding_minor', v_existing.fee_outstanding_minor
    );
  END IF;

  IF v_due > 0 THEN
    PERFORM public.ensure_business_cash_account(p_store_id);
    SELECT balance_minor INTO v_cash_avail FROM public.business_cash_accounts WHERE store_id = p_store_id FOR UPDATE;
    v_cash_paid := LEAST(GREATEST(coalesce(v_cash_avail, 0), 0), v_due);
    v_outstanding := v_due - v_cash_paid;
    v_status := CASE WHEN v_outstanding <= 0 THEN 'settled' ELSE 'open' END;
  ELSE
    v_status := CASE WHEN v_relief > 0 THEN 'relief' ELSE 'no_fee' END;
  END IF;

  INSERT INTO public.store_sale_fee_obligations (
    store_id, order_id, settlement_id, confirmed_revenue_php,
    fee_due_minor, fee_paid_minor, fee_outstanding_minor, status, idempotency_key, settled_at,
    charge_stage, fee_snapshot, original_fee_due_minor,
    standard_fee_minor, relief_minor, relief_id
  ) VALUES (
    p_store_id, p_order_id, p_settlement_id, GREATEST(0, coalesce(p_commission_base_php, 0))::integer,
    v_due, v_cash_paid, v_outstanding, v_status, p_idempotency_key,
    CASE WHEN v_outstanding <= 0 THEN now() ELSE NULL END,
    coalesce(p_charge_stage, 'completed'), p_fee_snapshot, v_due,
    v_due + v_relief, v_relief, CASE WHEN v_relief > 0 THEN p_relief_id ELSE NULL END
  ) RETURNING id INTO v_ob;

  IF v_cash_paid > 0 THEN
    UPDATE public.business_cash_accounts
       SET balance_minor = balance_minor - v_cash_paid, updated_at = now()
     WHERE store_id = p_store_id
     RETURNING balance_minor INTO v_bc_bal;

    INSERT INTO public.business_cash_ledger (
      store_id, entry_kind, direction, amount_minor, balance_after_minor,
      related_type, related_id, idempotency_key, actor_type, meta
    ) VALUES (
      p_store_id, 'SALE_FEE', 'debit', v_cash_paid, v_bc_bal,
      'store_order', p_order_id::text, p_idempotency_key || ':cash', 'system',
      jsonb_build_object('order_id', p_order_id, 'obligation_id', v_ob, 'settlement_id', p_settlement_id,
                         'confirmed_revenue_php', p_commission_base_php, 'charge_stage', p_charge_stage,
                         'fee_due_minor', v_due, 'fee_outstanding_minor', v_outstanding,
                         'standard_fee_minor', v_due + v_relief, 'relief_minor', v_relief)
    ) RETURNING id INTO v_ledger;
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'idempotent', false, 'obligation_id', v_ob, 'status', v_status,
    'fee_due_minor', v_due, 'fee_paid_minor', v_cash_paid,
    'fee_outstanding_minor', v_outstanding, 'relief_minor', v_relief, 'cash_ledger_id', v_ledger
  );
END;
$$;
REVOKE ALL ON FUNCTION public.store_commission_record_charge_internal(uuid, uuid, uuid, bigint, bigint, bigint, uuid, bigint, text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Legacy entry (charge_sale_fee_for_order): unchanged behaviour - zero fee is still skipped, no relief.
CREATE OR REPLACE FUNCTION public.store_commission_debit_internal(
  p_store_id uuid,
  p_order_id uuid,
  p_settlement_id uuid,
  p_commission_base_php bigint,
  p_fee_due_minor bigint,
  p_idempotency_key text,
  p_charge_stage text,
  p_fee_snapshot jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.store_sale_fee_obligations%ROWTYPE;
BEGIN
  IF p_store_id IS NULL OR p_order_id IS NULL OR nullif(btrim(coalesce(p_idempotency_key, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_input');
  END IF;
  SELECT * INTO v_existing FROM public.store_sale_fee_obligations
   WHERE idempotency_key = p_idempotency_key OR order_id = p_order_id
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true, 'idempotent', true, 'obligation_id', v_existing.id,
      'fee_due_minor', v_existing.fee_due_minor, 'fee_paid_minor', v_existing.fee_paid_minor,
      'fee_outstanding_minor', v_existing.fee_outstanding_minor
    );
  END IF;
  IF coalesce(p_fee_due_minor, 0) <= 0 THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'fee_due_minor', 0);
  END IF;
  RETURN public.store_commission_record_charge_internal(
    p_store_id, p_order_id, p_settlement_id, p_commission_base_php, p_fee_due_minor,
    p_fee_due_minor, NULL, 0, p_idempotency_key, p_charge_stage, p_fee_snapshot
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. Charge (trigger path) - normal fee unchanged, relief at the same instant
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.store_commission_charge_order_internal(p_order_id uuid, p_stage text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_order record;
  v_existing uuid;
  v_policy jsonb;
  v_base bigint;
  v_delivery bigint;
  v_pct numeric;
  v_fixed bigint;
  v_percent_fee bigint;
  v_platform bigint;
  v_delivery_income bigint := 0;
  v_fee_php bigint;
  v_relief public.store_fee_reliefs%ROWTYPE;
  v_app_pct numeric;
  v_app_fixed bigint;
  v_app_percent_fee bigint;
  v_app_platform bigint;
  v_app_delivery bigint;
  v_app_fee_php bigint;
  v_relief_php bigint := 0;
BEGIN
  SELECT id INTO v_existing FROM public.store_sale_fee_obligations WHERE order_id = p_order_id;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'idempotent', true, 'obligation_id', v_existing);
  END IF;

  SELECT id, store_id, payment_amount, gift_redemption_amount, platform_funded_amount, delivery_fee_amount
    INTO v_order FROM public.store_orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;

  v_base := GREATEST(0, trunc(coalesce(v_order.payment_amount, 0)))::bigint
          + GREATEST(0, trunc(coalesce(v_order.gift_redemption_amount, 0)))::bigint
          + GREATEST(0, trunc(coalesce(v_order.platform_funded_amount, 0)))::bigint;
  IF v_base <= 0 THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'zero_base');
  END IF;

  v_policy := public.store_commission_resolve_policy(v_order.store_id);
  IF v_policy IS NULL THEN
    RAISE EXCEPTION 'store_commission_policy_missing store=%', v_order.store_id USING ERRCODE = 'P0001';
  END IF;

  -- Normal fee (unchanged formula, D-3).
  v_delivery := GREATEST(0, trunc(coalesce(v_order.delivery_fee_amount, 0)))::bigint;
  v_pct := (v_policy->>'fee_percent')::numeric;
  v_fixed := (v_policy->>'fixed_fee')::bigint;
  v_percent_fee := LEAST(v_base, floor(v_base * v_pct / 100))::bigint;
  v_platform := LEAST(v_base, v_percent_fee + v_fixed);
  IF v_policy->>'delivery_fee_mode' = 'percent' THEN
    v_delivery_income := LEAST(v_delivery, floor(v_delivery * (v_policy->>'delivery_fee_percent')::numeric / 100))::bigint;
  END IF;
  v_fee_php := v_platform + v_delivery_income;

  -- Relief at the charge instant (same clock as the normal policy).
  v_app_pct := v_pct;
  v_app_fixed := v_fixed;
  v_app_percent_fee := v_percent_fee;
  v_app_platform := v_platform;
  v_app_delivery := v_delivery_income;
  v_app_fee_php := v_fee_php;
  v_relief := public.store_fee_relief_resolve(v_order.store_id, now());
  IF v_relief.id IS NOT NULL AND v_fee_php > 0 THEN
    IF v_relief.relief_kind = 'free' THEN
      v_app_pct := 0; v_app_fixed := 0; v_app_percent_fee := 0; v_app_platform := 0; v_app_delivery := 0; v_app_fee_php := 0;
    ELSE
      v_app_pct := LEAST(v_pct, v_relief.relief_fee_percent);
      v_app_percent_fee := LEAST(v_base, floor(v_base * v_app_pct / 100))::bigint;
      v_app_platform := LEAST(v_base, v_app_percent_fee + v_fixed);
      v_app_fee_php := v_app_platform + v_delivery_income;
    END IF;
    v_relief_php := GREATEST(0, v_fee_php - v_app_fee_php);
  END IF;
  IF v_relief_php <= 0 THEN
    v_relief_php := 0;
    v_app_pct := v_pct; v_app_fixed := v_fixed; v_app_percent_fee := v_percent_fee;
    v_app_platform := v_platform; v_app_delivery := v_delivery_income; v_app_fee_php := v_fee_php;
  END IF;

  RETURN public.store_commission_record_charge_internal(
    v_order.store_id, p_order_id, NULL, v_base,
    v_app_fee_php * 100, v_fee_php * 100,
    CASE WHEN v_relief_php > 0 THEN v_relief.id ELSE NULL END, v_relief_php * 100,
    'sale_fee:order:' || p_order_id::text, p_stage,
    jsonb_build_object(
      'policy_id', v_policy->'policy_id',
      'policy', v_policy - 'policy_id',
      'commission_base_php', v_base,
      'delivery_fee_php', v_delivery,
      'fee_percent', v_pct,
      'platform_fee_php', v_percent_fee,
      'fixed_fee_php', v_platform - v_percent_fee,
      'delivery_income_php', v_delivery_income,
      'standard_fee_php', v_fee_php,
      'fee_due_php', v_app_fee_php,
      'relief_php', v_relief_php,
      'applied', jsonb_build_object(
        'fee_percent', v_app_pct,
        'platform_fee_php', v_app_percent_fee,
        'fixed_fee_php', v_app_platform - v_app_percent_fee,
        'delivery_income_php', v_app_delivery,
        'fee_due_php', v_app_fee_php
      ),
      'relief', CASE WHEN v_relief_php > 0 THEN public.store_fee_relief_json(v_relief) ELSE NULL END,
      'charged_on_status', p_stage
    )
  );
END;
$function$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. Row state (shared by ledger + admin order list)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.store_commission_row_state(
  p_adjustment_status text,
  p_fee_outstanding_minor bigint,
  p_status text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_adjustment_status = 'review_required' THEN 'review_required'
    WHEN p_fee_outstanding_minor > 0 THEN 'outstanding'
    WHEN p_status = 'relief' THEN 'relief'
    WHEN p_status = 'no_fee' THEN 'no_fee'
    WHEN p_adjustment_status = 'refunded' OR p_status = 'waived' THEN 'refunded'
    WHEN p_adjustment_status = 'kept' THEN 'kept'
    ELSE 'charged'
  END;
$function$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. Ledger page / breakdown - normal fee, relief, cancelled-order relief, net relief
--    Net relief excludes a row only when the order ended cancelled/refunded AND the store's net fee for it is 0.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.store_commission_ledger_page(
  p_store_ids uuid[],
  p_from timestamptz,
  p_to timestamptz,
  p_state text,
  p_order_no text,
  p_limit integer,
  p_offset integer
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH base AS (
    SELECT ob.*, o.order_no, o.order_status, o.buyer_payment_method, o.created_at AS order_created_at, s.store_name,
           a.id AS adj_id, a.decision AS adj_decision, a.approved_minor AS adj_approved,
           a.cash_refund_minor AS adj_cash, a.outstanding_cancel_minor AS adj_cancel,
           a.reason AS adj_reason, a.admin_user_id AS adj_admin, a.created_at AS adj_at,
           coalesce(ob.original_fee_due_minor, ob.fee_due_minor + coalesce(a.approved_minor, 0)) AS fee_charged,
           public.store_commission_row_state(ob.adjustment_status, ob.fee_outstanding_minor, ob.status) AS state
      FROM public.store_sale_fee_obligations ob
      JOIN public.store_orders o ON o.id = ob.order_id
      JOIN public.stores s ON s.id = ob.store_id
      LEFT JOIN public.store_commission_adjustments a ON a.obligation_id = ob.id
     WHERE (p_store_ids IS NULL OR ob.store_id = ANY (p_store_ids))
       AND (p_from IS NULL OR ob.created_at >= p_from)
       AND (p_to IS NULL OR ob.created_at < p_to)
       AND (nullif(btrim(coalesce(p_order_no, '')), '') IS NULL OR o.order_no ILIKE '%' || btrim(p_order_no) || '%')
  ),
  marked AS (
    SELECT b.*,
           (b.relief_minor > 0 AND b.order_status IN ('cancelled', 'refunded')
             AND b.fee_charged - coalesce(b.adj_cash, 0) - coalesce(b.adj_cancel, 0) = 0) AS relief_voided
      FROM base b
  ),
  filtered AS (
    SELECT * FROM marked
     WHERE p_state IS NULL OR p_state = 'all' OR state = p_state
        OR (p_state = 'decided' AND adj_id IS NOT NULL)
        OR (p_state = 'approved' AND adj_decision IN ('approve', 'legacy_auto'))
        OR (p_state = 'rejected' AND adj_decision = 'reject')
        OR (p_state = 'with_relief' AND relief_minor > 0)
  ),
  sums AS (
    SELECT count(*) AS n,
           coalesce(sum(confirmed_revenue_php), 0) AS base_php,
           coalesce(sum(fee_charged), 0) AS charged,
           coalesce(sum(fee_paid_minor), 0) AS paid,
           coalesce(sum(fee_outstanding_minor), 0) AS outstanding,
           coalesce(sum(adj_cash), 0) AS refunded,
           coalesce(sum(adj_cancel), 0) AS cancelled,
           count(*) FILTER (WHERE state = 'review_required') AS review_n,
           coalesce(sum(fee_charged) FILTER (WHERE state = 'review_required'), 0) AS review_fee,
           coalesce(sum(standard_fee_minor), 0) AS standard,
           coalesce(sum(relief_minor), 0) AS relief,
           coalesce(sum(relief_minor) FILTER (WHERE relief_voided), 0) AS relief_voided,
           count(*) FILTER (WHERE relief_minor > 0) AS relief_n,
           count(*) FILTER (WHERE status = 'relief') AS relief_free_n,
           count(*) FILTER (WHERE status = 'no_fee') AS no_fee_n,
           count(*) FILTER (WHERE relief_voided) AS relief_voided_n
      FROM filtered
  )
  SELECT jsonb_build_object(
    'total', (SELECT n FROM sums),
    'summary', (
      SELECT jsonb_build_object(
        'count', n,
        'commission_base_php', base_php,
        'fee_charged_minor', charged,
        'fee_paid_minor', paid,
        'fee_outstanding_minor', outstanding,
        'cash_refunded_minor', refunded,
        'outstanding_cancelled_minor', cancelled,
        'net_commission_minor', charged - refunded - cancelled,
        'review_count', review_n,
        'review_fee_minor', review_fee,
        'reconciles', charged = paid + outstanding + refunded + cancelled,
        'standard_fee_minor', standard,
        'relief_minor', relief,
        'relief_voided_minor', relief_voided,
        'net_relief_minor', relief - relief_voided,
        'relief_count', relief_n,
        'relief_free_count', relief_free_n,
        'no_fee_count', no_fee_n,
        'relief_voided_count', relief_voided_n,
        'relief_reconciles', standard = charged + relief
      ) FROM sums
    ),
    'rows', coalesce((
      SELECT jsonb_agg(r ORDER BY r.created_at DESC, r.id) FROM (
        SELECT id, store_id, store_name, order_id, order_no, order_status, buyer_payment_method,
               order_created_at, charge_stage, created_at, confirmed_revenue_php, fee_snapshot, fee_charged,
               fee_paid_minor, fee_outstanding_minor, status, adjustment_status, adjustment_trigger,
               review_flagged_at, state, adj_id, adj_decision, adj_approved, adj_cash, adj_cancel,
               adj_reason, adj_admin, adj_at,
               standard_fee_minor, relief_minor, relief_id, relief_voided
          FROM filtered
         ORDER BY created_at DESC, id
         LIMIT LEAST(500, GREATEST(1, coalesce(p_limit, 100)))
        OFFSET GREATEST(0, coalesce(p_offset, 0))
      ) r
    ), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE FUNCTION public.store_commission_breakdown(
  p_store_ids uuid[],
  p_from timestamptz,
  p_to timestamptz,
  p_group text
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH base AS (
    SELECT ob.store_id, s.store_name, ob.created_at,
           coalesce(ob.original_fee_due_minor, ob.fee_due_minor + coalesce(a.approved_minor, 0)) AS charged,
           ob.fee_paid_minor AS paid, ob.fee_outstanding_minor AS outstanding,
           coalesce(a.cash_refund_minor, 0) AS refunded, coalesce(a.outstanding_cancel_minor, 0) AS cancelled,
           ob.confirmed_revenue_php AS base_php,
           ob.standard_fee_minor AS standard, ob.relief_minor AS relief, o.order_status,
           CASE coalesce(p_group, 'day')
             WHEN 'month' THEN to_char(ob.created_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM')
             WHEN 'store' THEN ob.store_id::text
             ELSE to_char(ob.created_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD')
           END AS bucket
      FROM public.store_sale_fee_obligations ob
      JOIN public.stores s ON s.id = ob.store_id
      JOIN public.store_orders o ON o.id = ob.order_id
      LEFT JOIN public.store_commission_adjustments a ON a.obligation_id = ob.id
     WHERE (p_store_ids IS NULL OR ob.store_id = ANY (p_store_ids))
       AND (p_from IS NULL OR ob.created_at >= p_from)
       AND (p_to IS NULL OR ob.created_at < p_to)
  ),
  marked AS (
    SELECT b.*,
           (b.relief > 0 AND b.order_status IN ('cancelled', 'refunded')
             AND b.charged - b.refunded - b.cancelled = 0) AS relief_voided
      FROM base b
  )
  SELECT coalesce(jsonb_agg(b ORDER BY b.bucket DESC), '[]'::jsonb) FROM (
    SELECT bucket,
           max(store_name) FILTER (WHERE coalesce(p_group, 'day') = 'store') AS label,
           count(*) AS count, sum(base_php) AS commission_base_php,
           sum(charged) AS fee_charged_minor, sum(paid) AS fee_paid_minor,
           sum(outstanding) AS fee_outstanding_minor, sum(refunded) AS cash_refunded_minor,
           sum(cancelled) AS outstanding_cancelled_minor,
           sum(charged) - sum(refunded) - sum(cancelled) AS net_commission_minor,
           sum(standard) AS standard_fee_minor,
           sum(relief) AS relief_minor,
           coalesce(sum(relief) FILTER (WHERE relief_voided), 0) AS relief_voided_minor,
           sum(relief) - coalesce(sum(relief) FILTER (WHERE relief_voided), 0) AS net_relief_minor,
           count(*) FILTER (WHERE relief > 0) AS relief_count
      FROM marked GROUP BY bucket
  ) b;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. Relief summary (admin = owner) and schedule
-- ═══════════════════════════════════════════════════════════════════════════

-- p_relief_id NULL = all rules. Period = charge time [p_from, p_to). Rows: per store and per rule.
CREATE OR REPLACE FUNCTION public.store_fee_relief_summary(
  p_relief_id uuid,
  p_store_ids uuid[],
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH base AS (
    SELECT ob.store_id, s.store_name, c.name AS category_name, c.name_en AS category_name_en,
           ob.relief_id, ob.status, ob.standard_fee_minor AS standard, ob.relief_minor AS relief,
           coalesce(ob.original_fee_due_minor, ob.fee_due_minor + coalesce(a.approved_minor, 0)) AS charged,
           (ob.relief_minor > 0 AND o.order_status IN ('cancelled', 'refunded')
             AND coalesce(ob.original_fee_due_minor, ob.fee_due_minor + coalesce(a.approved_minor, 0))
                 - coalesce(a.cash_refund_minor, 0) - coalesce(a.outstanding_cancel_minor, 0) = 0) AS voided
      FROM public.store_sale_fee_obligations ob
      JOIN public.store_orders o ON o.id = ob.order_id
      JOIN public.stores s ON s.id = ob.store_id
      LEFT JOIN public.store_categories c ON c.id = s.store_category_id
      LEFT JOIN public.store_commission_adjustments a ON a.obligation_id = ob.id
     WHERE ob.relief_minor > 0
       AND (p_relief_id IS NULL OR ob.relief_id = p_relief_id)
       AND (p_store_ids IS NULL OR ob.store_id = ANY (p_store_ids))
       AND (p_from IS NULL OR ob.created_at >= p_from)
       AND (p_to IS NULL OR ob.created_at < p_to)
  ),
  tot AS (
    SELECT count(*) AS n, count(DISTINCT store_id) AS stores,
           coalesce(sum(standard), 0) AS standard, coalesce(sum(charged), 0) AS charged,
           coalesce(sum(relief), 0) AS relief,
           coalesce(sum(relief) FILTER (WHERE voided), 0) AS voided,
           count(*) FILTER (WHERE voided) AS voided_n,
           count(*) FILTER (WHERE status = 'relief') AS free_n
      FROM base
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object(
       'count', n, 'store_count', stores, 'free_count', free_n,
       'standard_fee_minor', standard, 'fee_charged_minor', charged, 'relief_minor', relief,
       'relief_voided_minor', voided, 'relief_voided_count', voided_n, 'net_relief_minor', relief - voided,
       'reconciles', standard = charged + relief) FROM tot),
    'by_store', coalesce((
      SELECT jsonb_agg(x ORDER BY x.net_relief_minor DESC, x.store_name) FROM (
        SELECT store_id, max(store_name) AS store_name, max(category_name) AS category_name,
               max(category_name_en) AS category_name_en,
               count(*) AS count, sum(standard) AS standard_fee_minor, sum(charged) AS fee_charged_minor,
               sum(relief) AS relief_minor,
               coalesce(sum(relief) FILTER (WHERE voided), 0) AS relief_voided_minor,
               count(*) FILTER (WHERE voided) AS relief_voided_count,
               sum(relief) - coalesce(sum(relief) FILTER (WHERE voided), 0) AS net_relief_minor
          FROM base GROUP BY store_id
      ) x), '[]'::jsonb),
    'by_relief', coalesce((
      SELECT jsonb_agg(y) FROM (
        SELECT relief_id, count(*) AS count, count(DISTINCT store_id) AS store_count,
               sum(standard) AS standard_fee_minor, sum(charged) AS fee_charged_minor, sum(relief) AS relief_minor,
               coalesce(sum(relief) FILTER (WHERE voided), 0) AS relief_voided_minor,
               sum(relief) - coalesce(sum(relief) FILTER (WHERE voided), 0) AS net_relief_minor
          FROM base GROUP BY relief_id
      ) y), '[]'::jsonb)
  );
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_summary(uuid, uuid[], timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_summary(uuid, uuid[], timestamptz, timestamptz) TO service_role;

-- Current + upcoming fee for one store (owner card, admin hub). Uses the store's current taxonomy and the same
-- resolvers as the charge. Upcoming = every boundary (rule start/end) in the next 400 days, evaluated at that instant.
CREATE OR REPLACE FUNCTION public.store_fee_relief_schedule(p_store_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_policy jsonb := public.store_commission_resolve_policy(p_store_id);
  v_now timestamptz := now();
  v_cur public.store_fee_reliefs%ROWTYPE;
  v_steps jsonb := '[]'::jsonb;
  v_prev_id uuid;
  v_at timestamptz;
  v_r public.store_fee_reliefs%ROWTYPE;
BEGIN
  v_cur := public.store_fee_relief_resolve(p_store_id, v_now);
  v_prev_id := v_cur.id;
  FOR v_at IN
    SELECT DISTINCT t FROM (
      SELECT r.starts_at AS t FROM public.store_fee_reliefs r WHERE r.cancelled_at IS NULL
      UNION SELECT r.ends_at FROM public.store_fee_reliefs r WHERE r.cancelled_at IS NULL
    ) z
     WHERE t > v_now AND t < v_now + interval '400 days'
     ORDER BY t
  LOOP
    v_r := public.store_fee_relief_resolve(p_store_id, v_at);
    IF v_r.id IS DISTINCT FROM v_prev_id THEN
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('from', v_at, 'relief', public.store_fee_relief_json(v_r)));
      v_prev_id := v_r.id;
    END IF;
    EXIT WHEN jsonb_array_length(v_steps) >= 6;
  END LOOP;
  RETURN jsonb_build_object(
    'store_id', p_store_id,
    'as_of', v_now,
    'normal_fee_percent', v_policy->'fee_percent',
    'normal_fixed_fee', v_policy->'fixed_fee',
    'normal_scope', v_policy->'scope',
    'current', public.store_fee_relief_json(v_cur),
    'upcoming', v_steps
  );
END;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_schedule(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_schedule(uuid) TO service_role;

-- Launch promise rule (banner / application / intro / agreement "free until").
CREATE OR REPLACE FUNCTION public.store_fee_relief_launch_promise()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.store_fee_relief_json(r) FROM public.store_fee_reliefs r
   WHERE r.is_launch_promise AND r.cancelled_at IS NULL AND r.ends_at > now()
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_launch_promise() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_launch_promise() TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 9. Admin writes (service_role; caller passes the admin id and checks permission)
-- ═══════════════════════════════════════════════════════════════════════════

-- Latest signed promise end (exclusive instant) - a launch-promise rule may not end before it.
CREATE OR REPLACE FUNCTION public.store_fee_relief_signed_promise_end()
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ((max(a.free_until) + 1)::timestamp AT TIME ZONE 'Asia/Manila')
    FROM public.store_partner_agreements a
   WHERE a.free_until IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_signed_promise_end() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_signed_promise_end() TO service_role;

CREATE OR REPLACE FUNCTION public.admin_fee_relief_create(p jsonb, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kind text := p->>'kind';
  v_scope text := p->>'scope';
  v_pct numeric := nullif(p->>'relief_fee_percent', '')::numeric;
  v_start timestamptz := (p->>'starts_at')::timestamptz;
  v_end timestamptz := (p->>'ends_at')::timestamptz;
  v_store_ids uuid[];
  v_id uuid;
  v_row public.store_fee_reliefs%ROWTYPE;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_start IS NULL OR v_end IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_window');
  END IF;
  -- start "now" is allowed: a start in the past (beyond 5 minutes of request latency) is refused.
  IF v_start < now() - interval '5 minutes' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'start_in_past');
  END IF;
  IF v_start < now() THEN v_start := now(); END IF;
  IF v_end <= v_start THEN
    RETURN jsonb_build_object('ok', false, 'error', 'end_before_start');
  END IF;
  IF v_scope = 'store' THEN
    SELECT array_agg(DISTINCT x::uuid) INTO v_store_ids FROM jsonb_array_elements_text(coalesce(p->'store_ids', '[]'::jsonb)) x;
    IF v_store_ids IS NULL OR EXISTS (SELECT 1 FROM unnest(v_store_ids) u WHERE NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.id = u)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'store_not_found');
    END IF;
  END IF;
  IF v_kind = 'rate' AND (v_pct IS NULL OR v_pct < 0 OR v_pct >= 100) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_rate');
  END IF;

  BEGIN
    INSERT INTO public.store_fee_reliefs (
      name_ko, name_en, relief_kind, relief_fee_percent, scope, category_id, topic_id, store_ids,
      starts_at, ends_at, is_launch_promise, reason, created_by, updated_by
    ) VALUES (
      btrim(p->>'name_ko'), btrim(p->>'name_en'), v_kind, CASE WHEN v_kind = 'rate' THEN v_pct ELSE NULL END,
      v_scope,
      CASE WHEN v_scope = 'category' THEN (p->>'category_id')::uuid END,
      CASE WHEN v_scope = 'topic' THEN (p->>'topic_id')::uuid END,
      CASE WHEN v_scope = 'store' THEN v_store_ids END,
      v_start, v_end, false, btrim(coalesce(p->>'reason', '')), p_actor, p_actor
    ) RETURNING * INTO v_row;
  EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation OR invalid_text_representation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_input', 'detail', SQLERRM);
  END;

  INSERT INTO public.store_fee_relief_logs (relief_id, action, before_json, after_json, reason, actor)
  VALUES (v_row.id, 'create', NULL, to_jsonb(v_row), v_row.reason, p_actor);

  RETURN jsonb_build_object('ok', true, 'relief', to_jsonb(v_row));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_fee_relief_create(jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fee_relief_create(jsonb, uuid) TO service_role;

-- p_action: 'change_end' (p_new_end required) | 'stop' (end = now, started only) | 'cancel' (not started only)
CREATE OR REPLACE FUNCTION public.admin_fee_relief_update(
  p_id uuid,
  p_revision bigint,
  p_action text,
  p_new_end timestamptz,
  p_reason text,
  p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.store_fee_reliefs%ROWTYPE;
  v_new public.store_fee_reliefs%ROWTYPE;
  v_now timestamptz := now();
  v_end timestamptz;
  v_promise_end timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  SELECT * INTO v_old FROM public.store_fee_reliefs WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_old.revision IS DISTINCT FROM p_revision THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale_revision', 'revision', v_old.revision);
  END IF;
  IF v_old.cancelled_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'cancelled');
  END IF;
  IF v_old.ends_at <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_ended');
  END IF;

  IF p_action = 'cancel' THEN
    IF v_old.starts_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_started');
    END IF;
    UPDATE public.store_fee_reliefs
       SET cancelled_at = v_now, revision = revision + 1, updated_by = p_actor, updated_at = v_now
     WHERE id = p_id RETURNING * INTO v_new;
  ELSIF p_action IN ('stop', 'change_end') THEN
    IF p_action = 'stop' THEN
      IF v_old.starts_at > v_now THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_started_use_cancel');
      END IF;
      v_end := v_now;
    ELSE
      v_end := p_new_end;
      IF v_end IS NULL OR v_end <= v_now OR v_end <= v_old.starts_at THEN
        RETURN jsonb_build_object('ok', false, 'error', 'end_in_past');
      END IF;
    END IF;
    IF v_old.is_launch_promise THEN
      v_promise_end := public.store_fee_relief_signed_promise_end();
      IF v_promise_end IS NOT NULL AND v_end < v_promise_end THEN
        RETURN jsonb_build_object('ok', false, 'error', 'before_signed_promise', 'signed_promise_end', v_promise_end);
      END IF;
    END IF;
    UPDATE public.store_fee_reliefs
       SET ends_at = v_end, revision = revision + 1, updated_by = p_actor, updated_at = v_now
     WHERE id = p_id RETURNING * INTO v_new;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
  END IF;

  INSERT INTO public.store_fee_relief_logs (relief_id, action, before_json, after_json, reason, actor)
  VALUES (p_id, p_action, to_jsonb(v_old), to_jsonb(v_new), btrim(p_reason), p_actor);

  RETURN jsonb_build_object('ok', true, 'relief', to_jsonb(v_new));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_fee_relief_update(uuid, bigint, text, timestamptz, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fee_relief_update(uuid, bigint, text, timestamptz, text, uuid) TO service_role;

-- Preview of a draft rule: target stores by category with their normal rate now, and how many of them are
-- covered by an existing better-or-equal rule over the WHOLE draft window (so the draft would apply to none of them)
-- or part of it. Read-only.
CREATE OR REPLACE FUNCTION public.admin_fee_relief_preview(p jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH d AS (
    SELECT p->>'kind' AS kind, nullif(p->>'relief_fee_percent', '')::numeric AS pct, p->>'scope' AS scope,
           nullif(p->>'category_id', '')::uuid AS category_id, nullif(p->>'topic_id', '')::uuid AS topic_id,
           ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p->'store_ids', '[]'::jsonb)) x) AS store_ids,
           GREATEST(now(), (p->>'starts_at')::timestamptz) AS s, (p->>'ends_at')::timestamptz AS e
  ),
  st AS (
    SELECT s.id, s.store_category_id, s.store_topic_id, c.name AS category_name, c.name_en AS category_name_en,
           (public.store_commission_resolve_policy(s.id)->>'fee_percent')::numeric AS normal_pct
      FROM public.stores s
      LEFT JOIN public.store_categories c ON c.id = s.store_category_id
      CROSS JOIN d
     WHERE s.approval_status = 'approved'
       AND (d.scope = 'all'
         OR (d.scope = 'category' AND s.store_category_id = d.category_id)
         OR (d.scope = 'topic' AND s.store_topic_id = d.topic_id)
         OR (d.scope = 'store' AND s.id = ANY (d.store_ids)))
  ),
  better AS (
    SELECT st.id AS store_id, r.starts_at, r.ends_at, r.id AS relief_id, r.name_ko, r.name_en
      FROM st CROSS JOIN d
      JOIN public.store_fee_reliefs r ON r.cancelled_at IS NULL AND r.starts_at < d.e AND r.ends_at > d.s
       AND (r.scope = 'all' OR (r.scope = 'category' AND r.category_id = st.store_category_id)
            OR (r.scope = 'topic' AND r.topic_id = st.store_topic_id) OR (r.scope = 'store' AND st.id = ANY (r.store_ids)))
       AND (r.relief_kind = 'free' OR (d.kind = 'rate' AND r.relief_fee_percent <= d.pct))
  ),
  cover AS (
    SELECT st.id,
           EXISTS (SELECT 1 FROM better b, d WHERE b.store_id = st.id AND b.starts_at <= d.s AND b.ends_at >= d.e) AS fully,
           EXISTS (SELECT 1 FROM better b WHERE b.store_id = st.id) AS partly
      FROM st
  )
  SELECT jsonb_build_object(
    'window', (SELECT jsonb_build_object('starts_at', s, 'ends_at', e) FROM d),
    'store_count', (SELECT count(*) FROM st),
    'fully_covered_count', (SELECT count(*) FROM cover WHERE fully),
    'partly_covered_count', (SELECT count(*) FROM cover WHERE partly AND NOT fully),
    'by_category', coalesce((
      SELECT jsonb_agg(x ORDER BY x.category_name NULLS LAST) FROM (
        SELECT st.category_name, st.category_name_en, count(*) AS store_count,
               min(st.normal_pct) AS normal_pct_min, max(st.normal_pct) AS normal_pct_max,
               (SELECT CASE WHEN d.kind = 'free' THEN 0 ELSE LEAST(min(st.normal_pct), d.pct) END FROM d) AS applied_pct_min,
               (SELECT CASE WHEN d.kind = 'free' THEN 0 ELSE LEAST(max(st.normal_pct), d.pct) END FROM d) AS applied_pct_max,
               count(*) FILTER (WHERE cv.fully) AS fully_covered_count,
               count(*) FILTER (WHERE cv.partly AND NOT cv.fully) AS partly_covered_count
          FROM st JOIN cover cv ON cv.id = st.id
         GROUP BY st.category_name, st.category_name_en
      ) x), '[]'::jsonb),
    'overlaps', coalesce((
      SELECT jsonb_agg(DISTINCT jsonb_build_object('id', b.relief_id, 'name_ko', b.name_ko, 'name_en', b.name_en,
                                                   'starts_at', b.starts_at, 'ends_at', b.ends_at))
        FROM better b), '[]'::jsonb)
  );
$$;
REVOKE ALL ON FUNCTION public.admin_fee_relief_preview(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fee_relief_preview(jsonb) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 10. Cash gate - a store whose relief right now is 'free' takes orders (no fee will be charged)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.store_orders_enforce_cash_order_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pos jsonb;
  v_relief public.store_fee_reliefs%ROWTYPE;
BEGIN
  IF public.store_cash_order_gate_mode() = 'off' THEN
    RETURN NEW;
  END IF;
  v_relief := public.store_fee_relief_resolve(NEW.store_id, now());
  IF v_relief.id IS NOT NULL AND v_relief.relief_kind = 'free' THEN
    RETURN NEW;
  END IF;
  v_pos := public.store_cash_position(NEW.store_id);
  IF coalesce((v_pos->>'orderable')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'store_cash_insufficient'
      USING ERRCODE = 'P0001', DETAIL = 'net_minor=' || coalesce(v_pos->>'net_minor', '0');
  END IF;
  RETURN NEW;
END;
$function$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 11. Integrity (+ alerts)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.store_commission_integrity_report(p_store_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH ob AS (
    SELECT * FROM public.store_sale_fee_obligations
     WHERE p_store_ids IS NULL OR store_id = ANY (p_store_ids)
  ),
  i1 AS (  -- charged = remaining due + approved adjustments
    SELECT ob.id FROM ob LEFT JOIN public.store_commission_adjustments a ON a.obligation_id = ob.id
     WHERE ob.original_fee_due_minor IS NOT NULL
       AND ob.original_fee_due_minor <> ob.fee_due_minor + coalesce(a.approved_minor, 0)
  ),
  i2 AS (  -- Cash actually taken for the order = fee_paid_minor
    SELECT ob.id FROM ob
     WHERE ob.fee_paid_minor <> (
       coalesce((SELECT sum(l.amount_minor) FROM public.business_cash_ledger l
                  WHERE l.entry_kind = 'SALE_FEE' AND l.related_type = 'store_order' AND l.related_id = ob.order_id::text), 0)
     + coalesce((SELECT sum(l.amount_minor) FROM public.business_cash_ledger l
                  WHERE l.entry_kind = 'SALE_FEE_SETTLEMENT' AND l.related_id = ob.id::text), 0)
     - coalesce((SELECT sum(l.amount_minor) FROM public.business_cash_ledger l
                  WHERE l.entry_kind = 'SALE_FEE_REVERSAL'
                    AND (l.related_id = ob.order_id::text
                         OR l.related_id IN (SELECT a.id::text FROM public.store_commission_adjustments a WHERE a.obligation_id = ob.id))), 0))
  ),
  i3 AS (  -- status matches amounts
    SELECT ob.id FROM ob
     WHERE (ob.status = 'open' AND ob.fee_outstanding_minor = 0)
        OR (ob.status = 'settled' AND ob.fee_outstanding_minor <> 0)
        OR (ob.status = 'waived' AND ob.fee_due_minor <> 0)
        OR (ob.status = 'relief' AND (coalesce(ob.original_fee_due_minor, -1) <> 0 OR ob.relief_minor <= 0))
        OR (ob.status = 'no_fee' AND (ob.standard_fee_minor <> 0 OR ob.fee_due_minor <> 0))
  ),
  i4 AS (  -- closed order with a live fee must be in review or decided
    SELECT ob.id FROM ob JOIN public.store_orders o ON o.id = ob.order_id
     WHERE o.order_status IN ('cancelled', 'refunded') AND ob.adjustment_status = 'none'
       AND ob.status <> 'waived' AND ob.fee_due_minor > 0
  ),
  i5 AS (  -- relief: normal fee = charged (original) + relief
    SELECT ob.id FROM ob
     WHERE ob.standard_fee_minor <> coalesce(ob.original_fee_due_minor, ob.fee_due_minor) + ob.relief_minor
  ),
  acct AS (
    SELECT a.store_id, a.balance_minor,
           (SELECT coalesce(sum(CASE WHEN l.direction = 'credit' THEN l.amount_minor ELSE -l.amount_minor END), 0)
              FROM public.business_cash_ledger l WHERE l.store_id = a.store_id) AS ledger_sum,
           public.store_commission_cash_account_is_d5_legacy(a.store_id, a.updated_at) AS d5_legacy
      FROM public.business_cash_accounts a
     WHERE p_store_ids IS NULL OR a.store_id = ANY (p_store_ids)
  ),
  i6 AS (SELECT store_id, d5_legacy FROM acct WHERE balance_minor <> ledger_sum),
  i7 AS (SELECT id FROM ob WHERE original_fee_due_minor IS NULL),
  ic AS (  -- GFT-02: sale Coin per order <= platform_funded_amount (option A); pre-cutoff rows = legacy_preserved
    SELECT e.related_id AS order_id,
           e.created_at < '2026-10-20 20:30:00+00'::timestamptz AS legacy
      FROM public.store_economic_point_ledger e
      LEFT JOIN public.store_orders o ON o.id::text = e.related_id
     WHERE e.idempotency_key LIKE 'sale_coin:%'
       AND (p_store_ids IS NULL OR e.store_id = ANY (p_store_ids))
       AND e.amount > GREATEST(0, trunc(coalesce(o.platform_funded_amount, 0)))
  ),
  v AS (
    SELECT 'charged_eq_due_plus_adjustments'::text AS chk, ob.id, ob.created_at < public.store_commission_d5_legacy_cutoff() AS d5_legacy
      FROM i1 JOIN ob ON ob.id = i1.id
    UNION ALL
    SELECT 'cash_ledger_eq_fee_paid', ob.id, ob.created_at < public.store_commission_d5_legacy_cutoff() FROM i2 JOIN ob ON ob.id = i2.id
    UNION ALL
    SELECT 'status_matches_amounts', ob.id, ob.created_at < public.store_commission_d5_legacy_cutoff() FROM i3 JOIN ob ON ob.id = i3.id
    UNION ALL
    SELECT 'closed_orders_reviewed', ob.id, ob.created_at < public.store_commission_d5_legacy_cutoff() FROM i4 JOIN ob ON ob.id = i4.id
    UNION ALL
    SELECT 'standard_eq_charged_plus_relief', ob.id, false FROM i5 JOIN ob ON ob.id = i5.id
    UNION ALL
    SELECT 'balance_eq_ledger_sum', i6.store_id, i6.d5_legacy FROM i6
  ),
  agg AS (
    SELECT c.chk,
           jsonb_build_object(
             'violations', (SELECT count(*) FROM v WHERE v.chk = c.chk),
             'ids', (SELECT coalesce(jsonb_agg(id), '[]') FROM (SELECT id FROM v WHERE v.chk = c.chk LIMIT 50) x),
             'legacy_preserved', (SELECT count(*) FROM v WHERE v.chk = c.chk AND v.d5_legacy),
             'new_violations', (SELECT count(*) FROM v WHERE v.chk = c.chk AND NOT v.d5_legacy),
             'new_ids', (SELECT coalesce(jsonb_agg(id), '[]') FROM (SELECT id FROM v WHERE v.chk = c.chk AND NOT v.d5_legacy LIMIT 50) x)
           ) AS body
      FROM unnest(ARRAY['charged_eq_due_plus_adjustments', 'cash_ledger_eq_fee_paid', 'status_matches_amounts',
                        'closed_orders_reviewed', 'standard_eq_charged_plus_relief', 'balance_eq_ledger_sum']) AS c(chk)
  )
  SELECT jsonb_build_object(
    'obligations', (SELECT count(*) FROM ob),
    'charged_eq_due_plus_adjustments', (SELECT body FROM agg WHERE chk = 'charged_eq_due_plus_adjustments'),
    'cash_ledger_eq_fee_paid', (SELECT body FROM agg WHERE chk = 'cash_ledger_eq_fee_paid'),
    'status_matches_amounts', (SELECT body FROM agg WHERE chk = 'status_matches_amounts'),
    'closed_orders_reviewed', (SELECT body FROM agg WHERE chk = 'closed_orders_reviewed'),
    'standard_eq_charged_plus_relief', (SELECT body FROM agg WHERE chk = 'standard_eq_charged_plus_relief'),
    'balance_eq_ledger_sum', (SELECT body FROM agg WHERE chk = 'balance_eq_ledger_sum'),
    'original_unknown', jsonb_build_object('count', (SELECT count(*) FROM i7), 'ids', (SELECT coalesce(jsonb_agg(id), '[]') FROM (SELECT id FROM i7 LIMIT 50) x)),
    'sale_coin_le_platform_coupon', jsonb_build_object(
      'violations', (SELECT count(*) FROM ic WHERE NOT legacy),
      'ids', (SELECT coalesce(jsonb_agg(order_id), '[]') FROM (SELECT order_id FROM ic WHERE NOT legacy LIMIT 50) x),
      'legacy_preserved', (SELECT count(*) FROM ic WHERE legacy),
      'legacy_ids', (SELECT coalesce(jsonb_agg(order_id), '[]') FROM (SELECT order_id FROM ic WHERE legacy LIMIT 50) x)),
    'legacy_cutoff', public.store_commission_d5_legacy_cutoff()
  );
$function$;

-- (alert list + label for standard_eq_charged_plus_relief; rest identical to 20270603125000)
CREATE OR REPLACE FUNCTION public.store_commission_enqueue_exception_notifications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_review integer := 0;
  v_mismatch integer := 0;
  v_integrity integer := 0;
  v_payout integer := 0;
  v_report jsonb;
  v_check text;
  v_label text;
  r record;
BEGIN
  IF to_regclass('public.admin_notification_outbox') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'admin_notification_outbox_missing');
  END IF;

  -- 1) Open reviews whose alert never reached the outbox (e.g. enqueue failed in the trigger).
  FOR r IN
    SELECT ob.id FROM public.store_sale_fee_obligations ob
     WHERE ob.adjustment_status = 'review_required'
       AND NOT EXISTS (SELECT 1 FROM public.admin_notification_outbox x WHERE x.source_key = 'settlement_review:' || ob.id::text)
     ORDER BY ob.review_flagged_at NULLS LAST
     LIMIT 500
  LOOP
    IF public.store_commission_notify_review(r.id) THEN v_review := v_review + 1; END IF;
  END LOOP;

  -- 2) Cash balance <> ledger sum (keyed by store + current difference: a new difference = a new event).
  FOR r IN
    SELECT a.store_id, s.store_name, a.balance_minor,
           coalesce((SELECT sum(CASE WHEN l.direction = 'credit' THEN l.amount_minor ELSE -l.amount_minor END)
                       FROM public.business_cash_ledger l WHERE l.store_id = a.store_id), 0)::bigint AS ledger_sum,
           public.store_commission_cash_account_is_d5_legacy(a.store_id, a.updated_at) AS d5_legacy
      FROM public.business_cash_accounts a
      JOIN public.stores s ON s.id = a.store_id
  LOOP
    CONTINUE WHEN r.balance_minor = r.ledger_sum;
    -- R-D5: a mismatch untouched since the cutoff is preserved as-is (reported, not alerted).
    CONTINUE WHEN r.d5_legacy;
    IF public.store_commission_notify_admin(
         'settlement_exception:balance_mismatch:' || r.store_id::text || ':' || (r.balance_minor - r.ledger_sum)::text,
         'settlement_financial_exception', 'critical',
         E'[\uC6D0\uC7A5 \uBD88\uC77C\uCE58] ' || coalesce(r.store_name, r.store_id::text),
         E'\uCE90\uC2DC \uC794\uC561 ' || public.store_commission_php_text(r.balance_minor) || E' \u2260 \uC6D0\uC7A5 \uD569\uACC4 ' || public.store_commission_php_text(r.ledger_sum)
           || E' (\uCC28\uC774 ' || public.store_commission_php_text(r.balance_minor - r.ledger_sum) || E') \u00B7 \uADFC\uAC70 \uD655\uC778 \uC804 \uC784\uC758 \uC815\uC815 \uAE08\uC9C0',
         '/admin/store-settlements?tab=exceptions&store_id=' || r.store_id::text,
         'stores', r.store_id::text) THEN
      v_mismatch := v_mismatch + 1;
    END IF;
  END LOOP;

  -- 3) Obligation-level integrity violations (cash ledger <> fee paid = double charge / double refund suspect).
  v_report := public.store_commission_integrity_report(NULL);
  FOREACH v_check IN ARRAY ARRAY['charged_eq_due_plus_adjustments', 'cash_ledger_eq_fee_paid', 'status_matches_amounts', 'closed_orders_reviewed', 'standard_eq_charged_plus_relief']
  LOOP
    v_label := CASE v_check
      WHEN 'cash_ledger_eq_fee_paid' THEN E'\uC774\uC911 \uCC28\uAC10\u00B7\uD658\uAE09 \uC758\uC2EC (\uCE90\uC2DC \uC6D0\uC7A5 \u2260 \uC218\uC218\uB8CC \uB0A9\uBD80\uC561)'
      WHEN 'charged_eq_due_plus_adjustments' THEN E'\uBD80\uACFC\uC561 \u2260 \uC794\uC5EC \uBD80\uACFC + \uC2B9\uC778 \uD658\uAE09'
      WHEN 'status_matches_amounts' THEN E'\uC0C1\uD0DC\uC640 \uAE08\uC561 \uBD88\uC77C\uCE58'
      WHEN 'standard_eq_charged_plus_relief' THEN E'\uC815\uC0C1 \uC218\uC218\uB8CC \u2260 \uBD80\uACFC + \uAC10\uBA74'
      ELSE E'\uCDE8\uC18C\u00B7\uD658\uBD88 \uC8FC\uBB38 \uC218\uC218\uB8CC \uAC80\uD1A0 \uB204\uB77D'
    END;
    FOR r IN
      SELECT ob.id, ob.store_id, o.order_no, st.store_name
        FROM jsonb_array_elements_text(coalesce(v_report -> v_check -> 'new_ids', '[]'::jsonb)) AS x(id)
        JOIN public.store_sale_fee_obligations ob ON ob.id = x.id::uuid
        JOIN public.store_orders o ON o.id = ob.order_id
        JOIN public.stores st ON st.id = ob.store_id
    LOOP
      IF public.store_commission_notify_admin(
           'settlement_exception:' || v_check || ':' || r.id::text,
           'settlement_financial_exception', 'critical',
           E'[\uAE08\uC735 \uC608\uC678] ' || coalesce(r.store_name, '') || E' \u00B7 #' || coalesce(r.order_no, ''),
           v_label || E' \u00B7 \uADFC\uAC70 \uD655\uC778 \uC804 \uC784\uC758 \uC815\uC815 \uAE08\uC9C0',
           '/admin/store-settlements?tab=ledger&order_no=' || coalesce(r.order_no, '') || '&open=' || r.id::text,
           'store_sale_fee_obligations', r.id::text) THEN
        v_integrity := v_integrity + 1;
      END IF;
    END LOOP;
  END LOOP;

  -- 4) Payout suspects: Coin above platform-held money (duplicate payout) / legacy manual payouts.
  FOR r IN
    SELECT x->>'order_id' AS order_id, x->>'order_no' AS order_no, x->>'store_id' AS store_id, x->>'store_name' AS store_name,
           (x->>'coin_over_credit')::bigint AS over, x->>'class' AS cls, (x->>'legacy_net_php')::bigint AS legacy_php
      FROM jsonb_array_elements(public.store_platform_payable_page(NULL, NULL, NULL, 'exceptions', 500, 0) -> 'rows') AS x
     -- R-D5: orders created before the cutoff are preserved as-is (reported, not alerted).
     WHERE NOT EXISTS (
       SELECT 1 FROM public.store_orders o
        WHERE o.id::text = x->>'order_id' AND o.created_at < public.store_commission_d5_legacy_cutoff()
     )
  LOOP
    IF r.over > 0 THEN
      IF public.store_commission_notify_admin(
           'settlement_exception:coin_over_credit:' || r.order_id,
           'settlement_financial_exception', 'critical',
           E'[\uC911\uBCF5 \uC9C0\uAE09 \uC758\uC2EC] ' || coalesce(r.store_name, '') || E' \u00B7 #' || coalesce(r.order_no, ''),
           E'\uD50C\uB7AB\uD3FC \uBCF4\uC720\uBD84(\uC0C1\uD488\uAD8C \uB808\uC77C \uC81C\uC678)\uBCF4\uB2E4 \uCF54\uC778 ' || r.over::text || E' \uCD08\uACFC \uC9C0\uAE09 \u00B7 \uADFC\uAC70 \uD655\uC778 \uC804 \uD68C\uC218 \uAE08\uC9C0',
           '/admin/store-settlements?tab=exceptions&store_id=' || r.store_id,
           'store_orders', r.order_id) THEN
        v_payout := v_payout + 1;
      END IF;
    END IF;
    IF r.cls = 'legacy_manual_paid' THEN
      IF public.store_commission_notify_admin(
           'settlement_exception:legacy_manual_paid:' || r.order_id,
           'settlement_financial_exception', 'warning',
           E'[\uACFC\uAC70 \uC218\uB3D9 \uC9C0\uAE09 \uD655\uC778] ' || coalesce(r.store_name, '') || E' \u00B7 #' || coalesce(r.order_no, ''),
           E'\uC9C1\uC811 \uACB0\uC81C \uC8FC\uBB38\uC5D0 \uC218\uB3D9 \uC9C0\uAE09 \uAE30\uB85D \u20B1' || r.legacy_php::text || E' \u00B7 \uC774\uC911 \uC9C0\uAE09 \uC5EC\uBD80 \uD655\uC778 \uD544\uC694',
           '/admin/store-settlements?tab=exceptions&store_id=' || r.store_id,
           'store_orders', r.order_id) THEN
        v_payout := v_payout + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'review_replayed', v_review, 'balance_mismatch', v_mismatch,
                            'integrity', v_integrity, 'payout_suspects', v_payout);
END;
$function$;

REVOKE ALL ON FUNCTION public.store_commission_record_charge_internal(uuid, uuid, uuid, bigint, bigint, bigint, uuid, bigint, text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 12. Data
-- ═══════════════════════════════════════════════════════════════════════════

-- 12-a) delivery_launch_settings.free_until -> the launch-promise rule (one source for "free until").
--       Starts at apply time (no partial retroactivity), ends at the next day 00:00 Manila. Skipped when no date,
--       when the date is already past, or when a promise rule already exists.
WITH src AS (
  SELECT d.free_until FROM public.delivery_launch_settings d
   WHERE d.id = 1 AND d.free_until IS NOT NULL
     AND d.free_until >= (now() AT TIME ZONE 'Asia/Manila')::date
)
, ins AS (
  INSERT INTO public.store_fee_reliefs (
    name_ko, name_en, relief_kind, relief_fee_percent, scope, starts_at, ends_at, is_launch_promise, reason
  )
  SELECT E'DIPICK \uC624\uD508 \uAE30\uB150 \uC218\uC218\uB8CC \uBB34\uB8CC', 'DIPICK opening: no fee', 'free', NULL, 'all',
         now(), ((src.free_until + 1)::timestamp AT TIME ZONE 'Asia/Manila'), true,
         'migrated from delivery_launch_settings.free_until'
    FROM src
   WHERE NOT EXISTS (SELECT 1 FROM public.store_fee_reliefs r WHERE r.is_launch_promise AND r.cancelled_at IS NULL)
  RETURNING *
)
INSERT INTO public.store_fee_relief_logs (relief_id, action, before_json, after_json, reason, actor)
SELECT ins.id, 'migrate', NULL, to_jsonb(ins), ins.reason, NULL FROM ins;

-- 12-b) Test-only fee policies left inactive but visible (R6) -> archived. Values untouched.
UPDATE public.store_fee_policies
   SET is_archived = true, archived_at = now(), archive_reason = 'test policy (fin-ssot QA) archived by fee relief migration'
 WHERE policy_name LIKE 'fin-ssot-%' AND NOT is_active AND NOT coalesce(is_archived, false);

COMMIT;
