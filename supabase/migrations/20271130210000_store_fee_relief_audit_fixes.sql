-- Store fee relief - final audit fixes (Owner 2026-11-30 "한 번에 수정").
-- Design: docs/audit/delivery-fee-relief-design-2026-11-30.md section 15.
--  F2  launch promise rule can be created again from the admin relief tab (one at a time: non-overlapping windows)
--  F3  a relief that does not lower the store's fee (rate >= normal rate, or free on a 0-fee store) is not shown as
--      "current/upcoming relief" in the schedule (owner card, owner band, admin hub)
--  F4  signed free periods are protected per store: a change to the launch promise or a store launch rule may not
--      leave a signed store uncovered before its signed date (only the stores the change affects are checked)
--  F5  relief summary uses the relief index (relief_id IS NOT NULL)
--  P   preview reports how many target stores the draft would not lower (no_effect_count)
-- Function bodies are ASCII only (production apply tool).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- F2. One launch promise at a time = no two non-cancelled promise windows overlap (an ended promise no longer blocks)
-- ═══════════════════════════════════════════════════════════════════════════
DROP INDEX IF EXISTS public.store_fee_reliefs_one_promise_uidx;
ALTER TABLE public.store_fee_reliefs DROP CONSTRAINT IF EXISTS store_fee_reliefs_promise_no_overlap;
ALTER TABLE public.store_fee_reliefs ADD CONSTRAINT store_fee_reliefs_promise_no_overlap
  EXCLUDE USING gist (tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (is_launch_promise AND cancelled_at IS NULL);

-- Current launch promise = started and not ended (banner / application / agreement "free until").
CREATE OR REPLACE FUNCTION public.store_fee_relief_launch_promise()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.store_fee_relief_json(r) FROM public.store_fee_reliefs r
   WHERE r.is_launch_promise AND r.cancelled_at IS NULL AND r.starts_at <= now() AND r.ends_at > now()
   ORDER BY r.starts_at DESC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_launch_promise() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_launch_promise() TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- F3. Does relief r lower this policy's fee at all?
-- ═══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.store_fee_relief_lowers_fee(r public.store_fee_reliefs, p_policy jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN r.id IS NULL THEN false
    WHEN r.relief_kind = 'free' THEN
         coalesce((p_policy->>'fee_percent')::numeric, 0) > 0
      OR coalesce((p_policy->>'fixed_fee')::numeric, 0) > 0
      OR (p_policy->>'delivery_fee_mode' = 'percent' AND coalesce((p_policy->>'delivery_fee_percent')::numeric, 0) > 0)
    ELSE coalesce(r.relief_fee_percent, 100) < coalesce((p_policy->>'fee_percent')::numeric, 0)
  END;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_lowers_fee(public.store_fee_reliefs, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_lowers_fee(public.store_fee_reliefs, jsonb) TO service_role;

-- Schedule: current/upcoming relief only when it lowers the fee (same resolver as the charge; a rule that does not
-- lower the fee charges the normal fee, so showing it as relief would be wrong).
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
  v_cur_json jsonb;
  v_steps jsonb := '[]'::jsonb;
  v_prev_id uuid;
  v_at timestamptz;
  v_r public.store_fee_reliefs%ROWTYPE;
  v_r_id uuid;
BEGIN
  v_cur := public.store_fee_relief_resolve(p_store_id, v_now);
  IF public.store_fee_relief_lowers_fee(v_cur, v_policy) THEN
    v_cur_json := public.store_fee_relief_json(v_cur);
    v_prev_id := v_cur.id;
  ELSE
    v_cur_json := NULL;
    v_prev_id := NULL;
  END IF;
  FOR v_at IN
    SELECT DISTINCT t FROM (
      SELECT r.starts_at AS t FROM public.store_fee_reliefs r WHERE r.cancelled_at IS NULL
      UNION SELECT r.ends_at FROM public.store_fee_reliefs r WHERE r.cancelled_at IS NULL
    ) z
     WHERE t > v_now AND t < v_now + interval '400 days'
     ORDER BY t
  LOOP
    v_r := public.store_fee_relief_resolve(p_store_id, v_at);
    v_r_id := CASE WHEN public.store_fee_relief_lowers_fee(v_r, v_policy) THEN v_r.id ELSE NULL END;
    IF v_r_id IS DISTINCT FROM v_prev_id THEN
      v_steps := v_steps || jsonb_build_array(jsonb_build_object(
        'from', v_at,
        'relief', CASE WHEN v_r_id IS NULL THEN NULL ELSE public.store_fee_relief_json(v_r) END));
      v_prev_id := v_r_id;
    END IF;
    EXIT WHEN jsonb_array_length(v_steps) >= 6;
  END LOOP;
  RETURN jsonb_build_object(
    'store_id', p_store_id,
    'as_of', v_now,
    'normal_fee_percent', v_policy->'fee_percent',
    'normal_fixed_fee', v_policy->'fixed_fee',
    'normal_delivery_fee_percent',
      CASE WHEN v_policy->>'delivery_fee_mode' = 'percent' THEN v_policy->'delivery_fee_percent' ELSE to_jsonb(0) END,
    'normal_scope', v_policy->'scope',
    'current', v_cur_json,
    'upcoming', v_steps
  );
END;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_schedule(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_schedule(uuid) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- F4. Signed free period protection, per store
-- ═══════════════════════════════════════════════════════════════════════════
-- A launch-related rule = the launch promise (all stores) or a store launch rule (reason 'launch_free_store:<id>').
-- Coverage of a store = how far its launch-related free rules cover it WITHOUT A GAP starting from now (a later rule
-- that starts after a gap does not count - the store would pay fees in the gap).
-- p_override_id / p_override_end: evaluate as if that rule ended at p_override_end (NULL = rule removed).
CREATE OR REPLACE FUNCTION public.store_fee_relief_launch_cover(
  p_store_id uuid, p_override_id uuid, p_override_end timestamptz, p_use_override boolean
)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cover timestamptz := now();
  v_next timestamptz;
BEGIN
  LOOP
    SELECT max(e) INTO v_next FROM (
      SELECT CASE WHEN p_use_override AND r.id = p_override_id THEN p_override_end ELSE r.ends_at END AS e, r.starts_at
        FROM public.store_fee_reliefs r
       WHERE r.cancelled_at IS NULL AND r.relief_kind = 'free'
         AND (r.is_launch_promise OR r.reason = 'launch_free_store:' || p_store_id::text)
    ) z
     WHERE z.e IS NOT NULL AND z.starts_at <= v_cover AND z.e > v_cover;
    EXIT WHEN v_next IS NULL;
    v_cover := v_next;
  END LOOP;
  RETURN v_cover;
END;
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_launch_cover(uuid, uuid, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_launch_cover(uuid, uuid, timestamptz, boolean) TO service_role;

-- Changing rule p_rule_id to end at p_new_end (NULL = removed) is refused when it makes a signed store's coverage end
-- earlier than both its signed date and its coverage before the change. Only stores the rule covers are checked; a store
-- already short of its signed date blocks only changes that shorten it further. Returns the latest such signed end
-- (exclusive), else NULL.
CREATE OR REPLACE FUNCTION public.store_fee_relief_signed_violation(p_rule_id uuid, p_new_end timestamptz)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH x AS (
    SELECT r.id, r.is_launch_promise, r.reason FROM public.store_fee_reliefs r WHERE r.id = p_rule_id
  ),
  signed AS (
    SELECT a.store_id, ((max(a.free_until) + 1)::timestamp AT TIME ZONE 'Asia/Manila') AS s_end
      FROM public.store_partner_agreements a
     WHERE a.free_until IS NOT NULL
     GROUP BY a.store_id
  ),
  affected AS (
    SELECT sg.store_id, sg.s_end
      FROM signed sg CROSS JOIN x
     WHERE sg.s_end > now()
       AND (x.is_launch_promise OR x.reason = 'launch_free_store:' || sg.store_id::text)
  ),
  cov AS (
    SELECT af.store_id, af.s_end,
           public.store_fee_relief_launch_cover(af.store_id, p_rule_id, NULL, false) AS c_old,
           public.store_fee_relief_launch_cover(af.store_id, p_rule_id, p_new_end, true) AS c_new
      FROM affected af
  )
  SELECT max(s_end) FROM cov WHERE c_new < LEAST(c_old, s_end);
$$;
REVOKE ALL ON FUNCTION public.store_fee_relief_signed_violation(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_fee_relief_signed_violation(uuid, timestamptz) TO service_role;

-- The old all-stores check is replaced by the per-store check above.
DROP FUNCTION IF EXISTS public.store_fee_relief_signed_promise_end();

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
  v_violation timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  -- Launch-related changes (promise / store launch rules) are serialized so two concurrent changes cannot each pass
  -- the signed check against the other's old value. Other rules are not blocked.
  IF EXISTS (SELECT 1 FROM public.store_fee_reliefs r
              WHERE r.id = p_id AND (r.is_launch_promise OR r.reason LIKE 'launch_free_store:%')) THEN
    PERFORM pg_advisory_xact_lock(hashtext('store_fee_relief_launch_rules'));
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
    v_end := NULL;
  ELSIF p_action = 'stop' THEN
    IF v_old.starts_at > v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_started_use_cancel');
    END IF;
    v_end := v_now;
  ELSIF p_action = 'change_end' THEN
    v_end := p_new_end;
    IF v_end IS NULL OR v_end <= v_now OR v_end <= v_old.starts_at THEN
      RETURN jsonb_build_object('ok', false, 'error', 'end_in_past');
    END IF;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
  END IF;

  IF v_old.relief_kind = 'free'
     AND (v_old.is_launch_promise OR v_old.reason LIKE 'launch_free_store:%') THEN
    v_violation := public.store_fee_relief_signed_violation(p_id, v_end);
    IF v_violation IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'before_signed_promise', 'signed_promise_end', v_violation);
    END IF;
  END IF;

  BEGIN
    IF p_action = 'cancel' THEN
      UPDATE public.store_fee_reliefs
         SET cancelled_at = v_now, revision = revision + 1, updated_by = p_actor, updated_at = v_now
       WHERE id = p_id RETURNING * INTO v_new;
    ELSE
      UPDATE public.store_fee_reliefs
         SET ends_at = v_end, revision = revision + 1, updated_by = p_actor, updated_at = v_now
       WHERE id = p_id RETURNING * INTO v_new;
    END IF;
  EXCEPTION WHEN exclusion_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'promise_overlap');
  END;

  INSERT INTO public.store_fee_relief_logs (relief_id, action, before_json, after_json, reason, actor)
  VALUES (p_id, p_action, to_jsonb(v_old), to_jsonb(v_new), btrim(p_reason), p_actor);

  RETURN jsonb_build_object('ok', true, 'relief', to_jsonb(v_new));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_fee_relief_update(uuid, bigint, text, timestamptz, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fee_relief_update(uuid, bigint, text, timestamptz, text, uuid) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- F2. Create: a launch promise (all stores, free) may be created again; overlap with another promise is refused
-- ═══════════════════════════════════════════════════════════════════════════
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
  v_promise boolean := coalesce((p->>'is_launch_promise')::boolean, false);
  v_store_ids uuid[];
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
  IF v_promise AND (v_scope IS DISTINCT FROM 'all' OR v_kind IS DISTINCT FROM 'free') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'promise_must_be_all_free');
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
      v_start, v_end, v_promise, btrim(coalesce(p->>'reason', '')), p_actor, p_actor
    ) RETURNING * INTO v_row;
  EXCEPTION
    WHEN exclusion_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'promise_overlap');
    WHEN check_violation OR not_null_violation OR foreign_key_violation OR invalid_text_representation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_input', 'detail', SQLERRM);
  END;

  INSERT INTO public.store_fee_relief_logs (relief_id, action, before_json, after_json, reason, actor)
  VALUES (v_row.id, 'create', NULL, to_jsonb(v_row), v_row.reason, p_actor);

  RETURN jsonb_build_object('ok', true, 'relief', to_jsonb(v_row));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_fee_relief_create(jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fee_relief_create(jsonb, uuid) TO service_role;

-- New web calls this name: on a database without this migration the call fails with "function not found" and
-- nothing is created (an "opening promise" flag can never be silently dropped by the old create function).
CREATE OR REPLACE FUNCTION public.admin_fee_relief_create_v2(p jsonb, p_actor uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.admin_fee_relief_create(p, p_actor);
$$;
REVOKE ALL ON FUNCTION public.admin_fee_relief_create_v2(jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fee_relief_create_v2(jsonb, uuid) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- F5. Relief summary uses the relief index (relief_id IS NOT NULL is the same rows as relief_minor > 0)
-- ═══════════════════════════════════════════════════════════════════════════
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
     WHERE ob.relief_id IS NOT NULL AND ob.relief_minor > 0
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

-- ═══════════════════════════════════════════════════════════════════════════
-- P. Preview: no_effect_count = target stores whose fee the draft would not lower (0-fee store, or rate >= normal)
-- ═══════════════════════════════════════════════════════════════════════════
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
           (pol.v->>'fee_percent')::numeric AS normal_pct,
           NOT (CASE WHEN d.kind = 'free' THEN
                     coalesce((pol.v->>'fee_percent')::numeric, 0) > 0
                  OR coalesce((pol.v->>'fixed_fee')::numeric, 0) > 0
                  OR (pol.v->>'delivery_fee_mode' = 'percent' AND coalesce((pol.v->>'delivery_fee_percent')::numeric, 0) > 0)
                ELSE coalesce(d.pct, 100) < coalesce((pol.v->>'fee_percent')::numeric, 0) END) AS no_effect
      FROM public.stores s
      LEFT JOIN public.store_categories c ON c.id = s.store_category_id
      CROSS JOIN d
      CROSS JOIN LATERAL (SELECT public.store_commission_resolve_policy(s.id) AS v) pol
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
    'no_effect_count', (SELECT count(*) FROM st WHERE st.no_effect),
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

COMMIT;
